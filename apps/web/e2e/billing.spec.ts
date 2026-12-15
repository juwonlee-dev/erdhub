import { expect, test, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { api, loginAs, startStack, stopStack } from './stack';

// 구독·결제 화면(테스트용 가짜 결제사). 청구 규칙은 서버 테스트(billing.test.ts)가 본다
test.describe.configure({ mode: 'serial' });

let server: ChildProcess | undefined;
let user: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  server = await startStack(true);
  user = await loginAs(browser, 'payer@example.com', '결제하는사람');
});
test.afterAll(() => stopStack(server));

test('Pro 구독 → 해지 예약·되돌리기 → Team으로 옮기기 → 인원 추가 → 전액 환불', async () => {
  await user.goto('/');
  await user.getByRole('button', { name: '사용자 메뉴' }).click();
  await user.getByRole('menuitem', { name: '구독·결제' }).click();
  await expect(user.getByText('지금 쓰는 요금제: Free')).toBeVisible();

  // 금액과 자동 결제 안내를 본 뒤에 카드 등록으로 넘어간다
  await user.getByRole('button', { name: 'Pro 구독하기' }).click();
  await expect(user.getByText('매달 같은 날 등록한 카드로 자동 결제')).toBeVisible();
  await user.getByRole('button', { name: '카드 등록하고 6,900원 결제' }).click();
  await expect(user.getByText('구독을 시작했습니다.')).toBeVisible();
  // 새로고침해도 다시 결제되지 않는다
  await user.reload();
  await expect(user.getByRole('alert')).toContainText('이미 처리했거나');
  await user.getByRole('link', { name: '구독·결제로 가기' }).click();

  const pro = user.getByRole('region', { name: 'Pro', exact: true });
  await expect(pro).toContainText('6,900원');
  await expect(pro).toContainText('카드 끝자리 4242');
  user.once('dialog', (d) => void d.accept());
  await pro.getByRole('button', { name: '해지' }).click();
  await expect(pro.getByText('해지 예약', { exact: true })).toBeVisible();
  await pro.getByRole('button', { name: '계속 구독하기' }).click();
  await expect(pro.getByRole('button', { name: '해지' })).toBeVisible();

  // 같은 날이라 Pro 금액이 모두 빠진다
  expect((await api(user, '/api/teams', 'POST', { name: '결제팀' })).status).toBe(201);
  await user.reload();
  const form = user.getByRole('region', { name: 'Team 구독' });
  await form.getByLabel('새 구독 인원').fill('2');
  await form.getByRole('button', { name: 'Team 구독하기' }).click();
  await expect(form).toContainText('-6,900원');
  await form.getByRole('button', { name: '카드 등록하고 12,900원 결제' }).click();
  await expect(user.getByText('구독을 시작했습니다.')).toBeVisible();
  await user.getByRole('link', { name: '구독·결제로 가기' }).click();
  await expect(user.getByText('지금 쓰는 요금제: Team')).toBeVisible();
  await expect(pro).toHaveCount(0);

  const team = user.getByRole('region', { name: 'Team · 결제팀' });
  await team.getByLabel('구독 인원').fill('3');
  let asked = '';
  user.once('dialog', (d) => {
    asked = d.message();
    void d.accept();
  });
  await team.getByRole('button', { name: '인원 바꾸기' }).click();
  await expect(user.getByText('인원을 바꿨습니다.')).toBeVisible();
  expect(asked).toContain('9,900원을 지금 결제');
  await expect(team).toContainText('29,700원');

  // 360px에서도 가로로 넘치지 않는다
  await user.setViewportSize({ width: 360, height: 780 });
  expect(
    await user.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await user.setViewportSize({ width: 1280, height: 800 });

  user.once('dialog', (d) => void d.accept());
  await team.getByRole('button', { name: '전액 환불' }).click();
  await expect(user.getByText('지금 쓰는 요금제: Free')).toBeVisible();
  await expect(user.getByRole('cell', { name: '전액 환불' })).toHaveCount(3);
});

test('로그인 전 요금제 페이지 → 로그인 → 구독 → 해지(휴대폰 화면)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page = await context.newPage();
  const fits = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);

  await page.goto('/');
  await page.getByRole('link', { name: '요금제', exact: true }).last().click();
  const card = page.getByRole('listitem', { name: 'Pro', exact: true });
  await expect(card).toContainText('6,900원');
  // 한도를 아직 적용하지 않으면 구독이 필요 없다고 알린다
  await expect(page.getByText('구독하지 않아도 모든 기능을')).toBeVisible();
  await expect(page.getByRole('row', { name: /^내 ERD/ })).toContainText('5개');
  await expect(card).toContainText('내 ERD 무제한');
  const teamCard = page.getByRole('listitem', { name: 'Team', exact: true });
  await teamCard.getByRole('button', { name: '인원 늘리기' }).click();
  await expect(teamCard).toContainText('59,400원');
  await expect(teamCard.getByRole('link', { name: 'Team 구독하기' })).toHaveAttribute(
    'href',
    /seats%3D6$/,
  );
  await fits();

  await card.getByRole('link', { name: 'Pro 구독하기' }).click();
  await page.getByRole('link', { name: /Google/ }).click();
  await page.locator('input[name=email]').fill('phone@example.com');
  await page.locator('input[name=name]').fill('휴대폰');
  await page.getByRole('button', { name: '로그인' }).click();
  await page.getByRole('button', { name: 'Pro 구독하기' }).click();
  await page.getByRole('button', { name: /카드 등록하고/ }).click();
  await expect(page.getByText('구독을 시작했습니다.')).toBeVisible();

  // 로그인한 뒤에도 상단 메뉴로 들어간다
  await page.goto('/library');
  await page.getByRole('banner').getByRole('link', { name: '요금제' }).click();
  await expect(card).toContainText('지금 쓰는 요금제');
  await fits();
  await expect(card.getByRole('link')).toHaveCount(0);

  await page.goto('/settings/billing');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: '해지' }).click();
  await expect(page.getByText('해지 예약', { exact: true })).toBeVisible();
  await fits();
  await context.close();
});

