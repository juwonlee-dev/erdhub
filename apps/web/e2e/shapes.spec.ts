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

const pane = (page: Page) => page.locator('.react-flow__pane');

async function pick(page: Page, group: string, label: string) {
  await page.getByRole('button', { name: group, exact: true }).click();
  await page
    .getByRole('menu', { name: group })
    .getByRole('menuitemradio', { name: label, exact: true })
    .click();
}

/** 도구를 골라 빈 곳에 놓고 글자를 입력한다(text가 없으면 입력 없이 Esc) */
async function place(
  page: Page,
  group: string,
  label: string,
  x: number,
  y: number,
  text?: string,
) {
  await pick(page, group, label);
  await pane(page).click({ position: { x, y } });
  if (text !== undefined) await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

/** 캔버스 좌표(노드의 translate) */
const pos = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .first()
    .evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el.closest('.react-flow__node')!).transform);
      return { x: m.m41, y: m.m42 };
    });

test('도구 묶음마다 도형을 만들고 글자·색·크기를 바꾼다', async ({ page }) => {
  await openEmptyEditor(page);
  const groups: [string, string, string][] = [
    ['도형', '마름모', 'shape-diamond'],
    ['플로우차트', '시작/끝', 'shape-terminator'],
    ['시퀀스', 'ref', ''],
    ['UML', '클래스', 'shape-umlClass'],
  ];
  // 메뉴 항목 수: 도형 21, 시퀀스 15, 플로우차트 12, UML 16
  for (const [g, n] of [
    ['도형', 21],
    ['시퀀스', 15],
    ['플로우차트', 12],
    ['UML', 16],
  ] as const) {
    await page.getByRole('button', { name: g, exact: true }).click();
    await expect(page.getByRole('menu', { name: g }).getByRole('menuitemradio')).toHaveCount(n);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: g, exact: true }).click();
  }
  await place(page, groups[0]![0], groups[0]![1], 150, 100, '판단');
  await place(page, groups[1]![0], groups[1]![1], 400, 100, '시작');
  await place(page, groups[3]![0], groups[3]![1], 650, 100);
  await expect(page.getByTestId('shape-diamond')).toContainText('판단');
  await expect(page.getByTestId('shape-terminator')).toContainText('시작');
  // UML 클래스는 -- 줄로 칸을 나눈다
  await expect(page.getByTestId('shape-umlClass').locator('.compartments > div')).toHaveCount(3);

  // 기본 글자는 새로 입력하면 바뀐다
  await place(page, 'UML', '액터', 900, 100, '고객');
  await expect(page.getByTestId('shape-umlActor')).toHaveText('고객');

  // 속성 패널: 글자·색·글자 크기
  await page.getByTestId('shape-diamond').click();
  const insp = page.getByRole('complementary', { name: '속성' });
  await expect(insp.getByRole('heading', { name: '마름모' })).toBeVisible();
  await insp.locator('.field textarea, .field input').first().fill('분기');
  await insp.locator('.field textarea, .field input').first().press('Control+Enter');
  await expect(page.getByTestId('shape-diamond')).toContainText('분기');
  await insp.getByLabel('색 #2265c3').click();
  await expect(page.getByTestId('shape-diamond').locator('polygon')).toHaveAttribute(
    'fill',
    '#2265c3',
  );
  await insp.getByLabel('글자 크기').fill('20');
  await expect(page.getByTestId('shape-diamond').locator('.shape-text')).toHaveCSS(
    'font-size',
    '20px',
  );
  await insp.getByLabel('회전(°)').fill('45');
  await expect(page.getByTestId('shape-diamond').locator('.shape-inner')).toHaveAttribute(
    'style',
    /rotate\(45deg\)/,
  );

  // Undo로 하나씩 되돌린다
  await pane(page).click({ position: { x: 600, y: 600 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('shape-diamond').locator('.shape-inner')).not.toHaveAttribute(
    'style',
    /rotate/,
  );
});

