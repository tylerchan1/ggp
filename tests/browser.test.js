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
      await page.getByRole('heading', { name: '역할 선택' }).waitFor();
      await page.locator('[data-role]:enabled').first().waitFor();
    }
    async function participant(team, name, options) {
      const page = await newPage(options);
      await page.route('**/assets/roles/*.webp', route => route.fulfill({
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh5QAAAAASUVORK5CYII=', 'base64'),
      }));
      await page.goto(url);
      assert.match(await page.getByLabel('수업 참여 코드').inputValue(), /^[A-F0-9]{10}$/);
      await join(page, team, name);
      return page;
    }
    const a = await participant('1', '구름', { viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true });
    assert.equal(await a.locator('.role-card img').count(), 3);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const b = await participant('1', '별');
    const c = await participant('1', '나무');
    const overflow = await participant('1', '대기');
    const four = await Promise.all(['가', '나', '다', '라'].map(name => participant('5', name)));
    const extraOverflow = await participant('5', '추가 대기');
    await teacher.getByText('구름', { exact: true }).waitFor();

    const roleButton = (page, role) => page.locator('[data-role="' + role + '"]');
    async function briefing(page) {
      await page.getByRole('heading', { name: '임무 브리핑' }).waitFor();
      assert.equal(await page.locator('.steps [aria-current=step]').textContent(), '임무 확인');
      await page.getByRole('button', { name: '임무 확인 및 기술 선택' }).click();
      await page.getByRole('heading', { name: '기술 토큰 선택' }).waitFor();
    }
    async function choose(page, role) {
      await roleButton(page, role).click();
      await briefing(page);
    }
    await Promise.all([a, b].map(page => roleButton(page, 'education').evaluate(node => node.click())));
    await Promise.race([a, b].map(page => page.getByRole('heading', { name: '임무 브리핑' }).waitFor()));
    const aWon = await a.getByRole('heading', { name: '임무 브리핑' }).isVisible();
    const [winner, loser, winnerName] = aWon ? [a, b, '구름'] : [b, a, '별'];
    await loser.locator('[data-role="education"]:disabled').waitFor();
    assert.equal(await loser.locator('.role-card.education .role-status').textContent(), '선택 완료');
    assert.equal(await winner.getByText('모든 학생의 학습권을 보장하십시오.').isVisible(), true);
    assert.equal(await winner.getByText('공통 최종 임무').isVisible(), true);
    await winner.getByAltText('교육부 장관 수뭉이').waitFor();
    assert.equal(await winner.locator('[data-token]').count(), 0);
    await briefing(winner);
    await choose(loser, 'science');
    await choose(c, 'environment');
    await overflow.getByText('팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.').waitFor();
    assert.equal(await overflow.locator('[data-role]:enabled').count(), 0);

    await choose(four[0], 'education');
    await four[3].locator('[data-role="education"]:disabled').waitFor();
    await choose(four[1], 'science');
    await choose(four[2], 'environment');
    await four[3].getByText('추가 자리 선택 가능').first().waitFor();
    await choose(four[3], 'science');
    await extraOverflow.getByText('팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.').waitFor();
    assert.equal(await extraOverflow.locator('[data-role]:enabled').count(), 0);
    for (const name of ['가', '나', '다', '라']) {
      await teacher.getByRole('button', { name: name + ' 참여 정보 초기화' }).waitFor();
    }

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
    const selectedName = await winner.locator('article.result h3').first().textContent();
    await teacher.getByText(selectedName, { exact: true }).waitFor();
    await winner.reload();
    await winner.getByRole('heading', { name: '최종 기술 확인' }).waitFor();
    assert.equal(await winner.locator('article.result').count(), 2);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await teacher.getByRole('button', { name: winnerName + ' 참여 정보 초기화' }).click();
    await winner.getByText('참여 기록이 초기화되었거나 존재하지 않습니다. 다시 입장해 주세요.').waitFor();
    await join(winner, '1', winnerName);
    await choose(winner, 'education');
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