test('관리자: 결제 내역을 보고 일부 환불한다', async ({ browser }) => {
  await user.goto('/settings/billing');
  await user.getByRole('button', { name: 'Pro 구독하기' }).click();
  await user.getByRole('button', { name: /카드 등록하고/ }).click();
  await expect(user.getByText('구독을 시작했습니다.')).toBeVisible();
  const { id } = ((await api(user, '/api/me')).json as { user: { id: string } }).user;
  await user.getByRole('link', { name: '구독·결제로 가기' }).click();
  const order = (
    await user
      .getByText(/^주문번호 /)
      .first()
      .innerText()
  ).replace('주문번호 ', '');

  // 이용자가 알려 준 주문번호로 결제한 사람을 찾는다
  const admin = await loginAs(browser, 'admin@example.com', '관리자');
  await admin.goto('/admin/users');
  await admin.getByRole('searchbox', { name: '사용자 검색' }).fill(order);
  await admin.getByRole('button', { name: '검색', exact: true }).click();
  await expect(admin.getByRole('row')).toHaveCount(2);
  await expect(admin.getByRole('row').last()).toContainText('결제하는사람');
  await admin.goto(`/admin/users/${id}`);
  const answers = ['1000', '장애 보상'];
  admin.on('dialog', (d) => void d.accept(answers.shift()));
  await admin.getByRole('button', { name: '환불', exact: true }).click();
  await expect(admin.getByRole('cell', { name: '1,000원 환불' })).toBeVisible();

  // 결제를 열면 약관에 유료 조항이 들어가고, 개요에 운영 상태가 나온다
  await admin.goto('/terms');
  await expect(admin.getByRole('heading', { name: '제10조 (해지와 환불)' })).toBeVisible();
  await expect(admin.getByText('비상업용')).toHaveCount(0);
  await admin.goto('/admin');
  await expect(admin.getByRole('region', { name: '운영 상태' })).toContainText('정상');

  // 매출: 앞 테스트에서 전액 환불한 것과 일부 환불한 것을 뺀 금액
  await admin.getByRole('link', { name: '매출' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: '이번 달 순매출' })).toContainText(
    '12,800원',
  );
  await expect(admin.getByRole('listitem').filter({ hasText: '월 정기 매출' })).toContainText(
    '6,900원',
  );
  await expect(admin.getByRole('listitem').filter({ hasText: '해지 예약' })).toContainText('1건');
  const net = admin.getByRole('table', { name: '최근 12개월 순매출' });
  await expect(net.getByRole('row').last()).toContainText('12,800원');
  await expect(admin.getByRole('img', { name: '시작한 구독과 끝난 구독' })).toBeVisible();
  await admin.getByRole('region', { name: '최근 결제' }).getByText('휴대폰').click();
  await expect(admin).toHaveURL(/\/admin\/users\//);
  await admin.context().close();

  await user.goto('/settings/billing');
  await user.getByRole('button', { name: '카드 바꾸기' }).click();
  await expect(user.getByText('카드를 바꿨습니다.')).toBeVisible();
});

test('결제를 열기 전에도 요금제 페이지를 볼 수 있고, 구독 단추는 준비 중', async ({ page }) => {
  const closed = (path: string, patch: object) =>
    page.route(path, async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as object;
      await route.fulfill({ response, json: { ...json, ...patch } });
    });
  await closed('**/api/plans', { open: false });
  await closed('**/api/me', { billing: false });
  await page.goto('/');
  await page.getByRole('link', { name: '요금제', exact: true }).first().click();
  await expect(page.getByText('유료 요금제를 준비하고 있습니다.', { exact: false })).toBeVisible();
  const waiting = page.getByRole('button', { name: '준비 중' });
  await expect(waiting).toHaveCount(2);
  await expect(waiting.first()).toBeDisabled();
  await expect(page.getByRole('link', { name: /구독하기/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '무료로 시작하기' })).toBeVisible();
  // 카드 셋이 겹치지 않고 나란히 놓인다
  const boxes = await Promise.all(
    ['Free', 'Pro', 'Team'].map((name) =>
      page.getByRole('listitem', { name, exact: true }).boundingBox(),
    ),
  );
  expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
  expect(boxes[2]!.x).toBeGreaterThan(boxes[1]!.x + boxes[1]!.width);
  await page.setViewportSize({ width: 360, height: 780 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
});
