import { expect, test, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { api, loginAs, startStack, stopStack } from './stack';

// 실시간 알림: 새로고침 없이 공유받은 ERD·팀 초대가 바로 보인다
test.describe.configure({ mode: 'serial' });

let server: ChildProcess | undefined;
let a: Page;
let b: Page;
let bPublicId = '';

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  server = await startStack(true);
  a = await loginAs(browser, 'live-a@example.com', '초대하는사람');
  b = await loginAs(browser, 'live-b@example.com', '초대받는사람');
  bPublicId = ((await api(b, '/api/me')).json as { user: { publicId: string } }).user.publicId;
});

test.afterAll(() => stopStack(server));

test('공유받은 ERD가 내 ERD에 바로 나타난다', async () => {
  await b.goto('/');
  await expect(b.getByRole('heading', { level: 1 })).toBeVisible();
  const res = await api(a, '/api/diagrams', 'POST', { name: '실시간 공유 ERD' });
  const id = (res.json as { diagram: { id: string } }).diagram.id;
  await b.waitForTimeout(500); // 실시간 연결이 붙을 시간
  const share = await api(a, `/api/diagrams/${id}/shares`, 'PUT', {
    publicId: bPublicId,
    role: 'VIEWER',
  });
  expect(share.status).toBe(200);
  await expect(b.getByRole('link', { name: /실시간 공유 ERD/ })).toBeVisible({ timeout: 5000 });
  await expect(b.getByRole('button', { name: '알림 1개' })).toBeVisible();
});

test('팀 초대가 팀 메뉴에 바로 나타난다', async () => {
  await b.goto('/teams');
  await expect(b.getByRole('heading', { name: '팀', level: 1 })).toBeVisible();
  await b.waitForTimeout(500);
  const res = await api(a, '/api/teams', 'POST', { name: '실시간 팀', members: [bPublicId] });
  expect(res.status).toBe(201);
  const invites = b.getByRole('region', { name: '받은 초대' });
  await expect(invites.getByText('실시간 팀')).toBeVisible({ timeout: 5000 });
  if (process.env.SHOT) await b.screenshot({ path: process.env.SHOT });
});

test('초대 수락·거절·취소가 양쪽 화면에 바로 반영된다', async () => {
  const make = async (name: string) =>
    (
      (await api(a, '/api/teams', 'POST', { name, members: [bPublicId] })).json as {
        team: { id: string };
      }
    ).team.id;
  const t1 = await make('수락할 팀');
  await make('거절할 팀');
  const t3 = await make('취소될 팀');

  // A는 t1 팀 화면에서 B가 "초대 중"인 것을 보고 있다
  await a.goto(`/team/${t1}`);
  await expect(a.getByText('초대 중')).toBeVisible();

  await b.goto('/teams');
  const invites = b.getByRole('region', { name: '받은 초대' });
  const row = (name: string) => invites.locator('li', { hasText: name });

  // 수락: 이 화면에 머문 채 내 팀 목록으로 옮겨지고, A의 화면에서도 "초대 중"이 사라진다
  await row('수락할 팀').getByRole('button', { name: '수락' }).click();
  await expect(b).toHaveURL(/\/teams$/);
  await expect(row('수락할 팀')).toHaveCount(0);
  await expect(b.getByRole('link', { name: /수락할 팀/ })).toBeVisible();
  await expect(a.getByText('초대 중')).toHaveCount(0, { timeout: 5000 });

  // 거절: 목록에서 바로 빠진다
  await row('거절할 팀').getByRole('button', { name: '거절' }).click();
  await expect(row('거절할 팀')).toHaveCount(0);

  // A가 초대를 취소하면 B의 받은 초대에서 바로 빠진다
  await expect(row('취소될 팀')).toBeVisible();
  const me = (await api(b, '/api/me')).json as { user: { id: string } };
  expect((await api(a, `/api/teams/${t3}/members/${me.user.id}`, 'DELETE')).status).toBe(204);
  await expect(row('취소될 팀')).toHaveCount(0, { timeout: 5000 });
  await expect(invites.getByText('실시간 팀')).toBeVisible();
});
