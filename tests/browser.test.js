import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { chromium } from 'playwright-core';

const base = process.env.POLICY2030_TEST_URL ?? 'http://127.0.0.1:4173/';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';

test('teacher and isolated student browsers complete the classroom workflow', { timeout: 90000 }, async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Start the Auth and Firestore emulators before running tests.');
  const environment = await initializeTestEnvironment({
    projectId: 'demo-policy2030',
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
  let browser;
  try {
    await environment.clearFirestore();
    const email = 'teacher-' + Date.now() + '@example.test';
    const password = 'emulator-test-password';
    const signup = await fetch('http://' + authHost + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.ok(signup.ok, 'Auth emulator should create the teacher test account');
    const { localId } = await signup.json();
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'teachers', localId), {});
    });

    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN || undefined,
      headless: true,
    });
    const contexts = [];
    async function newPage(options) {
      const context = await browser.newContext(options);
      contexts.push(context);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on('dialog', dialog => dialog.accept());
      page.on('pageerror', error => console.error(error));
      return page;
    }
    const teacher = await newPage();
    await teacher.goto(new URL('teacher.html?emulator=1', base).href);
    await teacher.getByLabel('이메일').fill(email);
    await teacher.getByLabel('비밀번호').fill(password);
    await teacher.getByRole('button', { name: '로그인', exact: true }).click();
    await teacher.getByRole('button', { name: '새 수업 만들기' }).click();
    await teacher.locator('#share').waitFor({ state: 'visible' });
    const url = await teacher.locator('#join-url').inputValue();
    assert.match(url, /[?&]code=[A-F0-9]{10}/);
    await teacher.getByAltText('학생 접속 QR코드').waitFor({ state: 'visible' });
    assert.match(await teacher.locator('#qr').getAttribute('src'), /^data:image\/gif/);

    async function join(page, team, name) {
      await page.getByLabel('팀 번호').selectOption(team);
      await page.getByLabel('이름 또는 별칭').fill(name);
      await page.getByRole('button', { name: '입장하기' }).click();
      await page.getByRole('heading', { name: '역할 추첨' }).waitFor();
      await page.locator('#draw-role:enabled').waitFor();
    }
    async function participant(team, name, options) {
      const page = await newPage(options);
      await page.goto(url);
      assert.match(await page.getByLabel('수업 참여 코드').inputValue(), /^[A-F0-9]{10}$/);
      await join(page, team, name);
      return page;
    }
    const a = await participant('1', '구름', { viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true });
    const portraits = a.locator('.role-card img');
    assert.equal(await portraits.count(), 3);
    await a.waitForFunction(() => [...document.querySelectorAll('.role-card img')]
      .filter(image => image.complete && image.naturalWidth > 0).length === 3);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const scenario = a.locator('#scenario-toggle p');
    const scenarioButton = a.getByText('문제 상황 보기', { exact: true });
    assert.equal(await scenario.isVisible(), false);
    await scenarioButton.click();
    assert.match(await scenario.innerText(), /기후위기로 폭염이 지속/);
    assert.equal(await scenario.isVisible(), true);
    const b = await participant('1', '별');
    const c = await participant('1', '나무');
    const overflow = await participant('1', '대기');
    const four = await Promise.all(['가', '나', '다', '라'].map(name => participant('5', name)));
    const extraOverflow = await participant('5', '추가 대기');
    await teacher.getByText('구름', { exact: true }).waitFor();

    async function draw(page) {
      await page.getByRole('button', { name: '역할 뽑기' }).click();
      await page.getByRole('heading', { name: '임무 브리핑' }).waitFor();
      assert.equal(await page.locator('.steps [aria-current=step]').textContent(), '임무 확인');
      assert.equal(await page.getByText('공통 최종 임무').isVisible(), true);
      assert.equal(await page.locator('[data-token]').count(), 0);
      const ministry = await page.locator('.briefing-hero h3').textContent();
      await page.getByAltText(ministry + ' 수뭉이').waitFor();
      await page.waitForFunction(() => document.querySelector('.briefing img')?.naturalWidth > 0);
      await page.getByRole('button', { name: '다음으로' }).click();
      await page.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();
      return ministry;
    }

    const regular = await Promise.all([a, b, c].map(draw));
    assert.equal(new Set(regular).size, 3);
    const fullMessage = '팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.';
    await overflow.getByText(fullMessage).waitFor();
    assert.equal(await overflow.locator('#draw-role').isDisabled(), true);
    assert.equal(await overflow.getByText('배정 완료', { exact: true }).count(), 3);

    const larger = await Promise.all(four.map(draw));
    assert.equal(new Set(larger).size, 3);
    await extraOverflow.getByText(fullMessage).waitFor();
    assert.equal(await extraOverflow.locator('#draw-role').isDisabled(), true);
    for (const name of ['가', '나', '다', '라']) {
      await teacher.getByRole('button', { name: name + ' 참여 정보 초기화' }).waitFor();
    }
    const winner = a;
    const winnerName = '구름';
    assert.equal(await scenario.isVisible(), true);
    await scenarioButton.click();
    assert.equal(await scenario.isVisible(), false);

    assert.equal(await winner.locator('[data-token]').count(), 5);
    assert.equal(await winner.locator('#confirm').isDisabled(), true);
    await winner.locator('[data-token="0"]').click();
    assert.equal(await winner.locator('#confirm').isDisabled(), true);
    await winner.locator('[data-token="1"]').click();
    assert.equal(await winner.locator('[data-token="2"]').isDisabled(), true);
    await winner.locator('[data-token="1"]').click();
    await winner.locator('[data-token="4"]').click();
    await winner.locator('#confirm').click();
    await winner.getByRole('heading', { name: '최종 기술 확인' }).waitFor();
    assert.equal(await winner.locator('article.result').count(), 2);
    await scenarioButton.click();
    assert.equal(await scenario.isVisible(), true);
    const selectedName = await winner.locator('article.result h3').first().textContent();
    await teacher.getByText(selectedName, { exact: true }).waitFor();
    await winner.reload();
    await winner.getByRole('heading', { name: '최종 기술 확인' }).waitFor();
    assert.equal(await winner.locator('article.result').count(), 2);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await teacher.getByRole('button', { name: winnerName + ' 참여 정보 초기화' }).click();
    await winner.getByText('참여 기록이 초기화되었거나 존재하지 않습니다. 다시 입장해 주세요.').waitFor();
    await join(winner, '1', winnerName);
    assert.equal(await draw(winner), regular[0]);
    await winner.getByRole('button', { name: '다른 학생으로 참여' }).click();
    await join(winner, '3', '새 학생');
    await teacher.getByText('새 학생', { exact: true }).waitFor();
    await teacher.getByText(winnerName, { exact: true }).waitFor();
    assert.equal(contexts.length, 10);
  } finally {
    await browser?.close();
    await environment.cleanup();
  }
});
