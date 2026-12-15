import { defineConfig, devices } from '@playwright/test';

const PORT = 5180;
const API_PORT = 3011;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  // 협업·서비스 스펙은 같은 포트·DB의 E2E 서버를 띄우므로 파일을 하나씩 돌린다
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1400, height: 860 },
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 860 } },
    },
  ],
  // 에디터(/editor) 테스트는 API 서버 없이 돈다. 협업 테스트(collab.spec)는 E2E 전용 서버를
  // 직접 띄우고(e2e/stack.ts) Vite가 /api를 그쪽으로 넘긴다
  webServer: {
    // 개발 중인 `pnpm dev`(5173)와 함께 띄울 수 있게 잠금 검사를 건너뛴다
    command: `vite --port ${PORT} --strictPort --bypass-lock`,
    env: { API_URL: `http://127.0.0.1:${API_PORT}` },
    url: `http://127.0.0.1:${PORT}/editor`,
    reuseExistingServer: !process.env.CI,
  },
});
