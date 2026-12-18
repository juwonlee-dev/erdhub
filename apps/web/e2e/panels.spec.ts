import type { ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openAccountEditor, openEmptyEditor } from './helpers';
import { startStack, stopStack } from './stack';

let server: ChildProcess;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  server = await startStack(true);
});
test.afterAll(() => stopStack(server));

const SQL = `CREATE TABLE member (id BIGINT PRIMARY KEY, email VARCHAR(255) NOT NULL COMMENT '이메일');
CREATE TABLE orders (id BIGINT PRIMARY KEY, member_id BIGINT NOT NULL, total INT,
  FOREIGN KEY (member_id) REFERENCES member(id));
CREATE TABLE item (id BIGINT PRIMARY KEY, order_id BIGINT, name VARCHAR(100),
  FOREIGN KEY (order_id) REFERENCES orders(id));`;

async function openPanel(page: Page, label: string) {
  await page.getByRole('button', { name: '도구' }).click();
  await page.getByRole('menuitemradio', { name: label }).click();
  await expect(page.getByRole('complementary', { name: label })).toBeVisible();
}

async function importSql(page: Page) {
  await openPanel(page, '가져오기');
  await page.getByLabel('가져올 SQL·다이어그램 텍스트').fill(SQL);
  await page.getByRole('button', { name: '텍스트 가져오기' }).click();
  await expect(page.locator('.entity')).toHaveCount(3);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
}

test('가져오기 → 내보내기(SQL·TypeScript·파일)', async ({ browser }) => {
  const page = await openAccountEditor(browser, '내보내기 ERD');
  await importSql(page);
  // 같은 테이블을 다시 가져오면 건너뛴다
  await page
    .getByLabel('가져올 SQL·다이어그램 텍스트')
    .fill('CREATE TABLE member (id BIGINT PRIMARY KEY);');
  await page.getByRole('button', { name: '텍스트 가져오기' }).click();
  await expect(page.locator('.panel-notes')).toContainText('건너뜀: member');
  await expect(page.locator('.entity')).toHaveCount(3);

  await openPanel(page, '내보내기');
  const preview = page.getByLabel('SQL 미리보기');
  await expect(preview).toHaveValue(/CREATE TABLE `orders`/);
  await expect(preview).toHaveValue(/FOREIGN KEY[\s\S]*`member_id`[\s\S]*REFERENCES `member`/);
  await page.getByRole('combobox', { name: '데이터베이스' }).selectOption('postgresql');
  await expect(preview).toHaveValue(/CREATE TABLE "orders"/);
  const [sql] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '다운로드' }).click(),
  ]);
  expect(sql.suggestedFilename()).toBe('내보내기 ERD.sql');
  expect(await readFile(await sql.path(), 'utf8')).toContain('CREATE TABLE "item"');

  await page.locator('.panel-tabs label', { hasText: 'TypeScript' }).click();
  await expect(page.getByLabel('TypeScript 미리보기')).toHaveValue(/export interface Orders \{/);

  await page.locator('.panel-tabs label', { hasText: '파일' }).click();
  for (const [button, ext] of [
    ['PNG', 'png'],
    ['SVG', 'svg'],
    ['PDF', 'pdf'],
    ['Excel 정의서', 'xlsx'],
  ] as const) {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: button }).click(),
    ]);
    expect(file.suggestedFilename()).toBe(`내보내기 ERD.${ext}`);
    expect((await readFile(await file.path())).length).toBeGreaterThan(1000);
  }
  await page.context().close();
});

