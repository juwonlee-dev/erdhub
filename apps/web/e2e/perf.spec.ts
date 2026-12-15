import { expect, test } from '@playwright/test';
import { openEmptyEditor } from './helpers';

const ENTITIES = 200;

test(`엔티티 ${ENTITIES}개 패닝 프레임률`, async ({ page }) => {
  test.slow();
  await openEmptyEditor(page);
  await page.evaluate(async (n) => {
    const url = '/e2e/seed.ts'; // 변수로 넘겨 브라우저(Vite)에서만 해석되게 한다
    const m = (await import(/* @vite-ignore */ url)) as {
      seedGrid: (n: number) => Promise<void>;
    };
    await m.seedGrid(n);
  }, ENTITIES);
  await page.reload();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  // 확대 100%에서 측정(화면에 수십 개가 보이는 상태)
  await page.keyboard.press('Shift+0');
  await page.waitForTimeout(300);

  // 손 도구로 끌어서 패닝하는 동안 requestAnimationFrame 간격을 잰다
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const tick = (t: number) => {
      w.__frames.push(t);
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.keyboard.press('h');
  await page.mouse.move(700, 450);
  await page.mouse.down();
  for (let i = 0; i < 120; i++) {
    const d = i < 60 ? i : 120 - i;
    await page.mouse.move(700 - d * 8, 450 - d * 4);
  }
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });

  const gaps = frames.slice(1).map((t, i) => t - frames[i]!);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const fps = 1000 / avg;
  const sorted = [...gaps].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  console.log(
    `패닝 ${gaps.length}프레임: 평균 ${fps.toFixed(1)}fps, p95 프레임 ${p95.toFixed(1)}ms`,
  );
  // CI 머신 편차를 감안한 하한. 로컬 측정값은 로그로 확인한다
  expect(fps).toBeGreaterThan(45);
});