test('연결선: 만들기·화살촉·글자·꺾는 점, 양 끝을 옮기면 따라온다', async ({ page }) => {
  await openEmptyEditor(page);
  await place(page, '도형', '사각형', 150, 150, 'A');
  await place(page, '도형', '타원', 550, 150, 'B');
  await page.getByRole('button', { name: '엔티티' }).click();
  await pane(page).click({ position: { x: 150, y: 450 } });
  await page.keyboard.type('member');
  await page.keyboard.press('Enter');

  await pick(page, '도형', '화살표');
  await expect(page.locator('.tool-hint')).toContainText('시작할 항목');
  await page.getByTestId('shape-rect').click();
  await expect(page.locator('.tool-hint')).toContainText('이을 항목');
  await page.getByTestId('shape-ellipse').click();
  await pick(page, 'UML', '합성');
  await page.getByTestId('shape-rect').click();
  await page.locator('.entity .entity-head').first().click();
  const conns = page.locator('.connector');
  await expect(conns).toHaveCount(2);

  // 선택한 연결선의 도구: 글자·점선·꺾은선
  // 두 도형 사이 선의 가운데를 누른다
  const ra = (await page.getByTestId('shape-rect').boundingBox())!;
  const eb = (await page.getByTestId('shape-ellipse').boundingBox())!;
  await page.mouse.click((ra.x + ra.width + eb.x) / 2, ra.y + ra.height / 2);
  const insp = page.getByRole('complementary', { name: '속성' });
  await expect(insp.getByRole('heading', { name: '연결선' })).toBeVisible();
  await insp.locator('.field textarea, .field input').first().fill('호출');
  await insp.locator('.field textarea, .field input').first().press('Enter');
  await expect(page.locator('.connector-label')).toHaveText('호출');
  await insp.getByLabel('점선').check();
  await expect(conns.first()).toHaveClass(/dashed/);
  await insp.getByLabel('끝').selectOption('triangle');
  await expect(conns.first().locator('.arrow-hollow')).toHaveCount(1);

  // 꺾는 점: + 로 추가 → 두 개의 선분으로
  await page.locator('.wp-add').first().click();
  await expect(page.locator('.wp-handle')).toHaveCount(1);
  await page.locator('.wp-handle').dblclick();
  await expect(page.locator('.wp-handle')).toHaveCount(0);

  // 끝 도형을 옮기면 선이 따라간다
  const path = () => conns.first().locator('.react-flow__edge-path').getAttribute('d');
  const before = await path();
  await pane(page).click({ position: { x: 900, y: 600 } });
  const b = (await page.getByTestId('shape-ellipse').boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 20, b.y + b.height / 2 + 150, { steps: 6 });
  await page.mouse.up();
  await expect.poll(path).not.toBe(before);

  // 도형을 지우면 붙은 선도 지워지고, Undo하면 함께 돌아온다
  await page.getByTestId('shape-rect').click();
  await page.keyboard.press('Delete');
  await expect(conns).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(conns).toHaveCount(2);
});

test('시퀀스: 생명선·활성 구간·메시지, 프래그먼트를 끌면 안의 항목도 함께', async ({ page }) => {
  await openEmptyEditor(page);
  await place(page, '시퀀스', '참여자(생명선)', 150, 80, 'Client');
  await place(page, '시퀀스', '참여자(생명선)', 450, 80, 'Server');
  const ll = page.getByTestId('shape-lifeline');
  await expect(ll).toHaveCount(2);
  await expect(ll.first()).toContainText('Client');

  // 활성 구간은 생명선 가운데에 붙는다
  await pick(page, '시퀀스', '활성 구간');
  await ll.nth(1).click({ position: { x: 80, y: 150 } });
  const act = await pos(page, 'shape-activation');
  const server = await pos(page, 'shape-lifeline');
  expect(act.x + 7).toBe(
    (await ll.nth(1).evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el.closest('.react-flow__node')!).transform);
      return m.m41;
    })) + 60,
  );
  expect(server.x).toBeLessThan(act.x);

  // 메시지(첫 클릭 높이에 가로선)와 자기 호출
  await pick(page, '시퀀스', '메시지');
  await ll.first().click({ position: { x: 60, y: 140 } });
  await ll.nth(1).click({ position: { x: 20, y: 140 } });
  await pick(page, '시퀀스', '메시지');
  await ll.first().click({ position: { x: 60, y: 250 } });
  await ll.first().click({ position: { x: 60, y: 250 } });
  const conns = page.locator('.connector');
  await expect(conns).toHaveCount(2);
  const d = (await conns.first().locator('.react-flow__edge-path').getAttribute('d'))!;
  const ys = [...d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
  expect(new Set(ys).size).toBe(1);

  // 생명선을 끌면 활성 구간이 함께 움직인다
  const gap = async () =>
    (await pos(page, 'shape-activation')).x -
    (await ll
      .nth(1)
      .evaluate(
        (el) => new DOMMatrix(getComputedStyle(el.closest('.react-flow__node')!).transform).m41,
      ));
  const a0 = await pos(page, 'shape-activation');
  const g0 = await gap();
  const lb = (await ll.nth(1).boundingBox())!;
  await page.mouse.move(lb.x + 60, lb.y + 20);
  await page.mouse.down();
  await page.mouse.move(lb.x + 160, lb.y + 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await pos(page, 'shape-activation')).x).toBeGreaterThan(a0.x + 50);
  expect(await gap()).toBe(g0);

  // 프래그먼트 안에 넣은 도형은 프래그먼트와 함께 움직인다
  await place(page, '시퀀스', 'loop (반복)', 650, 280, 'retry');
  await expect(page.getByTestId('shape-fragment')).toContainText('loop');
  await expect(page.getByTestId('shape-fragment')).toContainText('[retry]');
  await place(page, '시퀀스', '노트', 700, 340, '메모');
  const n0 = await pos(page, 'shape-note');
  const f0 = await pos(page, 'shape-fragment');
  const fb = (await page.getByTestId('shape-fragment').boundingBox())!;
  await page.mouse.move(fb.x + 30, fb.y + 200);
  await page.mouse.down();
  await page.mouse.move(fb.x - 70, fb.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await pos(page, 'shape-fragment')).x).toBeLessThan(f0.x - 50);
  const f1 = await pos(page, 'shape-fragment');
  await expect.poll(async () => (await pos(page, 'shape-note')).x).toBe(n0.x + f1.x - f0.x);
  // 한 번의 Undo로 함께 돌아온다
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await pos(page, 'shape-note')).x).toBe(n0.x);
});