test('체험용 편집기: 엔티티 10개까지, 내보내기는 로그인 필요', async ({ page }) => {
  await openEmptyEditor(page);
  const alert = page.getByRole('alert');
  const paste = async (from: number, to: number) => {
    const names = Array.from({ length: to - from + 1 }, (_, i) => `t${from + i}`);
    await page
      .getByLabel('가져올 SQL·다이어그램 텍스트')
      .fill(names.map((n) => `CREATE TABLE ${n} (id BIGINT PRIMARY KEY);`).join('\n'));
    await page.getByRole('button', { name: '텍스트 가져오기' }).click();
  };
  await openPanel(page, '가져오기');
  await paste(1, 11);
  await expect(alert.getByText('10개까지', { exact: false }).first()).toBeVisible();
  await expect(page.locator('.entity')).toHaveCount(0);
  await paste(1, 9);
  await expect(page.locator('.entity')).toHaveCount(9);
  // 이미 있는 9개는 건너뛰므로 10개째까지는 들어간다
  await paste(1, 10);
  await expect(page.locator('.entity')).toHaveCount(10);

  // 붙여넣기도 막힌다(앞의 알림이 사라진 뒤 확인)
  await expect(alert).toHaveCount(0, { timeout: 8000 });
  await page.getByTestId('entity-t10').locator('.entity-head').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(alert.getByText('10개까지', { exact: false })).toBeVisible();

  await openPanel(page, '내보내기');
  // 화면 밖 엔티티는 그리지 않으므로 전체 개수는 SQL로 센다
  const sql = await page.getByLabel('SQL 미리보기').inputValue();
  expect(sql.match(/CREATE TABLE/g)).toHaveLength(10);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.getByRole('button', { name: '다운로드' }).click();
  await expect(alert.getByText('내보낼 수 없습니다', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: '복사', exact: true }).click();
  await expect(page.getByText('복사했습니다.')).toHaveCount(0);
  await page.locator('.panel-tabs label', { hasText: '파일' }).click();
  for (const name of ['PNG', 'SVG', 'PDF', 'Excel 정의서', /draw\.io/, 'erwin (.erwin)'])
    await page.getByRole('button', { name }).click();
  await page.waitForTimeout(1000);
  expect(downloads).toBe(0);

  await page.getByRole('button', { name: '내 ERD로 가기' }).last().click();
  await expect(page).toHaveURL(/\/login$/);
});

test('스냅샷 JSON을 내려받아 빈 ERD에 가져오면 관계가 유지된다', async ({ page }) => {
  await openEmptyEditor(page);
  await importSql(page);
  await openPanel(page, '내보내기');
  await page.locator('.panel-tabs label', { hasText: '파일' }).click();
  const [json] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '스냅샷 JSON' }).click(),
  ]);
  const path = await json.path();

  await openEmptyEditor(page);
  await openPanel(page, '가져오기');
  await page.getByLabel('스냅샷 파일').setInputFiles(path);
  await expect(page.locator('.entity')).toHaveCount(3);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await expect(page.getByTestId('entity-orders')).toContainText('member_id');
});

test('도메인·엔티티 목록·자동 정렬·히스토리', async ({ page }) => {
  await openEmptyEditor(page);
  await importSql(page);

  // 도메인: 추가하고 이름·타입 바꾸기
  await openPanel(page, '도메인');
  await page.getByRole('button', { name: '추가' }).click();
  const name = page.getByLabel('도메인 이름');
  await name.fill('ID');
  await name.press('Enter');
  await page.getByLabel('ID 타입').fill('BIGINT');
  await page.getByLabel('ID 타입').press('Enter');
  await expect(page.getByLabel('ID 타입')).toHaveValue('BIGINT');
  await page.getByLabel('도메인 검색').fill('없는이름');
  await expect(page.getByText('검색 결과가 없습니다.')).toBeVisible();

  // 엔티티 목록: 검색·정렬·클릭하면 선택
  await openPanel(page, '엔티티 목록');
  const rows = page.locator('.entity-list tbody tr');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: '물리명' }).click();
  await expect(rows.first()).toContainText('item');
  await page.getByRole('button', { name: '물리명' }).click();
  await expect(rows.first()).toContainText('orders');
  await page.getByLabel('엔티티 검색').fill('ord');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);

  // 자동 정렬: 계층형은 부모가 자식보다 왼쪽, Ctrl+Z로 원래 자리
  await page.locator('.react-flow__pane').click({ position: { x: 300, y: 600 } });
  // 화면 좌표가 아니라 캔버스 좌표(노드의 translate)로 비교한다
  const x = (pName: string) =>
    page
      .getByTestId(`entity-${pName}`)
      .evaluate(
        (el) => new DOMMatrix(getComputedStyle(el.closest('.react-flow__node')!).transform).m41,
      );
  const before = await x('item');
  await openPanel(page, '자동 정렬');
  await page.getByRole('button', { name: /계층형/ }).click();
  await expect.poll(() => x('item')).not.toBe(before);
  expect(await x('member')).toBeLessThan(await x('orders'));
  expect(await x('orders')).toBeLessThan(await x('item'));
  // 선택 표시는 마지막에 누른 정렬로 옮겨 가고, 되돌리면 사라진다
  const tile = (name: RegExp) => page.getByRole('button', { name });
  await expect(tile(/계층형/)).toHaveAttribute('aria-pressed', 'true');
  await tile(/가로 흐름/).click();
  await expect(tile(/가로 흐름/)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.layout-tile[aria-pressed="true"]')).toHaveCount(1);
  await page.locator('.react-flow__pane').click({ position: { x: 300, y: 600 } });
  await page.keyboard.press('Control+z');
  await expect(tile(/계층형/)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.react-flow__pane').click({ position: { x: 300, y: 600 } });
  await page.keyboard.press('Control+z');
  await expect.poll(() => x('item')).toBe(before);
  await expect(page.locator('.layout-tile[aria-pressed="true"]')).toHaveCount(0);

  // 히스토리: 내 변경이 최신순으로
  await openPanel(page, '히스토리');
  const log = page.locator('.log-list li');
  await expect(log.first()).toContainText('항목 3개 이동');
  await expect(log.last()).toContainText('엔티티 3개 가져오기');
});

