import { expect, test, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { api, loginAs, startStack, stopStack } from './stack';

// M9: 라이브러리·헤더 검색·신고·관리자(사용자·기기·정지·신고·점검)·이메일 팀 초대
test.describe.configure({ mode: 'serial' });

let server: ChildProcess | undefined;
let owner: Page;
let other: Page;
let admin: Page;
let id = '';
let ownerId = '';

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  server = await startStack(true);
  owner = await loginAs(browser, 'pub@example.com', '공개하는사람');
  other = await loginAs(browser, 'reader@example.com', '읽는사람');
  admin = await loginAs(browser, 'admin@example.com', '관리자');
  ownerId = ((await api(owner, '/api/me')).json as { user: { id: string } }).user.id;

  const res = await api(owner, '/api/diagrams', 'POST', { name: '쇼핑몰 주문 모델' });
  id = (res.json as { diagram: { id: string } }).diagram.id;
  const patch = await api(owner, `/api/diagrams/${id}`, 'PATCH', {
    generalAccess: 'PUBLIC',
    description: '주문·결제·배송',
    tags: ['커머스', '주문'],
  });
  expect(patch.status).toBe(200);
});

test.afterAll(() => stopStack(server));

test('푸터: 로그인하지 않아도 개인정보처리방침·이용약관을 볼 수 있다', async ({ page }) => {
  await page.goto('/login');
  const footer = page.getByRole('contentinfo');
  await footer.getByRole('link', { name: '개인정보처리방침' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '개인정보처리방침' })).toBeVisible();
  await footer.getByRole('link', { name: '서비스 이용약관' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '서비스 이용약관' })).toBeVisible();
  // 긴 문서 아래에서 눌러도 새 문서의 처음부터 보인다
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(footer.getByRole('link', { name: '깃허브 프로필 juwonlee-dev' })).toBeVisible();

  // 오픈소스 라이선스: 쓰는 라이브러리와 저작권 표시·전문
  await footer.getByRole('link', { name: '오픈소스 라이선스' }).click();
  const react = page.locator('.license-list li', { hasText: /^react \d/ });
  await react.locator('summary').click();
  await expect(react.getByText('Permission is hereby granted', { exact: false })).toBeVisible();
  for (const name of ['@xyflow/react', 'elkjs', 'lucide-react', 'pretendard', 'yjs'])
    await expect(
      page.locator('.license-list summary strong').getByText(name, { exact: true }),
    ).toHaveCount(1);
});

test('첫 화면: 로그인 전에는 서비스 소개, 로그인하면 내 ERD', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /함께 그리세요/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /편집기/ })).toHaveCount(1);
  await expect(page.locator('.public-card', { hasText: '쇼핑몰 주문 모델' })).toBeVisible();
  await page.getByText('무료인가요?').click();
  await expect(page.getByText('무료 요금제로 기간 제한 없이', { exact: false })).toBeVisible();

  await page.getByRole('link', { name: '로그인 없이 체험하기' }).click();
  await expect(page).toHaveURL(/\/editor$/);
  await page.goto('/');
  await page.getByRole('banner').getByRole('link', { name: '로그인' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('link', { name: 'Google 계정으로 로그인' })).toBeVisible();

  // 로그인이 필요한 다른 주소는 예전처럼 로그인 화면으로
  await page.goto('/teams');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fteams$/);

  await other.goto('/');
  await expect(other.getByRole('heading', { name: '내 ERD' })).toBeVisible();
  // 화면 테마는 사용자 메뉴 안에서 바꾼다
  await other.getByRole('button', { name: '사용자 메뉴' }).click();
  await other.getByRole('menuitemradio', { name: '다크' }).click();
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
  await other.getByRole('menuitemradio', { name: '시스템 설정' }).click();
  await other.keyboard.press('Escape');
  await expect(other.getByRole('banner').getByRole('link', { name: '로그인' })).toHaveCount(0);
});

