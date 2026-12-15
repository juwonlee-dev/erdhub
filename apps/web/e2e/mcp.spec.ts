import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { api, loginAs, startStack, stopStack } from './stack';

// MCP: OAuth 동의 화면 → 토큰 → AI 편집이 에디터에 보인다, AI 연결 화면(개인 토큰·복사·연결 해제)
test.describe.configure({ mode: 'serial' });

let server: ChildProcess | undefined;
let page: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  server = await startStack(true);
  page = await loginAs(browser, 'ai@example.com', '에이아이');
});
test.afterAll(() => stopStack(server));

/** 개발 서버(Vite) 프록시를 거쳐 MCP 도구를 부른다 */
async function mcp(token: string, name: string, args: object) {
  const res = await page.request.post('/mcp', {
    headers: { authorization: `Bearer ${token}` },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  expect(res.status()).toBe(200);
  const result = (await res.json()).result as { content: { text: string }[]; isError?: boolean };
  expect(result.isError, result.content[0]!.text).toBeFalsy();
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>;
}

test('OAuth: 동의 화면에서 허락하면 AI가 만든 테이블이 에디터에 보인다', async () => {
  const meta = await (await page.request.get('/.well-known/oauth-authorization-server')).json();
  expect(meta.authorization_endpoint).toMatch(/\/oauth\/authorize$/);
  const redirect = 'http://127.0.0.1:33418/callback';
  const reg = await page.request.post(meta.registration_endpoint, {
    data: { client_name: 'E2E 에이전트', redirect_uris: [redirect] },
  });
  const clientId = (await reg.json()).client_id as string;

  const verifier = 'e2e-verifier-'.padEnd(50, 'x');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
  });
  // 클라이언트의 로컬 콜백 서버 대신 받아 둔다
  let back: URL | undefined;
  await page.route(`${redirect}*`, (route) => {
    back = new URL(route.request().url());
    return route.fulfill({ body: 'ok' });
  });
  await page.goto(`/oauth/authorize?${query}`);
  await expect(page.getByText('E2E 에이전트')).toBeVisible();
  await expect(page.getByText('http://127.0.0.1:33418(으)로 돌아갑니다')).toBeVisible();
  await page.getByRole('button', { name: '허락' }).click();
  await expect.poll(() => back?.searchParams.get('state')).toBe('xyz');

  const tok = await page.request.post(meta.token_endpoint, {
    form: {
      grant_type: 'authorization_code',
      code: back!.searchParams.get('code')!,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: verifier,
    },
  });
  const accessToken = (await tok.json()).access_token as string;

  const made = await mcp(accessToken, 'create_diagram', { name: 'AI 주문 모델' });
  await page.goto(`/d/${made.id as string}`);
  await page.locator('.react-flow').waitFor();
  // 열어 둔 채로 AI가 편집 → 실시간으로 나타난다
  await mcp(accessToken, 'create_table', {
    diagram: made.id,
    name: '주문',
    color: 'teal-deep',
    columns: [{ name: '주문번호', pk: true }],
  });
  await expect(page.locator('.react-flow__node').getByText('주문번호').first()).toBeVisible();

  await page.goto('/settings/ai');
  const row = page.getByRole('row', { name: /E2E 에이전트/ });
  await expect(row).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: '연결 끊기' }).click();
  await expect(page.getByText('연결된 앱이 없습니다.')).toBeVisible();
  const after = await page.request.post('/mcp', {
    headers: { authorization: `Bearer ${accessToken}` },
    data: { jsonrpc: '2.0', id: 1, method: 'ping' },
  });
  expect(after.status()).toBe(401);
});

test('AI 연결 화면: 개인 토큰을 만들면 명령어에 채워지고, 폐기하면 막힌다', async () => {
  await page.goto('/');
  await page.getByRole('button', { name: '사용자 메뉴' }).click();
  await page.getByRole('menuitem', { name: 'AI 연결(MCP)' }).click();
  await expect(page.getByRole('heading', { name: 'AI 연결' })).toBeVisible();
  const origin = new URL(page.url()).origin;
  await expect(
    page.getByText(`claude mcp add --transport http erdhub ${origin}/mcp`),
  ).toBeVisible();

  // 토큰이 없으면 자리 표시가 든 명령어를 복사하지 못하게 하고 만들 곳으로 보낸다
  await page.locator('label', { hasText: '개인 토큰' }).click();
  await expect(page.getByRole('button', { name: 'Claude Code 설정 복사' })).toBeDisabled();
  await page.getByRole('button', { name: '토큰 만들기로 이동' }).click();
  await expect(page.getByLabel('토큰 이름')).toBeFocused();
  await page.getByLabel('토큰 이름').fill('E2E 노트북');
  await page.getByLabel('유효 기간').selectOption('무제한');
  await page.getByRole('button', { name: '토큰 만들기', exact: true }).click();
  await expect(page.getByText('[E2E 노트북] 토큰을 만들었습니다.')).toBeVisible();
  await expect(page.getByRole('row', { name: /E2E 노트북/ })).toContainText('무제한');
  const token = (await page.locator('.alert-success pre').textContent())!;
  expect(token).toMatch(/^erdhub_pat_/);
  // 개인 토큰 방식으로 바뀌고 명령어에 토큰이 들어간다
  await expect(page.getByRole('radio', { name: '개인 토큰' })).toBeChecked();
  await expect(page.getByText(`--header "Authorization: Bearer ${token}"`)).toBeVisible();
  await page.locator('label', { hasText: 'Codex CLI' }).click();
  await expect(page.getByText(`--bearer-token-env-var ERDHUB_MCP_TOKEN`)).toBeVisible();

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Codex CLI 설정 복사' }).click();
  await expect(page.getByRole('button', { name: 'Codex CLI 설정 복사' })).toHaveText('복사됨');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(token);

  expect((await mcp(token, 'list_diagrams', {})).diagrams).toBeDefined();
  const row = page.getByRole('row', { name: /E2E 노트북/ });
  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: '폐기' }).click();
  await expect(row).toHaveCount(0);
  const res = await page.request.post('/mcp', {
    headers: { authorization: `Bearer ${token}` },
    data: { jsonrpc: '2.0', id: 1, method: 'ping' },
  });
  expect(res.status()).toBe(401);
  expect((await api(page, '/api/me/ai')).json).toMatchObject({ tokens: [], apps: [] });
});