test('자동 정렬: 화면 밖·축소 상태에서도 실제 크기(컬럼 수)로 겹치지 않게', async ({ page }) => {
  // 정렬 결과 전체를 큰 제목 모드(축소 0.45 미만)가 아닌 배율로 한 화면에 보려고 큰 창을 쓴다
  await page.setViewportSize({ width: 3200, height: 2400 });
  await openEmptyEditor(page);
  // 컬럼 수가 2~25개로 제각각인 테이블 10개, 이어진 관계
  const sql = Array.from({ length: 10 }, (_, i) => {
    const cols = Array.from({ length: 1 + ((i * 7) % 24) }, (_, k) => `c${k} VARCHAR(40)`);
    const fk = i
      ? `, t${i - 1}_id BIGINT, FOREIGN KEY (t${i - 1}_id) REFERENCES t${i - 1}(id)`
      : '';
    return `CREATE TABLE t${i} (id BIGINT PRIMARY KEY, ${cols.join(', ')}${fk});`;
  }).join('\n');
  await openPanel(page, '가져오기');
  await page.getByLabel('가져올 SQL·다이어그램 텍스트').fill(sql);
  await page.getByRole('button', { name: '텍스트 가져오기' }).click();
  await expect(page.locator('.entity')).not.toHaveCount(0);

  /** 화면에 그려진 노드끼리 겹치는 쌍 */
  const overlaps = () =>
    page.evaluate(() => {
      const rects = [...document.querySelectorAll('.react-flow__node')].map((n) => ({
        id: n.getAttribute('data-id'),
        r: n.getBoundingClientRect(),
      }));
      const out: string[] = [];
      rects.forEach((a, i) =>
        rects.slice(i + 1).forEach((b) => {
          if (
            a.r.left < b.r.right &&
            b.r.left < a.r.right &&
            a.r.top < b.r.bottom &&
            b.r.top < a.r.bottom
          ) {
            out.push(`${a.id}/${b.id}`);
          }
        }),
      );
      return out;
    });

  await openPanel(page, '자동 정렬');
  for (const layout of [
    /계층형/,
    /표준 그리드/,
    /가로 흐름/,
    /^원형/,
    /나선형/,
    /대각선/,
    /^트리/,
    /관계망/,
  ]) {
    // 크게 확대해 대부분의 테이블이 화면 밖에 있게 한다
    for (let k = 0; k < 6; k++) await page.getByRole('button', { name: '확대' }).click();
    await page.getByRole('button', { name: layout }).click();
    await expect(page.getByText('자동 정렬했습니다.').first()).toBeVisible();
    // 전체가 보이도록 맞춘 뒤(모든 노드가 그려짐) 겹침 검사
    await page.waitForTimeout(600);
    await expect(page.locator('.entity')).toHaveCount(10);
    expect(await overlaps(), String(layout)).toEqual([]);
  }
});

