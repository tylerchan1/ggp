import { roles } from './tokens.js';
import { button, element, notice, tokenCard } from './ui.js';

const form = document.querySelector('#join');
const joinButton = form.querySelector('button');
const activity = document.querySelector('#activity');
const scenarioToggle = document.querySelector('#scenario-toggle');
const scenario = document.querySelector('#class-scenario').textContent;
scenarioToggle.querySelector('p').textContent = scenario;
const entry = document.querySelector('#entry');
const switchButton = document.querySelector('#switch-student');
const storageKey = 'policy2030.participation';
const urlCode = (new URLSearchParams(location.search).get('code') ?? '').trim().toUpperCase();
const codePattern = /^[A-F0-9]{10}$/;
form.elements.code.value = codePattern.test(urlCode) ? urlCode : '';

let service;
let identity;
let student;
let busy = false;
let memberOnline = false;
let slotsOnline = false;
let occupied = new Set();
let selected = new Set();
let stopStudent;
let stopSlots;
let watchedTeam;
let renderedStage;
let briefingConfirmed = false;

function savedParticipation() {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

function saveParticipation(value) {
  try {
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
  } catch {
    // Firebase can still be used when the browser blocks local storage.
  }
}

function clearParticipation() {
  stopStudent?.();
  stopSlots?.();
  stopStudent = stopSlots = undefined;
  watchedTeam = undefined;
  identity = student = undefined;
  memberOnline = slotsOnline = false;
  selected.clear();
  briefingConfirmed = false;
  occupied.clear();
  saveParticipation(null);
}

function portrait(key) {
  const image = element('img', undefined, 'role-portrait');
  image.alt = roles[key].ministry + ' 장관 수뭉이';
  image.addEventListener('error', () => image.remove(), { once: true });
  image.src = './assets/roles/' + key + '.png';
  return image;
}

function roleCards() {
  const grid = element('div', undefined, 'cards role-grid');
  for (const [key, role] of Object.entries(roles)) {
    const card = element('article', undefined, 'role-card ' + key);
    const status = element('p', '', 'role-status');
    card.dataset.role = key;
    card.append(portrait(key), element('h3', role.ministry + ' 장관'),
      element('p', role.value, 'role-value'), status);
    grid.append(card);
  }
  return grid;
}

function briefing(key) {
  const role = roles[key];
  const hero = element('div', undefined, 'briefing-hero');
  const heading = element('div', undefined, 'stack');
  heading.append(element('h2', '임무 브리핑'), element('h3', role.ministry + ' 장관'),
    element('p', role.value, 'role-value'));
  hero.append(portrait(key), heading);

  const scenario = element('section', undefined, 'panel stack');
  scenario.append(element('h3', '공통 문제 상황'),
    element('p', scenario),
    element('h3', '공통 최종 임무'),
    element('p', document.querySelector('#class-mission').textContent));

  const missions = element('section', undefined, 'panel stack individual-missions');
  const tasks = element('ul');
  tasks.append(...role.tasks.map(task => element('li', task)));
  missions.append(element('h3', '개별 임무'), tasks);
  const proceed = button('다음으로', () => {
    briefingConfirmed = true;
    render();
  }, 'briefing-proceed');

  const content = element('div', undefined, 'briefing stack ' + key);
  content.append(hero, scenario, missions, proceed);
  activity.append(content);
}

function tokenPicker(role) {
  const grid = element('div', undefined, 'cards token-grid');
  roles[role].tokens.forEach(([name, description], id) => {
    const card = button('', () => {
      if (selected.has(id)) selected.delete(id);
      else if (selected.size < 2) selected.add(id);
      updateControls();
    }, 'token ' + role);
    card.dataset.token = String(id);
    card.append(element('strong', name), element('span', description));
    grid.append(card);
  });
  const count = element('p');
  count.id = 'count';
  count.setAttribute('aria-live', 'polite');
  const confirm = button('기술 2개 확정', () => {
    if (selected.size !== 2 || !memberOnline || busy) return;
    if (!window.confirm('선택한 기술 2개를 확정하시겠습니까? 확정 후에는 변경할 수 없습니다.')) return;
    perform(async () => {
      const active = identity;
      const result = await service.confirmTokens(active.code, active.uid, role, [...selected]);
      if (identity === active && student) student = { ...student, ...result };
    });
  });
  confirm.id = 'confirm';
  const controls = element('div', undefined, 'bar');
  controls.append(count, confirm);
  activity.append(element('h2', '기술 토큰 선택'),
    element('p', '자신의 부처가 보유할 기술 2개를 선택하세요.'),
    element('p', '한정된 예산으로 인해 모둠의 기술 중 단 2개만 도입할 수 있습니다. 자신의 기술이 채택될 수 있도록 도입 근거와 기대효과를 준비하세요.'),
    grid, controls);
}

function render() {
  let stage = 0;
  if (student) {
    if (!student.role) stage = 1;
    else if (student.tokens.length) stage = 4;
    else stage = briefingConfirmed ? 3 : 2;
  }
  const changed = stage !== renderedStage;
  if (changed) {
    renderedStage = stage;
    document.querySelectorAll('.steps li').forEach((step, index) => {
      if (stage === index) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    entry.hidden = stage !== 0;
    activity.hidden = stage === 0;
    scenarioToggle.hidden = stage === 0;
    if (!stage) scenarioToggle.open = false;
    activity.className = 'stack';
    activity.replaceChildren();
    if (student) {
      const role = roles[student.role];
      activity.append(element('p', student.team + '팀 · ' + student.name + (role ? ' · ' + role.ministry + ' 장관' : '')));
      if (stage === 1) {
        const capacity = element('p');
        capacity.id = 'role-capacity';
        capacity.setAttribute('aria-live', 'polite');
        const draw = button('역할 뽑기', () => perform(async () => {
          if (!memberOnline || !slotsOnline) return;
          const active = identity;
          const result = await service.drawRole(active.code, active.uid);
          if (identity === active && student) student = { ...student, ...result };
        }));
        draw.id = 'draw-role';
        const controls = element('div', undefined, 'bar');
        controls.append(capacity, draw);
        activity.append(element('h2', '역할 추첨'), controls, roleCards());
      }
      if (stage === 2) briefing(student.role);
      if (stage === 3) tokenPicker(student.role);
      if (stage === 4) {
        const grid = element('div', undefined, 'cards result-grid');
        grid.append(...student.tokens.map(id => tokenCard(role.tokens[id], student.role)));
        const guidance = element('div', undefined, 'panel stack');
        guidance.append(element('h3', '개인 정책 제안서를 작성하세요.'),
          element('p', '선택한 두 기술의 도입 근거와 기대효과를 정리하고, 다른 부처의 장관들을 설득할 준비를 하세요.'),
          element('p', '정책 토론회에서는 전자기기를 사용할 수 없습니다.'));
        activity.append(element('h2', '최종 기술 확인'), grid, guidance);
      }
      const heading = activity.querySelector('h2');
      heading.tabIndex = -1;
      heading.focus();
    }
  }
  updateControls();
}

function updateControls() {
  joinButton.disabled = busy || !service;
  switchButton.hidden = !identity;
  switchButton.disabled = busy;
  const count = document.querySelector('#count');
  if (count) count.textContent = selected.size + '/2 선택';
  const confirm = document.querySelector('#confirm');
  if (confirm) confirm.disabled = busy || !memberOnline || selected.size !== 2;
  for (const card of activity.querySelectorAll('[data-token]')) {
    const picked = selected.has(Number(card.dataset.token));
    card.setAttribute('aria-pressed', String(picked));
    card.disabled = busy || (!picked && selected.size === 2);
  }
  const capacity = document.querySelector('#role-capacity');
  if (capacity) {
    const extraTeam = service.hasExtraSeat(student.team);
    const extraAvailable = extraTeam && !occupied.has('extra')
      && Object.keys(roles).every(key => occupied.has(key));
    const remaining = (extraTeam ? 4 : 3) - occupied.size;
    capacity.textContent = !slotsOnline ? '팀의 남은 자리를 확인하는 중입니다.'
      : remaining > 0 ? '남은 자리 ' + remaining + '개'
        : '팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.';
    document.querySelector('#draw-role').disabled = busy || !memberOnline || !slotsOnline || remaining <= 0;
    for (const card of activity.querySelectorAll('.role-card')) {
      const taken = occupied.has(card.dataset.role);
      card.dataset.occupied = String(slotsOnline && taken && !extraAvailable);
      card.querySelector('.role-status').textContent = !slotsOnline ? '확인 중'
        : !taken ? '추첨 가능' : extraAvailable ? '추가 추첨 가능' : '배정 완료';
    }
  }
}

function connectionNotice() {
  if (student && (!memberOnline || (!student.role && !slotsOnline))) {
    notice('서버 연결을 확인하고 있습니다. 연결이 복구되면 선택을 확정할 수 있습니다.', subscribe);
  } else if (document.querySelector('#retry').onclick === subscribe) {
    notice();
  }
}

function watchSlots(active, team) {
  if (watchedTeam === team) return;
  stopSlots?.();
  watchedTeam = team;
  slotsOnline = false;
  occupied.clear();
  stopSlots = service.observeSlots(active.code, team, snapshot => {
    if (identity !== active || watchedTeam !== team) return;
    slotsOnline = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
    occupied = new Set(snapshot.docs.map(slot => slot.id));
    updateControls();
    connectionNotice();
  }, error => {
    slotsOnline = false;
    updateControls();
    notice(service.errorMessage(error), subscribe);
  });
}

function subscribe() {
  if (!identity) return;
  stopStudent?.();
  stopSlots?.();
  watchedTeam = undefined;
  memberOnline = slotsOnline = false;
  const active = identity;
  updateControls();
  stopStudent = service.observeStudent(active.code, active.uid, snapshot => {
    if (identity !== active) return;
    memberOnline = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
    // Cached or optimistic records cannot advance the activity.
    if (memberOnline) {
      if (!snapshot.exists()) {
        clearParticipation();
        render();
        notice('참여 기록이 초기화되었거나 존재하지 않습니다. 다시 입장해 주세요.');
        return;
      }
      student = snapshot.data();
      if (!student.role) watchSlots(active, student.team);
      else {
        stopSlots?.();
        stopSlots = undefined;
        watchedTeam = undefined;
      }
    }
    render();
    connectionNotice();
  }, error => {
    memberOnline = slotsOnline = false;
    updateControls();
    notice(service.errorMessage(error), subscribe);
  });
}

async function perform(action) {
  if (busy) return;
  busy = true;
  notice();
  updateControls();
  try {
    await action();
  } catch (error) {
    notice(service.errorMessage(error));
  } finally {
    busy = false;
    render();
    if (!document.querySelector('#notice').textContent) connectionNotice();
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    const code = form.elements.code.value.trim().toUpperCase();
    const team = form.elements.team.value.trim();
    const name = form.elements.studentName.value.trim();
    if (!codePattern.test(code)) throw new Error('수업 참여 코드 10자리를 확인해 주세요.');
    if (!name || !/^[1-6]$/.test(team)) throw new Error('팀 번호와 이름을 확인해 주세요.');
    const { uid, record } = await service.joinClass(code, team, name);
    identity = { code, uid };
    student = record;
    saveParticipation(identity);
    subscribe();
  });
});

switchButton.addEventListener('click', () => {
  if (!window.confirm('현재 학생의 기록은 보존됩니다. 다른 학생으로 참여하시겠습니까?')) return;
  perform(async () => {
    await service.logout();
    clearParticipation();
    form.elements.team.value = '';
    form.elements.studentName.value = '';
  });
});

async function initialize() {
  try {
    service = await import('./firebase-service.js');
    await service.auth.authStateReady();
    const saved = savedParticipation();
    if (saved?.uid === service.auth.currentUser?.uid && codePattern.test(saved?.code) &&
        (!codePattern.test(urlCode) || urlCode === saved.code)) {
      identity = saved;
      form.elements.code.value = saved.code;
      notice('저장된 참여 기록을 확인하고 있습니다.', subscribe);
      subscribe();
    }
    render();
    service.auth.onAuthStateChanged(user => {
      if (identity && user?.uid !== identity.uid) {
        clearParticipation();
        render();
        notice('학생 인증 상태가 변경되었습니다. 다시 입장해 주세요.');
      }
    });
  } catch {
    service = undefined;
    updateControls();
    notice('서비스를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.', () => location.reload());
  }
}

initialize();