test('라이브러리: 검색·태그·사용자 페이지', async () => {
  await other.goto('/');
  await other.getByRole('link', { name: '라이브러리' }).click();
  await expect(other.getByRole('heading', { name: /라이브러리/ })).toBeVisible();
  await other.getByLabel('공개 ERD 검색').fill('결제');
  await other.getByLabel('공개 ERD 검색').press('Enter');
  await expect(other).toHaveURL(/q=%EA%B2%B0%EC%A0%9C/);
  const card = other.locator('.public-card', { hasText: '쇼핑몰 주문 모델' });
  await expect(card).toBeVisible();

  await other.getByLabel('공개 ERD 검색').fill('없는말');
  await other.getByLabel('공개 ERD 검색').press('Enter');
  await expect(card).toHaveCount(0);

  await other.goto('/library');
  await other
    .locator('.tag-cloud')
    .getByRole('link', { name: /커머스/ })
    .click();
  await expect(other).toHaveURL(/tag=/);
  await expect(card).toBeVisible();

  await card.getByRole('link', { name: '공개하는사람' }).click();
  await expect(other).toHaveURL(/\/u\//);
  await expect(other.locator('.public-card', { hasText: '쇼핑몰 주문 모델' })).toBeVisible();
});

test('헤더 ERD 검색(Ctrl+K): 내 ERD를 찾아 열고, 라이브러리로 넘어간다', async () => {
  await owner.goto('/');
  await expect(owner.getByRole('button', { name: /ERD 검색/ })).toBeVisible();
  await owner.keyboard.press('Control+k');
  const input = owner.getByLabel('ERD 검색어');
  await expect(input).toBeFocused();
  await input.fill('쇼핑몰');
  await expect(owner.getByRole('option', { name: /쇼핑몰 주문 모델/ })).toBeVisible();
  await input.press('Enter');
  await expect(owner).toHaveURL(new RegExp(`/d/${id}`));

  await owner.goto('/');
  await owner.getByRole('button', { name: /ERD 검색/ }).click();
  await owner.getByLabel('ERD 검색어').fill('없는ERD');
  await owner.getByRole('button', { name: /라이브러리에서/ }).click();
  await expect(owner).toHaveURL(/\/library\?q=/);
});

test('신고: 남의 ERD를 신고하면 관리자가 처리한다', async () => {
  await other.goto(`/d/${id}`);
  await other.getByRole('button', { name: '도구' }).click();
  await other.getByRole('menuitem', { name: '이 ERD 신고' }).click();
  const dialog = other.getByRole('dialog', { name: 'ERD 신고' });
  await dialog.getByLabel('스팸·광고').check();
  await dialog.getByLabel('자세한 내용 (선택)').fill('광고 링크가 있어요');
  await dialog.getByRole('button', { name: '신고' }).click();
  await expect(other.getByText('신고했습니다.')).toBeVisible();

  // 소유자에게는 신고 메뉴가 없다
  await owner.goto(`/d/${id}`);
  await owner.getByRole('button', { name: '도구' }).click();
  await expect(owner.getByRole('menuitem', { name: '이 ERD 신고' })).toHaveCount(0);
  await owner.keyboard.press('Escape');

  await admin.goto('/admin/reports');
  const report = admin.locator('.report', { hasText: '쇼핑몰 주문 모델' });
  await expect(report).toContainText('광고 링크가 있어요');
  await report.getByRole('button', { name: '공개 중지' }).click();
  await expect(report.getByText('공개 중지됨')).toBeVisible();
  await report.getByRole('button', { name: '처리 완료' }).click();
  await expect(report).toHaveCount(0);
  await admin.getByText('처리함', { exact: true }).click();
  await expect(admin.locator('.report', { hasText: '쇼핑몰 주문 모델' })).toBeVisible();

  // 공개 중지되어 라이브러리에서 빠진다
  await other.goto('/library');
  await expect(other.locator('.public-card', { hasText: '쇼핑몰 주문 모델' })).toHaveCount(0);
});

test('관리자: 일반 사용자는 들어올 수 없다', async () => {
  await other.goto('/admin');
  await expect(other.getByText('페이지를 찾을 수 없습니다')).toBeVisible();
  expect((await api(other, '/api/admin/stats')).status).toBe(404);
});

test('관리자: 개요·사용자 검색·기기 로그아웃·정지', async ({ browser }) => {
  await admin.goto('/');
  await admin.getByRole('button', { name: '사용자 메뉴' }).click();
  await admin.getByRole('menuitem', { name: '관리자' }).click();
  await expect(admin.getByRole('heading', { name: '개요' })).toBeVisible();
  await expect(admin.locator('.stat', { hasText: '가입자' })).toContainText('3');
  await expect(admin.getByText('ERD 공개 중지')).toBeVisible();

  // 두 번째 기기로 로그인
  const second = await loginAs(browser, 'pub@example.com', '공개하는사람');

  await admin.getByRole('link', { name: '사용자', exact: true }).click();
  await admin.getByLabel('사용자 검색').fill('pub@');
  await admin.getByLabel('사용자 검색').press('Enter');
  await expect(admin.locator('.table tbody tr')).toHaveCount(1);
  await admin.getByRole('link', { name: /공개하는사람/ }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/users/${ownerId}`));
  await expect(admin.getByRole('heading', { name: '접속 기기 2대' })).toBeVisible();

  // 기기 하나 로그아웃 → 그 기기는 로그인 화면으로
  await admin
    .locator('.device-list li')
    .first()
    .getByRole('button', { name: /로그아웃/ })
    .click();
  await expect(admin.getByRole('heading', { name: '접속 기기 1대' })).toBeVisible();
  const gone = [owner, second];
  const signedIn = (p: Page) =>
    api(p, '/api/me').then((r) => (r.json as { user: unknown }).user !== null);
  expect((await Promise.all(gone.map(signedIn))).sort()).toEqual([false, true]);

  // 정지 → 남은 기기도 끊기고 다시 로그인할 수 없다
  admin.once('dialog', (d) => void d.accept('테스트 정지'));
  await admin.getByRole('button', { name: '정지', exact: true }).click();
  await expect(admin.getByText(/정지됨 — 테스트 정지/)).toBeVisible();
  await expect(admin.getByRole('heading', { name: '접속 기기 0대' })).toBeVisible();
  for (const p of gone) expect(await signedIn(p)).toBe(false);

  await second.goto('/login');
  await second.getByRole('link', { name: /Google/ }).click();
  await second.locator('input[name=email]').fill('pub@example.com');
  await second.locator('input[name=name]').fill('공개하는사람');
  await second.getByRole('button', { name: '로그인' }).click();
  await expect(second.getByText('이용이 정지된 계정입니다.', { exact: false })).toBeVisible();

  await admin.getByRole('button', { name: '정지 해제' }).click();
  await expect(admin.getByRole('button', { name: '정지', exact: true })).toBeVisible();
  await second.context().close();
});

test('요금제: 관리자가 한도를 조정·적용하고 Pro를 부여한다', async ({ browser }) => {
  const free = await loginAs(browser, 'free@example.com', '무료사용자');
  const made = await api(free, '/api/diagrams', 'POST', { name: '첫 ERD' });
  const erd = (made.json as { diagram: { id: string } }).diagram.id;

  // 기록만 하는 동안에는 막지 않는다
  await admin.goto('/admin/plans');
  await expect(admin.getByText('기록만 하는 중')).toBeVisible();
  const limit = admin.getByLabel('Free 내 ERD (개)');
  await expect(limit).toHaveValue('5');
  await limit.fill('1');
  await admin.getByRole('button', { name: '한도 저장' }).click();
  await expect(admin.getByText('한도를 저장했습니다.')).toBeVisible();
  expect((await api(free, '/api/diagrams', 'POST', {})).status).toBe(201);

  admin.once('dialog', (d) => void d.accept());
  await admin.getByRole('button', { name: '한도 적용하기' }).click();
  await expect(admin.getByText('적용 중', { exact: true })).toBeVisible();
  await expect(admin.getByText('(1회)')).toBeVisible();

  // Free: 새로 만들 수 없고, PDF는 막히지만 PNG·SQL은 쓸 수 있다
  await free.goto('/');
  await free.getByRole('button', { name: '새 ERD' }).first().click();
  const limitDialog = free.getByRole('dialog', { name: '요금제 한도' });
  await expect(limitDialog).toContainText('Free 요금제에서는 ERD를 1개까지');
  await expect(limitDialog).toContainText('Pro 요금제 · 내 ERD: 무제한 · 매달 6,900원');
  await expect(limitDialog.getByRole('link', { name: 'Pro 구독하기' })).toBeVisible();
  const openExport = async () => {
    await free.goto(`/d/${erd}`);
    await free.getByRole('button', { name: '도구' }).click();
    await free.getByRole('menuitemradio', { name: '내보내기' }).click();
    await free.locator('.panel-tabs label', { hasText: '파일' }).click();
  };
  await openExport();
  await free.getByRole('button', { name: 'PDF' }).click();
  await expect(limitDialog).toContainText('Pro 요금제 · PDF·Excel·SVG 내보내기: 가능');
  await limitDialog.getByRole('button', { name: '닫기' }).click();
  await expect(limitDialog).toBeHidden();
  await expect(free.getByRole('button', { name: 'PNG' })).toBeEnabled();

  // Pro를 주면 바로 풀린다
  const freeId = ((await api(free, '/api/me')).json as { user: { id: string } }).user.id;
  await admin.goto(`/admin/users/${freeId}`);
  await expect(admin.getByRole('heading', { name: '요금제: Free' })).toBeVisible();
  await admin.getByRole('button', { name: 'Pro 부여' }).click();
  await expect(admin.getByRole('heading', { name: '요금제: Pro' })).toBeVisible();
  await openExport();
  await free.getByRole('button', { name: 'PDF' }).click();
  // 안내 창 없이 내보내기로 넘어간다(이 ERD는 비어 있다)
  await expect(free.getByText('내보낼 내용이 없습니다.')).toBeVisible();
  await expect(limitDialog).toBeHidden();
  expect((await api(free, '/api/diagrams', 'POST', {})).status).toBe(201);

  // 부여 목록에서 거두고, 다시 기록만 하도록
  await admin.goto('/admin/plans');
  admin.once('dialog', (d) => void d.accept());
  await admin.getByRole('button', { name: '무료사용자 Pro 거두기' }).click();
  await expect(admin.getByRole('heading', { name: '부여한 요금제 0건' })).toBeVisible();
  await admin.getByRole('button', { name: '기록만 하기' }).click();
  await expect(admin.getByText('기록만 하는 중')).toBeVisible();
  await free.context().close();
});

test('점검 모드: 일반 사용자는 안내만 보고, 끝나면 돌아온다', async () => {
  await admin.goto('/admin/maintenance');
  await admin.getByLabel(/안내 문구/).fill('DB 업그레이드 중입니다.');
  admin.once('dialog', (d) => void d.accept());
  await admin.getByRole('button', { name: '점검 시작' }).click();
  await expect(admin.getByText('점검 중', { exact: true })).toBeVisible();
  await expect(admin.getByText('점검 모드입니다. 관리자만 접속할 수 있습니다.')).toBeVisible();

  await other.goto('/library?q=주문');
  await expect(other.getByRole('heading', { name: '서비스 점검 중' })).toBeVisible();
  await expect(other.getByText('DB 업그레이드 중입니다.')).toBeVisible();
  expect((await api(other, '/api/diagrams')).status).toBe(503);

  // 문구를 고치면 새로고침하지 않아도 점검 화면에 바로 바뀐다
  await admin.getByLabel(/안내 문구/).fill('10분 뒤에 끝납니다.');
  await admin.getByRole('button', { name: '문구 저장' }).click();
  await expect(other.getByText('10분 뒤에 끝납니다.')).toBeVisible();

  // 끝내면 보던 주소로 저절로 돌아온다
  await admin.getByRole('button', { name: '점검 끝내기' }).click();
  await expect(admin.getByText('정상 운영')).toBeVisible();
  await expect(other.getByRole('heading', { name: '라이브러리' })).toBeVisible();
  expect(new URL(other.url()).searchParams.get('q')).toBe('주문');
  await other.goto('/');
  await expect(other.getByRole('heading', { name: '내 ERD' })).toBeVisible();
});

test('팀 초대: 공개 ID 대신 이메일로도 초대한다', async () => {
  await other.goto('/teams');
  await other.getByRole('button', { name: /새 팀/ }).first().click();
  await other.getByLabel('팀 이름').fill('이메일팀');
  await other.getByLabel(/초대할 사람/).fill('ADMIN@example.com');
  await other.getByRole('button', { name: /만들기/ }).click();
  await expect(other).toHaveURL(/\/team\//);
  await expect(other.getByText('관리자', { exact: true }).first()).toBeVisible();

  await other.getByLabel('팀원 초대').fill('nobody@example.com');
  await other.getByRole('button', { name: '초대', exact: true }).click();
  await expect(other.getByText('그 이메일로 가입한 사용자가 없습니다.')).toBeVisible();
});