test('도형·연결선이 PNG와 스냅샷 JSON에 들어간다', async ({ browser }) => {
  const page = await openAccountEditor(browser, '도형 ERD');
  await place(page, '플로우차트', '처리', 150, 150, '처리');
  await place(page, '플로우차트', '판단', 450, 150, '판단');
  await pick(page, '플로우차트', '꺾은선 화살표');
  await page.getByTestId('shape-process').click();
  await page.getByTestId('shape-decision').click();

  await page.getByRole('button', { name: '도구' }).click();
  await page.getByRole('menuitemradio', { name: '내보내기' }).click();
  await page.locator('.panel-tabs label', { hasText: '파일' }).click();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'PNG' }).click(),
  ]);
  // 이미지 크기가 두 도형을 모두 담는 너비(2배 해상도)
  const buf = await readFile(await png.path());
  const width = buf.readUInt32BE(16);
  expect(width).toBeGreaterThan((450 - 150 + 140) * 2);

  const [json] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '스냅샷 JSON' }).click(),
  ]);
  const file = JSON.parse(await readFile(await json.path(), 'utf8')) as {
    memos: { shape: string }[];
    connectors: { line: string }[];
  };
  expect(file.memos.map((m) => m.shape).sort()).toEqual(['decision', 'process']);
  expect(file.connectors).toEqual([expect.objectContaining({ line: 'elbow' })]);

  // 빈 ERD에 가져오면 연결선까지 그대로
  await openEmptyEditor(page);
  await page.getByRole('button', { name: '도구' }).click();
  await page.getByRole('menuitemradio', { name: '가져오기' }).click();
  await page.getByLabel('스냅샷 파일').setInputFiles(await json.path());
  await expect(page.getByTestId('shape-decision')).toContainText('판단');
  await expect(page.locator('.connector')).toHaveCount(1);
});

test('자동 정렬: 프레임 안의 항목은 프레임과 한 덩어리로 옮긴다', async ({ page }) => {
  await openEmptyEditor(page);
  await place(page, '도형', '프레임', 420, 300);
  await place(page, '도형', '마름모', 420, 300, '안');
  await place(page, '플로우차트', '시작/끝', 900, 520, '밖');
  const gap = async () => {
    const f = await pos(page, 'shape-frame');
    const i = await pos(page, 'shape-diamond');
    return { x: i.x - f.x, y: i.y - f.y };
  };
  const before = await gap();
  const out = await pos(page, 'shape-terminator');
  await pane(page).click({ position: { x: 1000, y: 60 } });
  await page.getByRole('button', { name: '도구' }).click();
  await page.getByRole('menuitemradio', { name: '자동 정렬' }).click();
  await page.getByRole('button', { name: /가로 흐름/ }).click();
  await expect.poll(() => pos(page, 'shape-terminator')).not.toEqual(out);
  expect(await gap()).toEqual(before);
});
