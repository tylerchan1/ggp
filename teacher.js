import { roles } from './tokens.js';
import { button, element, notice } from './ui.js';

const form = document.querySelector('#login');
const loginButton = form.querySelector('button');
const dashboard = document.querySelector('#dashboard');
const logoutButton = document.querySelector('#logout');
const createButton = document.querySelector('#create');
const select = document.querySelector('#sessions');
const share = document.querySelector('#share');
const roster = document.querySelector('#roster');
const teams = document.querySelector('#teams');
const joinUrl = document.querySelector('#join-url');
const copyButton = document.querySelector('#copy');

let service;
let teacher;
let pending = false;
let activeCode = '';
let rosterOnline = false;
let stopSessions;
let stopRoster;

function updateControls() {
  loginButton.disabled = pending || !service;
  logoutButton.disabled = pending;
  createButton.disabled = pending;
  select.disabled = pending;
  for (const reset of teams.querySelectorAll('button')) reset.disabled = pending || !rosterOnline;
}

async function perform(action) {
  if (pending) return;
  pending = true;
  updateControls();
  notice();
  try {
    await action();
  } catch (error) {
    notice(service.errorMessage(error));
  } finally {
    pending = false;
    updateControls();
  }
}

function studentRow(student, role) {
  const row = element('article', undefined, 'panel stack ' + role);
  const label = role ? roles[role].ministry : '역할 추첨 대기';
  row.append(element('h3', label, 'role-value'));
  if (!student) {
    row.append(element('p', '미선택'));
    return row;
  }
  row.append(element('p', student.name));
  row.append(element('p', student.tokens.length ? '선택 완료' : '미완료'));
  if (student.tokens.length) {
    const tokens = element('ul');
    tokens.append(...student.tokens.map(id => element('li', roles[role].tokens[id][0])));
    row.append(tokens);
  }
  const reset = button('참여 정보 초기화', () => {
    if (!window.confirm(student.name + ' 학생의 참여 정보와 역할을 초기화하시겠습니까?')) return;
    const code = activeCode;
    perform(() => service.resetStudent(code, student.uid, student.joinedAt));
  }, 'secondary');
  reset.setAttribute('aria-label', student.name + ' 참여 정보 초기화');
  row.append(reset);
  return row;
}

function renderRoster(snapshot) {
  const byTeam = new Map();
  for (const item of snapshot.docs) {
    const student = { ...item.data(), uid: item.id };
    if (!byTeam.has(student.team)) byTeam.set(student.team, []);
    byTeam.get(student.team).push(student);
  }
  const groups = [];
  for (const [team, students] of [...byTeam].sort(([a], [b]) => Number(a) - Number(b))) {
    const group = element('section', undefined, 'panel stack');
    const grid = element('div', undefined, 'team-grid');
    for (const role of Object.keys(roles)) {
      const assigned = students.filter(student => student.role === role);
      const ministry = element('div', undefined, 'stack');
      ministry.append(...(assigned.length ? assigned : [null]).map(student => studentRow(student, role)));
      grid.append(ministry);
    }
    grid.append(...students.filter(student => !student.role).map(student => studentRow(student, null)));
    group.append(element('h3', team + '팀'), grid);
    groups.push(group);
  }
  teams.replaceChildren(...(groups.length ? groups : [element('p', '아직 입장한 학생이 없습니다.')]));
  rosterOnline = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
  updateControls();
}

function watchRoster(code) {
  stopRoster?.();
  activeCode = code;
  rosterOnline = false;
  teams.replaceChildren();
  roster.hidden = !code;
  share.hidden = !code;
  if (!code) return;
  const url = new URL('./', location.href);
  url.searchParams.set('code', code);
  if (new URLSearchParams(location.search).get('emulator') === '1') url.searchParams.set('emulator', '1');
  document.querySelector('#code').textContent = code;
  joinUrl.value = url.href;
  const image = document.querySelector('#qr');
  image.hidden = true;
  import('./assets/vendor/qrcode.mjs').then(({ default: qrcode }) => {
    if (activeCode !== code) return;
    const qr = qrcode(0, 'M');
    qr.addData(url.href);
    qr.make();
    image.src = qr.createDataURL(4, 16);
    image.hidden = false;
  }).catch(() => notice('QR코드를 만들지 못했습니다. 학생 접속 URL을 사용해 주세요.'));
  teams.append(element('p', '참여 현황을 불러오는 중입니다.'));
  stopRoster = service.observeRoster(code, snapshot => {
    if (activeCode === code) renderRoster(snapshot);
  }, error => {
    if (activeCode !== code) return;
    rosterOnline = false;
    updateControls();
    notice(service.errorMessage(error), () => watchRoster(code));
  });
}

function watchSessions(uid) {
  stopSessions?.();
  stopSessions = service.observeSessions(uid, snapshot => {
    if (teacher !== uid) return;
    const sorted = [...snapshot.docs].sort((a, b) =>
      (b.data().createdAt?.toMillis() ?? 0) - (a.data().createdAt?.toMillis() ?? 0));
    const options = sorted.map(item => {
      const date = item.data().createdAt?.toDate().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
      const option = element('option', date ? item.id + ' · ' + date : item.id);
      option.value = item.id;
      return option;
    });
    const placeholder = element('option', '수업을 선택하세요');
    placeholder.value = '';
    select.replaceChildren(placeholder, ...options);
    select.value = activeCode;
  }, error => notice(service.errorMessage(error), () => watchSessions(uid)));
}

function showTeacher(uid) {
  stopSessions?.();
  watchRoster('');
  select.value = '';
  teacher = uid;
  form.hidden = Boolean(uid);
  dashboard.hidden = logoutButton.hidden = !uid;
  if (uid) watchSessions(uid);
}

async function validateTeacher(user) {
  if (!user) return showTeacher(null);
  if (!(await service.isTeacher(user.uid))) {
    await service.logout();
    throw new Error('등록된 교사 계정만 수업을 관리할 수 있습니다.');
  }
  showTeacher(user.uid);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    const { user } = await service.login(form.elements.email.value.trim(), form.elements.password.value);
    form.elements.password.value = '';
    await validateTeacher(user);
  });
});
logoutButton.addEventListener('click', () => perform(async () => {
  await service.logout();
  showTeacher(null);
}));
createButton.addEventListener('click', () => perform(async () => {
  const code = await service.createSession(teacher);
  if (!Array.from(select.options).some(option => option.value === code)) {
    const option = element('option', code);
    option.value = code;
    select.append(option);
  }
  select.value = code;
  watchRoster(code);
}));
select.addEventListener('change', () => {
  notice();
  watchRoster(select.value);
});
copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(joinUrl.value);
    notice('학생 접속 URL을 복사했습니다.');
  } catch {
    joinUrl.select();
    notice('자동 복사가 되지 않았습니다. 선택된 URL을 복사해 주세요.');
  }
});

async function initialize() {
  try {
    service = await import('./firebase-service.js');
    await service.auth.authStateReady();
    await perform(() => validateTeacher(service.auth.currentUser));
    service.auth.onAuthStateChanged(user => {
      if (teacher && user?.uid !== teacher) showTeacher(null);
    });
  } catch {
    service = undefined;
    notice('서비스를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.', () => location.reload());
  }
  updateControls();
}

initialize();
