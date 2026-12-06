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
      await page.getByLabel('팀 번호').fill(team);
      await page.getByLabel('이름 또는 별칭').fill(name);
      await page.getByRole('button', { name: '입장하기' }).click();
      await page.getByRole('heading', { name: '역할 선택' }).waitFor();
      await page.locator('[data-role=education]:enabled').waitFor();
    }
    async function participant(team, name, options) {
      const page = await newPage(options);
      await page.goto(url);
      assert.match(await page.getByLabel('수업 참여 코드').inputValue(), /^[A-F0-9]{10}$/);
      await join(page, team, name);
      return page;
    }
    const a = await participant('1', '구름', { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
    const b = await participant('1', '별');
    const c = await participant('1', '나무');
    const d = await participant('2', '바다');
    await teacher.getByText('구름', { exact: true }).waitFor();
    await Promise.all([a, b].map(page => page.locator('[data-role=education]').evaluate(node => node.click())));
    await Promise.race([a, b].map(page => page.getByRole('heading', { name: '기술 토큰 선택' }).waitFor()));
    const aWon = await a.getByRole('heading', { name: '기술 토큰 선택' }).isVisible();
    const [winner, loser, winnerName] = aWon ? [a, b, '구름'] : [b, a, '별'];
    await loser.getByRole('button', { name: '다른 학생이 선택함' }).waitFor();
    assert.equal(await loser.locator('[data-role=education]').isDisabled(), true);
    assert.equal(await c.locator('[data-role=education]').isDisabled(), true);
    await loser.locator('[data-role=science]').click();
    await c.locator('[data-role=environment]').click();
    await d.locator('[data-role=education]').click();
    await loser.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();
    await c.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();
    await d.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();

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
    await teacher.getByText('공공 스마트 학습기기', { exact: true }).waitFor();
    await winner.reload();
    await winner.getByRole('heading', { name: '최종 기술 확인' }).waitFor();
    assert.equal(await winner.locator('article.result').count(), 2);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await teacher.getByRole('button', { name: winnerName + ' 참여 정보 초기화' }).click();
    await winner.getByText('참여 기록이 초기화되었거나 존재하지 않습니다. 다시 입장해 주세요.').waitFor();
    await join(winner, '1', winnerName);
    await winner.locator('[data-role=education]').click();
    await winner.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();
    await winner.getByRole('button', { name: '다른 학생으로 참여' }).click();
    await join(winner, '3', '새 학생');
    await teacher.getByText('새 학생', { exact: true }).waitFor();
    await teacher.getByText(winnerName, { exact: true }).waitFor();
    assert.equal(contexts.length, 5);
  } finally {
    await browser?.close();
    await environment.cleanup();
  }
});
