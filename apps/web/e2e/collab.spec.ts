import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { api, loginAs, startStack, stopStack } from './stack';

// 두 사용자(A: 소유자, B: 공유받은 편집자)가 같은 ERD를 동시에 편집한다(plan.md M5 검증)
test.describe.configure({ mode: 'serial' });

let server: ChildProcess | undefined;
let a: Page;
let b: Page;
let url = '';
let id = '';

const titles = (p: Page) => p.locator('.entity-head .title');
const entity = (p: Page, pName: string) => p.getByTestId(`entity-${pName}`);

async function addEntity(p: Page, x: number, y: number, name: string, pName: string) {
  await p.keyboard.press('n');
  await p.mouse.click(x, y);
  await expect(p.getByLabel('엔티티 논리명')).toBeFocused();
  await p.keyboard.type(name);
  await p.keyboard.press('Tab');
  await p.keyboard.type(pName);
  await p.keyboard.press('Enter');
  await expect(entity(p, pName)).toBeVisible();
}

async function share(role: 'EDITOR' | 'COMMENTER' | 'VIEWER') {
  const res = await api(a, `/api/diagrams/${id}/shares`, 'PUT', { publicId: bPublicId, role });
  expect(res.status).toBe(200);
}

let bPublicId = '';

/** 다른 페이지에서 조건이 처음 참이 된 시각(ms) */
function whenTrue(p: Page, check: string): Promise<number> {
  return p.evaluate(
    (check) =>
      new Promise<number>((resolve) => {
        const ok = () => new Function(`return (${check})`)() as boolean;
        if (ok()) return resolve(Date.now());
        const mo = new MutationObserver(() => {
          if (ok()) {
            mo.disconnect();
            resolve(Date.now());
          }
        });
        mo.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
      }),
    check,
  );
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  server = await startStack(true);
  a = await loginAs(browser, 'owner@example.com', '소유자A');
  b = await loginAs(browser, 'editor@example.com', '편집자B');
  bPublicId = ((await api(b, '/api/me')).json as { user: { publicId: string } }).user.publicId;

  await a.getByRole('button', { name: '새 ERD' }).first().click();
  await a.waitForURL(/\/d\//);
  url = new URL(a.url()).pathname;
  id = url.split('/d/')[1]!;
  await share('EDITOR');
  await b.goto(url);
  for (const p of [a, b]) {
    await expect(p.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  }
});

test.afterAll(async () => {
  for (const p of [a, b]) await p?.context().close();
  stopStack(server);
});

test('접속자 표시와 실시간 반영', async () => {
  await expect(a.locator('.participant')).toHaveCount(1);
  await expect(b.locator('.participant')).toHaveCount(1);
  await addEntity(a, 400, 250, '회원', 'member');
  await expect(entity(b, 'member')).toContainText('회원');
});

test('① 같은 엔티티의 다른 컬럼을 동시에 고치면 둘 다 남는다', async () => {
  await a.getByRole('button', { name: 'PK 추가' }).click();
  await a.keyboard.type('c1');
  await a.keyboard.press('Tab');
  await a.keyboard.press('Escape');
  await a.locator('.node-toolbar').getByRole('button', { name: '컬럼 추가' }).click();
  await a.keyboard.type('c2');
  await a.keyboard.press('Tab');
  await a.keyboard.press('Escape');
  await expect(entity(b, 'member').locator('.cell-name')).toHaveText(['c1', 'c2']);

  await entity(a, 'member').locator('.cell-name').nth(0).dblclick();
  await entity(b, 'member').locator('.cell-name').nth(1).dblclick();
  await a.keyboard.press('End');
  await b.keyboard.press('End');
  await Promise.all([a.keyboard.type('-A', { delay: 30 }), b.keyboard.type('-B', { delay: 30 })]);
  await a.keyboard.press('Tab');
  await b.keyboard.press('Tab');
  await a.keyboard.press('Escape');
  await b.keyboard.press('Escape');
  for (const p of [a, b]) {
    await expect(entity(p, 'member').locator('.cell-name')).toHaveText(['c1-A', 'c2-B']);
  }
});

test('② 같은 칸에 동시에 입력하면 두 입력이 모두 남는다', async () => {
  await titles(a).first().dblclick();
  await titles(b).first().dblclick();
  await a.keyboard.press('End');
  await b.keyboard.press('End');
  await Promise.all([a.keyboard.type('AAA', { delay: 40 }), b.keyboard.type('BBB', { delay: 40 })]);
  await a.keyboard.press('Enter');
  await b.keyboard.press('Enter');
  for (const p of [a, b]) {
    const text = (await titles(p).first().innerText()).trim();
    expect(text.startsWith('회원')).toBe(true);
    expect([...text].filter((c) => c === 'A')).toHaveLength(3);
    expect([...text].filter((c) => c === 'B')).toHaveLength(3);
  }
  await expect(titles(b).first()).toHaveText(await titles(a).first().innerText());
});

test('⑤ Ctrl+Z는 자기 변경만 되돌린다', async () => {
  await a.locator('.react-flow__pane').click({ position: { x: 600, y: 600 } });
  await a.keyboard.press('Control+z');
  for (const p of [a, b]) await expect(titles(p).first()).toHaveText('회원BBB');
});

test('③ 상대의 입력·드래그가 200ms 안에 보인다', async () => {
  // 입력
  await titles(a).first().dblclick();
  await a.keyboard.press('End');
  const seen = whenTrue(
    b,
    `[...document.querySelectorAll('.entity-head .title')].some((e) => e.textContent.includes('Q'))`,
  );
  const t0 = await a.evaluate(() => Date.now());
  await a.keyboard.press('Q');
  const typed = (await seen) - t0;
  await a.keyboard.press('Backspace');
  await a.keyboard.press('Enter');

  // 드래그(놓기 전 미리보기)
  const head = entity(a, 'member').locator('.entity-head');
  const box = (await head.boundingBox())!;
  const node = `document.querySelector('[data-testid="entity-member"]').closest('.react-flow__node')`;
  const before = await b.evaluate(`${node}.style.transform`);
  await a.mouse.move(box.x + 20, box.y + box.height / 2);
  await a.mouse.down();
  await a.mouse.move(box.x + 30, box.y + box.height / 2 + 5);
  const moved = whenTrue(b, `${node}.style.transform !== ${JSON.stringify(before)}`);
  const t1 = await a.evaluate(() => Date.now());
  await a.mouse.move(box.x + 140, box.y + box.height / 2 + 60, { steps: 4 });
  const dragged = (await moved) - t1;
  await a.mouse.up();

  console.log(`입력 반영 ${typed}ms, 드래그 미리보기 ${dragged}ms`);
  expect(typed).toBeLessThan(200);
  expect(dragged).toBeLessThan(200);
});

test('④⑥ 오프라인 편집 → 브라우저 종료·재실행 → 온라인 복귀 시 병합', async () => {
  const ctx: BrowserContext = b.context();
  await ctx.setOffline(true);
  await expect(b.locator('.save-status')).toContainText('오프라인');
  await addEntity(b, 300, 550, '주문', 'orders');
  await addEntity(a, 800, 550, '상품', 'product');
  await expect(b.locator('.save-status')).toContainText('동기화 대기');

  // 오프라인인 채로 창을 닫는다(변경은 이 브라우저 저장소에만 있다)
  await b.close();
  await ctx.setOffline(false);
  b = await ctx.newPage();
  await b.goto(url);
  for (const p of [a, b]) {
    await expect(entity(p, 'orders')).toBeVisible();
    await expect(entity(p, 'product')).toBeVisible();
  }
  await expect(b.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
});

test('⑦ 뷰어의 쓰기는 서버가 거부하고, 내 사본으로 살릴 수 있다', async () => {
  const ctx = b.context();
  await ctx.setOffline(true);
  await expect(b.locator('.save-status')).toContainText('오프라인');
  await addEntity(b, 600, 150, '거부됨', 'rejected');
  await share('VIEWER');
  await ctx.setOffline(false);

  await expect(b.locator('.copy-banner')).toBeVisible();
  await expect(b.locator('.save-status')).toContainText('보기 전용');
  await a.reload();
  await expect(entity(a, 'member')).toBeVisible();
  await expect(entity(a, 'rejected')).toHaveCount(0);

  await b.getByRole('button', { name: '내 사본으로 저장' }).click();
  await b.waitForURL((u) => !u.pathname.includes(id));
  await expect(entity(b, 'rejected')).toBeVisible();
  await expect(b.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await b.reload();
  await expect(entity(b, 'rejected')).toBeVisible();

  // 원본은 서버 내용으로 돌아온다
  await b.goto(url);
  await expect(entity(b, 'member')).toBeVisible();
  await expect(entity(b, 'rejected')).toHaveCount(0);
  await expect(b.locator('.copy-banner')).toHaveCount(0);
});

test('서버를 재시작해도 내용이 복원되고 다시 연결된다', async ({ browser }) => {
  // 저장 지연(debounce 1초)이 지나 DB에 쓰인 뒤 강제 종료
  await a.waitForTimeout(2500);
  stopStack(server);
  await expect(a.locator('.save-status')).toContainText('오프라인');
  server = await startStack(false);
  await expect(a.locator('.save-status')).toHaveText('모든 변경사항 저장됨', { timeout: 30_000 });

  // 이 브라우저 저장소(IndexedDB) 없이 로그인 쿠키만 가진 새 창 → 서버 내용만으로 열린다
  const ctx = await browser.newContext({ storageState: await a.context().storageState() });
  const fresh = await ctx.newPage();
  await fresh.goto(url);
  for (const pName of ['member', 'orders', 'product']) {
    await expect(entity(fresh, pName)).toBeVisible();
  }
  await ctx.close();
});

test('스냅샷: 만들고 원본을 고친 뒤 복원하면 새 ERD에 관계까지 그대로', async () => {
  await a.goto(url);
  await a.getByRole('button', { name: '도구' }).click();
  await a.getByRole('menuitemradio', { name: '가져오기' }).click();
  await a
    .getByLabel('가져올 SQL·다이어그램 텍스트')
    .fill(
      'CREATE TABLE parent (id BIGINT PRIMARY KEY);\n' +
        'CREATE TABLE child (id BIGINT PRIMARY KEY, parent_id BIGINT REFERENCES parent(id));',
    );
  await a.getByRole('button', { name: '텍스트 가져오기' }).click();
  await expect(entity(a, 'child')).toBeVisible();
  const edges = await a.locator('.react-flow__edge').count();

  await a.getByRole('button', { name: '도구' }).click();
  await a.getByRole('menuitemradio', { name: '스냅샷' }).click();
  await a.getByLabel('스냅샷 이름').fill('관계 포함');
  await a.getByRole('button', { name: '만들기' }).click();
  await expect(a.locator('.snapshot-list li')).toHaveCount(1);

  // 원본에서 부모를 지운다(관계도 사라짐)
  await entity(a, 'parent').locator('.entity-head').click();
  await a.keyboard.press('Delete');
  await expect(entity(a, 'parent')).toHaveCount(0);

  await a.getByRole('button', { name: '관계 포함 새 ERD로 복원' }).click();
  await a.waitForURL((u) => !u.pathname.endsWith(id));
  await expect(entity(a, 'parent')).toBeVisible();
  await expect(entity(a, 'child')).toContainText('parent_id');
  await expect(a.locator('.react-flow__edge')).toHaveCount(edges);
  await expect(a.locator('.doc-title')).toContainText('관계 포함');
});

test('미리보기: 미리보기가 없는 ERD를 열면 만들어 올리고, 목록 카드에 보인다', async () => {
  // 직전 테스트에서 복원한 새 ERD(미리보기 없음)를 보고 있다
  const restored = new URL(a.url()).pathname.split('/d/')[1]!;
  const put = await a.waitForResponse(
    (r) =>
      r.url().endsWith(`/api/diagrams/${restored}/thumbnail`) && r.request().method() === 'PUT',
    { timeout: 15_000 },
  );
  expect(put.status()).toBe(204);
  await a.goto('/');
  const card = a.locator('.diagram-card', { has: a.locator(`a[href="/d/${restored}"]`) });
  const img = card.locator('.diagram-thumb img');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(480);
});

// ───────── M8: 팀·댓글·알림·채팅·임베드 ─────────

const bell = (p: Page) => p.getByRole('button', { name: /^알림/ });

test('팀: 초대 → 알림에서 수락 → 팀 ERD를 함께 편집, 팀원 역할을 뷰어로 바꾸면 열린 화면이 바로 보기 전용', async () => {
  await a.goto('/teams');
  await a.getByRole('button', { name: '새 팀' }).click();
  await a.getByLabel('팀 이름').fill('플랫폼');
  await a.getByLabel(/초대할 사람/).fill(bPublicId);
  await a.getByRole('button', { name: '만들기' }).click();
  await a.waitForURL(/\/team\//);
  const teamId = a.url().split('/team/')[1]!;
  await expect(a.getByRole('heading', { name: '플랫폼' })).toBeVisible();
  await expect(a.locator('.member-row', { hasText: '편집자B' })).toContainText('초대 중');

  // B: 알림 벨에서 수락
  await b.goto('/');
  await expect(bell(b)).toHaveAccessibleName(/알림 \d+개/);
  await bell(b).click();
  const panel = b.getByRole('dialog', { name: '알림' });
  await expect(panel).toContainText('플랫폼 팀에 초대했습니다');
  await panel.getByRole('button', { name: '수락' }).click();
  await b.waitForURL(`**/team/${teamId}`);
  await expect(b.getByRole('heading', { name: '팀 ERD' })).toBeVisible();

  // A: 팀 ERD를 만들면 B도 편집할 수 있다
  await a.reload();
  await a.getByRole('button', { name: '새 팀 ERD' }).click();
  await a.waitForURL(/\/d\//);
  const teamErd = new URL(a.url()).pathname;
  await expect(a.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await b.reload();
  await b.getByRole('link', { name: '새 ERD' }).click();
  await b.waitForURL(`**${teamErd}`);
  await expect(b.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await addEntity(b, 400, 300, '팀엔티티', 'team_entity');
  await expect(entity(a, 'team_entity')).toBeVisible();

  // 공유 창에는 팀 접근이 한 줄로 보이고, 바꾸는 곳은 팀 관리
  await a.getByRole('button', { name: '공유', exact: true }).click();
  const shareDlg = a.getByRole('dialog', { name: '공유' });
  await expect(shareDlg).toContainText('플랫폼 팀원 전체');
  await shareDlg.getByRole('button', { name: '완료' }).click();

  // 팀 관리에서 팀원 권한을 보기로 → B의 열린 화면이 곧바로 보기 전용
  const teamTab = await a.context().newPage();
  await teamTab.goto(`/team/${teamId}`);
  await teamTab.getByLabel('새 ERD 팀원 권한').selectOption('VIEWER');
  await expect(b.locator('.save-status')).toContainText('보기 전용');
  await teamTab.close();
  await expect(b.getByRole('button', { name: '실행 취소' })).toHaveCount(0);
});

test('댓글: 멘션 알림을 누르면 그 엔티티와 댓글이 열리고, 답글은 실시간으로. 뷰어는 댓글 불가', async () => {
  await share('COMMENTER');
  await a.goto(url);
  await b.goto(url);
  await entity(a, 'member').locator('.entity-head').click();
  await a.getByRole('button', { name: /^댓글/ }).click();
  const aPanel = a.getByRole('complementary', { name: '댓글' });
  await expect(aPanel).toContainText(/엔티티 회원\S*에 새 댓글/);
  await aPanel.getByLabel('새 댓글').fill(`@${bPublicId.slice(0, 3)}`);
  await a.getByRole('option', { name: /편집자B/ }).click();
  await aPanel.getByLabel('새 댓글').pressSequentially('컬럼 이름 확인 부탁해요');
  await aPanel.getByRole('button', { name: '댓글 달기' }).click();
  await expect(aPanel.locator('.thread')).toHaveCount(1);
  await expect(aPanel.locator('.mention')).toHaveText('@편집자B');

  // B 화면: 엔티티에 댓글 배지가 실시간으로
  await expect(
    entity(b, 'member').locator('..').getByRole('button', { name: '댓글 1개' }),
  ).toBeVisible();

  // B: 알림을 누르면 이 ERD의 댓글 패널이 열리고 대상 엔티티가 선택된다
  await b.goto('/');
  await bell(b).click();
  await b
    .getByRole('dialog', { name: '알림' })
    .getByText(/회원님을 언급했습니다/)
    .first()
    .click();
  await b.waitForURL(`**${url}`);
  const bPanel = b.getByRole('complementary', { name: '댓글' });
  await expect(bPanel.locator('.thread.highlighted')).toContainText('컬럼 이름 확인 부탁해요');
  await expect(entity(b, 'member').locator('..')).toHaveClass(/selected/);

  // 답글은 A에게 바로 보인다
  await bPanel.getByLabel('답글').fill('확인했습니다');
  await bPanel.getByLabel('답글').press('Enter');
  await expect(aPanel.locator('.comment')).toHaveCount(2);
  await expect(aPanel).toContainText('확인했습니다');

  // A가 해결하면 열린 댓글 목록에서 빠진다
  await aPanel.getByRole('button', { name: '해결' }).click();
  await expect(aPanel.locator('.thread')).toHaveCount(0);
  await aPanel.getByText('해결됨', { exact: true }).click();
  await expect(aPanel.locator('.thread.resolved')).toHaveCount(1);

  // 뷰어는 읽기만
  await share('VIEWER');
  await b.reload();
  await b.getByRole('button', { name: /^댓글/ }).click();
  await expect(bPanel).toContainText('댓글 작성자 이상만 댓글을 달 수 있습니다');
  await expect(bPanel.getByLabel('새 댓글')).toHaveCount(0);
});

test('채팅은 실시간, 임베드는 링크 공유일 때만 읽기 전용으로 보인다', async ({ browser }) => {
  await share('EDITOR');
  await a.goto(url);
  await b.goto(url);
  await a.getByRole('button', { name: /^채팅( \(|$)/ }).click();
  await b.getByRole('button', { name: /^채팅( \(|$)/ }).click();
  await a.getByLabel('메시지', { exact: true }).fill('회의 10분 뒤에 시작해요');
  await a.getByLabel('메시지', { exact: true }).press('Enter');
  await expect(b.locator('.chat-bubble')).toHaveText(['회의 10분 뒤에 시작해요']);
  await b.getByLabel('메시지', { exact: true }).fill('네');
  await b.getByRole('button', { name: '보내기' }).click();
  await expect(a.locator('.chat-bubble')).toHaveText(['회의 10분 뒤에 시작해요', '네']);
  // 맨 앞(이전) 메시지를 지우면 상대 화면에서도 바로 사라진다
  await a.locator('.chat-item.mine').getByRole('button', { name: '메시지 삭제' }).click();
  await expect(a.locator('.chat-bubble')).toHaveText(['네']);
  await expect(b.locator('.chat-bubble')).toHaveText(['네']);

  // 채팅을 닫은 사람에게는 읽지 않은 수가 바로 뜨고, 열면 사라진다
  await b.getByRole('button', { name: /^채팅( \(|$)/ }).click();
  // 서버 응답이 늦어도 보낸 메시지는 바로 보인다
  await a.route(/\/chat$/, async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await a.getByLabel('메시지', { exact: true }).fill('확인 부탁해요');
  await a.getByLabel('메시지', { exact: true }).press('Enter');
  await expect(a.locator('.chat-item.sending .chat-bubble')).toHaveText('확인 부탁해요', {
    timeout: 500,
  });
  await expect(a.locator('.chat-item.sending')).toHaveCount(0);
  await expect(a.locator('.chat-bubble')).toHaveText(['네', '확인 부탁해요']);
  await a.unroute(/\/chat$/);
  const badge = b.getByRole('button', { name: '채팅 (읽지 않은 메시지 1개)' });
  await expect(badge).toContainText('1');
  await badge.click();
  await expect(b.locator('.chat-bubble')).toHaveText(['네', '확인 부탁해요']);
  await expect(b.locator('.btn-count.unread')).toHaveCount(0);
  await b.getByRole('button', { name: /^채팅( \(|$)/ }).click();
  await b.reload();
  await expect(b.getByRole('button', { name: '채팅', exact: true })).toBeVisible();
  await expect(b.locator('.btn-count.unread')).toHaveCount(0);

  // 임베드: 로그인 없는 브라우저
  const anon = await browser.newContext();
  const view = await anon.newPage();
  await view.goto(`/p/${id}`);
  await expect(view.getByText('이 ERD는 볼 수 없습니다')).toBeVisible();
  expect((await api(a, `/api/diagrams/${id}`, 'PATCH', { generalAccess: 'LINK' })).status).toBe(
    200,
  );
  await view.reload();
  await expect(entity(view, 'member')).toBeVisible();
  await expect(view.getByRole('link', { name: /ERDHub에서 열기/ })).toBeVisible();
  // 고칠 수 없다
  await entity(view, 'member').locator('.entity-head .title').first().dblclick();
  await expect(view.getByLabel('엔티티 논리명')).toHaveCount(0);
  // 보는 사람은 접속자 목록에 나타나지 않는다
  await view.waitForTimeout(500);
  await expect(a.locator('.participant', { hasText: /익명|보기/ })).toHaveCount(0);
  await expect(a.getByRole('button', { name: /^(익명|보기) — / })).toHaveCount(0);
  await anon.close();
  await api(a, `/api/diagrams/${id}`, 'PATCH', { generalAccess: 'RESTRICTED' });
});

test('따라가기: 접속자를 누르면 그 사람 화면(위치·배율)을 계속 따라가고, 다른 행동을 하면 멈춘다', async () => {
  await share('EDITOR');
  await a.goto(url);
  await b.goto(url);
  const transform = (p: Page) =>
    p.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform);
  const zoomOf = async (p: Page) => Number(/scale\(([\d.]+)\)/.exec(await transform(p))![1]);
  const follow = b.getByRole('button', { name: '소유자A 따라가기' });
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(b.getByText('소유자A님의 화면을 따라가는 중')).toBeVisible();

  // A가 확대·이동하면 B도 같은 배율로 따라온다
  await a.getByRole('button', { name: '확대' }).click();
  await a.getByRole('button', { name: '확대' }).click();
  const same = async () => Math.abs((await zoomOf(b)) - (await zoomOf(a))) < 0.001;
  await expect.poll(same).toBe(true);
  expect(await zoomOf(a)).toBeGreaterThan(1.1);
  await a.mouse.move(640, 500);
  await a.mouse.wheel(0, 300);
  await expect.poll(same).toBe(true);

  // 다시 누르면 멈춘다
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await expect(b.getByText('소유자A님의 화면을 따라가는 중')).toHaveCount(0);

  // 따라가다가 캔버스를 누르면 멈추고, 이후 A가 움직여도 그대로
  await follow.click();
  await expect(b.locator('.follow-frame')).toBeVisible();
  await b.mouse.click(300, 650);
  await expect(b.locator('.follow-frame')).toHaveCount(0);
  const before = await transform(b);
  await a.getByRole('button', { name: '축소' }).click();
  await b.waitForTimeout(500);
  expect(await transform(b)).toBe(before);
});

test('버전 기록: 고친 사람별 버전, 바뀐 곳 표시, 이전 버전 복원·이름 지정', async () => {
  await share('EDITOR');
  type Versions = {
    versions: { name: string; editors: { name: string }[] }[];
    current: unknown;
  };
  const versions = async () => (await api(a, `/api/diagrams/${id}/versions`)).json as Versions;

  // B가 엔티티를 추가하고 둘 다 나가면 B 이름으로 버전이 남는다
  await a.goto('/');
  await b.goto(url);
  await expect(b.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await addEntity(b, 700, 450, '버전확인', 'ver_check');
  await expect(b.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await b.goto('/');
  await expect
    .poll(async () => {
      const v = await versions();
      return v.current === null && v.versions[0]?.editors.map((u) => u.name).join();
    })
    .toBe('편집자B');

  const open = async () => {
    await a.getByRole('button', { name: '도구' }).click();
    await a.getByRole('menuitemradio', { name: '버전 기록' }).click();
  };
  await a.goto(url);
  await open();
  const panel = a.getByRole('complementary', { name: '버전 기록' });
  const items = panel.locator('.version-item');
  // 바뀐 것이 없으면 맨 위(최신) 버전이 선택된다
  await expect(items.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(items.first()).toContainText('편집자B');
  await expect(panel.getByLabel('이 버전의 변경사항')).toContainText('엔티티 1개 추가');
  await expect(entity(a, 'ver_check')).toHaveClass(/vm-added/);
  await expect(entity(a, 'member')).not.toHaveClass(/vm-/);
  // 미리보기는 고칠 수 없다
  await expect(a.getByRole('navigation', { name: '도구' })).toHaveCount(0);
  await panel.getByText('변경사항 표시').click();
  await expect(entity(a, 'ver_check')).not.toHaveClass(/vm-added/);
  await panel.getByText('변경사항 표시').click();

  // 이름 붙이기 → 이름 지정된 버전만 보기
  await items.first().getByRole('button', { name: '이 버전 이름 지정' }).click();
  await panel.getByLabel('버전 이름', { exact: true }).fill('확인 추가본');
  await panel.getByLabel('버전 이름', { exact: true }).press('Enter');
  await expect(items.first()).toContainText('확인 추가본');
  const total = await items.count();
  await panel.getByText('이름 지정된 버전만').click();
  await expect(items.filter({ hasText: '확인 추가본' })).toHaveCount(1);
  expect(await items.count()).toBeLessThan(total);
  await panel.getByText('이름 지정된 버전만').click();
  await a.getByRole('button', { name: '버전 기록 닫기' }).click();

  // A가 지우면 현재 버전에 A가 보이고, 지운 엔티티는 흐리게(삭제) 표시된다
  await entity(a, 'ver_check').locator('.entity-head').click();
  await a.keyboard.press('Delete');
  await expect(entity(a, 'ver_check')).toHaveCount(0);
  await expect(a.locator('.save-status')).toHaveText('모든 변경사항 저장됨');
  await open();
  await expect(items.first()).toContainText('현재 버전');
  await expect(items.first()).toContainText('소유자A');
  await expect(entity(a, 'ver_check')).toHaveClass(/vm-removed/);
  await expect(panel.getByLabel('이 버전의 변경사항')).toContainText('엔티티 1개 삭제');

  // 이전 버전(확인 추가본)으로 복원 → 되살아나고, 실행 취소도 된다
  await items.filter({ hasText: '확인 추가본' }).click();
  await a.getByRole('button', { name: '이 버전 복원' }).click();
  await expect(a.getByRole('complementary', { name: '버전 기록' })).toHaveCount(0);
  await expect(entity(a, 'ver_check')).toBeVisible();
  await expect(entity(a, 'ver_check')).not.toHaveClass(/vm-/);
  await a.getByRole('button', { name: '실행 취소' }).last().click();
  await expect(entity(a, 'ver_check')).toHaveCount(0);
  await a.keyboard.press('Control+y');
  await expect(entity(a, 'ver_check')).toBeVisible();
  // 복원 직전 상태(지운 상태)도 버전으로 남아 있다
  expect((await versions()).versions.length).toBeGreaterThanOrEqual(3);
});

test('공유 창: 소유자는 초대·역할 변경, 관리 권한이 없으면 목록만 본다', async () => {
  await share('EDITOR');
  await a.goto(url);
  await b.goto(url);
  // 소유자: 역할을 바꾸면 상대 목록에도 반영
  await a.getByRole('button', { name: '공유', exact: true }).click();
  const own = a.getByRole('dialog', { name: '공유' });
  await expect(own.getByLabel('공개 ID 또는 이메일')).toBeVisible();
  // 공개 범위: 바꾸면 바로 저장되고 설명이 따라 바뀐다
  await own.getByRole('radio', { name: '공개', exact: true }).click({ force: true });
  await expect(own).toContainText('라이브러리에 올라가고');
  const access = async () =>
    ((await api(a, `/api/diagrams/${id}`)).json as { diagram: { generalAccess: string } }).diagram
      .generalAccess;
  await expect.poll(access).toBe('PUBLIC');
  if (process.env.SHOT) await a.screenshot({ path: process.env.SHOT });
  await own.getByRole('radio', { name: '비공개' }).click({ force: true });
  await expect.poll(access).toBe('RESTRICTED');
  await own.getByLabel('편집자B 역할').selectOption('COMMENTER');
  await expect(own.getByLabel('편집자B 역할')).toHaveValue('COMMENTER');
  await own.getByRole('button', { name: '완료' }).click();

  await b.reload();
  await b.getByRole('button', { name: '공유', exact: true }).click();
  const dlg = b.getByRole('dialog', { name: '공유' });
  const rows = dlg.getByRole('region', { name: '액세스 권한이 있는 사용자' });
  await expect(dlg.getByRole('radio', { name: '비공개' })).toBeChecked();
  await expect(dlg.getByRole('radio', { name: '공개', exact: true })).toBeDisabled();
  await expect(rows).toContainText('소유자A');
  await expect(rows.getByRole('listitem').filter({ hasText: '편집자B (나)' })).toContainText(
    '댓글 가능',
  );
  await expect(dlg.getByLabel('공개 ID 또는 이메일')).toHaveCount(0);
  await expect(dlg.getByLabel(/역할$/)).toHaveCount(0);
  await expect(dlg).toContainText('권한은 ERD 소유자');
  await dlg.getByRole('button', { name: '완료' }).click();
});
