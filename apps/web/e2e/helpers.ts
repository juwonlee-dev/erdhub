import type { Browser, Page } from '@playwright/test';
import { api, loginAs } from './stack';

/** 로컬 ERD 저장소를 비우고 빈 에디터를 연다 */
export async function openEmptyEditor(page: Page): Promise<void> {
  await page.goto('/favicon.svg');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase('erdhub-local');
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      }),
  );
  await page.goto('/editor');
  await page.locator('.react-flow').waitFor();
}

/** 로그인해 새 ERD를 연다(체험용 편집기에서 막힌 내보내기를 볼 때). E2E 서버가 떠 있어야 한다 */
export async function openAccountEditor(browser: Browser, name: string): Promise<Page> {
  const page = await loginAs(browser, 'exporter@example.com', '내보내기');
  const res = await api(page, '/api/diagrams', 'POST', { name });
  await page.goto(`/d/${(res.json as { diagram: { id: string } }).diagram.id}`);
  await page.locator('.react-flow').waitFor();
  return page;
}
