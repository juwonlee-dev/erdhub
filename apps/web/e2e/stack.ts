import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, type Browser, type Page } from '@playwright/test';

export const API_PORT = 3011;
const SERVER_DIR = fileURLToPath(new URL('../../server', import.meta.url));

/** E2E 서버(전용 DB·모의 로그인·API)를 띄운다. reset이면 DB를 새로 만든다 */
export async function startStack(reset: boolean): Promise<ChildProcess> {
  const child = spawn(
    'pnpm',
    ['exec', 'tsx', 'src/testing/e2e-stack.ts', ...(reset ? ['--reset'] : [])],
    {
      cwd: SERVER_DIR,
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`E2E 서버가 종료됨:\n${log}`);
    try {
      const res = await fetch(`http://127.0.0.1:${API_PORT}/api/health`);
      if (res.ok) return child;
    } catch {
      // 아직 준비 안 됨
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  stopStack(child);
  throw new Error(`E2E 서버가 시작되지 않음:\n${log}`);
}

/** 강제 종료(정상 종료 때의 마지막 저장을 거치지 않는다) */
export function stopStack(child: ChildProcess | undefined): void {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  } else {
    process.kill(-child.pid, 'SIGKILL');
  }
}

/** 새 브라우저(사용자)로 모의 Google 로그인 */
export async function loginAs(browser: Browser, email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByRole('link', { name: /Google/ }).click();
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=name]').fill(name);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByRole('heading', { name: '내 ERD' })).toBeVisible();
  return page;
}

/** 같은 출처 fetch(서버의 Origin 검사를 통과) */
export function api(page: Page, path: string, method = 'GET', body?: unknown) {
  return page.evaluate(
    async ([path, method, body]) => {
      const res = await fetch(path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : null,
      });
      return { status: res.status, json: (await res.json().catch(() => null)) as unknown };
    },
    [path, method, body] as const,
  );
}