test('다이어그램 형식: Mermaid 붙여넣기, draw.io 파일 가져오기, 형식별 내보내기', async ({
  browser,
}) => {
  const page = await openAccountEditor(browser, '형식 ERD');
  await openPanel(page, '가져오기');
  await page.getByLabel('가져올 SQL·다이어그램 텍스트').fill(`erDiagram
  team ||..o{ member : has
  team { bigint id PK }
  member { bigint id PK
    varchar email "이메일" }`);
  await page.getByRole('button', { name: '텍스트 가져오기' }).click();
  await expect(page.locator('.entity')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  // 내보낸 draw.io 파일을 새 ERD에 가져오면 같은 구조
  await openPanel(page, '내보내기');
  await page.locator('.panel-tabs label', { hasText: '파일' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /draw\.io/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.drawio$/);
  const drawio = await readFile((await download.path())!, 'utf8');
  expect(drawio).toContain('ERzeroToMany');
  for (const name of [
    /yEd/,
    /^Graphviz \(/,
    /위치 포함/,
    /Mermaid/,
    /PlantUML/,
    /IDEA/,
    /erwin XML/,
  ]) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
  const [erwinDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'erwin (.erwin)' }).click(),
  ]);
  expect(erwinDownload.suggestedFilename()).toMatch(/\.erwin$/);
  const erwin = await readFile((await erwinDownload.path())!);
  expect(erwin.subarray(5, 8).toString()).toBe('GDM');

  await openEmptyEditor(page);
  await openPanel(page, '가져오기');
  await page.getByLabel('다이어그램 파일').setInputFiles({
    name: 'erd.drawio',
    mimeType: 'application/xml',
    buffer: Buffer.from(drawio),
  });
  await expect(page.locator('.entity')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.getByTestId('entity-member')).toContainText('email');

  // erwin 바이너리도 다시 가져오면 같은 구조(논리명 포함)
  await openEmptyEditor(page);
  await openPanel(page, '가져오기');
  await page.getByLabel('다이어그램 파일').setInputFiles({
    name: 'erd.erwin',
    mimeType: 'application/octet-stream',
    buffer: erwin,
  });
  await expect(page.locator('.entity')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.getByTestId('entity-member')).toContainText('email');
});

test('명령 팔레트·테이블 찾기·관련 테이블 강조·T로 바로 추가', async ({ page }) => {
  await openEmptyEditor(page);
  await importSql(page);
  const k = page.keyboard;
  const pane = page.locator('.react-flow__pane');

  // Ctrl+K: 명령을 찾아 실행
  await pane.click({ position: { x: 5, y: 5 } });
  await k.press('Control+k');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await expect(palette).toBeVisible();
  await k.type('엔티티 목록');
  await k.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('complementary', { name: /엔티티 목록/ })).toBeVisible();

  // Ctrl+F: 테이블을 찾으면 고르고 그 자리로 간다
  await pane.click({ position: { x: 5, y: 5 } });
  await k.press('Control+f');
  const find = page.getByRole('dialog', { name: '테이블 찾기' });
  await k.type('orders');
  await expect(find).toContainText('테이블 1 / 3');
  await k.press('Enter');
  await expect(page.getByTestId('entity-orders')).toHaveClass(/selected/);

  // 컬럼 이름으로도 찾는다
  await pane.click({ position: { x: 5, y: 5 } });
  await k.press('Control+f');
  await k.type('email');
  await expect(find.getByRole('option', { name: /email/ })).toBeVisible();
  await k.press('Enter');
  await expect(page.getByTestId('entity-member')).toHaveClass(/selected/);

  // 엔티티를 가리키면 이어진 것만 또렷하고 나머지는 흐리다
  await page.keyboard.press('Shift+Digit1');
  await page.waitForTimeout(400); // 화면 맞추기 애니메이션이 끝난 뒤 가리킨다
  const nodeOf = (pName: string) =>
    page.locator('.react-flow__node', { has: page.getByTestId(`entity-${pName}`) });
  const opacity = (pName: string) =>
    nodeOf(pName).evaluate((el) => Number(getComputedStyle(el).opacity));
  await page.getByTestId('entity-item').locator('.entity-head').hover();
  await expect.poll(() => opacity('member')).toBeLessThan(0.5);
  await expect.poll(() => opacity('orders')).toBe(1);
  // 잠깐 벗어났다 돌아오면(겹친 선 위를 지나거나 확대·축소할 때) 강조가 깜빡이지 않는다
  await nodeOf('member').evaluate((el) => {
    const w = window as unknown as { maxOpacity: number; sampling: boolean };
    w.maxOpacity = 0;
    w.sampling = true;
    const tick = () => {
      w.maxOpacity = Math.max(w.maxOpacity, Number(getComputedStyle(el).opacity));
      if (w.sampling) requestAnimationFrame(tick);
    };
    tick();
  });
  await page.mouse.move(5, 400);
  await page.waitForTimeout(150);
  await page.getByTestId('entity-item').locator('.entity-head').hover();
  await page.waitForTimeout(800);
  const flicker = await page.evaluate(() => {
    const w = window as unknown as { maxOpacity: number; sampling: boolean };
    w.sampling = false;
    return w.maxOpacity;
  });
  expect(flicker).toBeLessThan(0.5);
  await page.mouse.move(5, 400);
  await expect.poll(() => opacity('member')).toBe(1);

  // T: 마우스 자리에 바로 만들고 이름을 입력한다
  await page.mouse.move(700, 600);
  await k.press('t');
  await expect(page.getByLabel('엔티티 논리명')).toBeFocused();
  await expect(page.locator('.entity')).toHaveCount(4);
});
