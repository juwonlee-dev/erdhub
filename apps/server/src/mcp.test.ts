import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { entitiesOf, logOf, readEntity } from '@erdhub/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { deleteExpiredTokens } from './auth/tokens.js';
import { apiTokens } from './db/schema.js';
import { s256 } from './routes/oauth.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
let port: number;
const sessions: Record<'kim' | 'lee', string> = { kim: '', lee: '' };
type Who = keyof typeof sessions;

/** ERD를 다루는 도구와 diagram 말고 꼭 있어야 하는 인자 */
const DIAGRAM_TOOLS: Record<string, string[]> = {
  get_diagram: [],
  list_tables: [],
  get_table: ['tableId'],
  list_memos: [],
  list_shapes: [],
  list_connectors: [],
  list_domains: [],
  get_snapshot: [],
  create_table: ['name'],
  update_table: ['tableId'],
  update_tables: ['tables'],
  delete_table: ['tableId'],
  import_sql: ['sql'],
  create_memo: [],
  update_memo: ['memoId'],
  delete_memo: ['memoId'],
  create_shape: ['shapeType'],
  update_shape: ['shapeId'],
  delete_shape: ['shapeId'],
  create_connector: ['from', 'to'],
  update_connector: ['connectorId'],
  delete_connector: ['connectorId'],
  create_sequence_diagram: ['participants'],
  create_flowchart: ['nodes'],
  create_class_diagram: ['classes'],
  set_sequence_options: ['autoNumber'],
  add_column: ['tableId', 'column'],
  update_column: ['tableId', 'columnId', 'patch'],
  update_columns: ['columns'],
  delete_column: ['tableId', 'columnId'],
  create_relation: ['childTableId', 'parentTableId'],
  delete_relation: ['relGroupId'],
  create_domain: ['name'],
  update_domain: ['domainId'],
  delete_domain: ['domainId'],
  update_relation: ['relGroupId'],
  export_sql: [],
};

beforeAll(async () => {
  h = await createHarness();
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  port = (h.app.server.address() as { port: number }).port;
  for (const n of ['kim', 'lee'] as const) {
    const { session } = await h.login({
      sub: n,
      email: `${n}@example.com`,
      email_verified: true,
      name: n,
    });
    sessions[n] = session!;
  }
});
afterAll(async () => {
  await h?.close();
});

const api = (
  who: Who | null,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) =>
  h.app.inject({
    method,
    url,
    headers: { origin: WEB_ORIGIN },
    cookies: who ? { erdhub_session: sessions[who] } : {},
    ...(payload ? { payload } : {}),
  });

async function pat(who: Who, days = 30) {
  const res = await api(who, 'POST', '/api/me/ai/tokens', { name: '테스트', days });
  expect(res.statusCode).toBe(201);
  return res.json() as { token: string; item: { id: string } };
}

let rpcId = 0;
const rpc = (
  token: string | null,
  method: string,
  params?: object,
  headers: Record<string, string> = {},
) =>
  h.app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    payload: { jsonrpc: '2.0', id: ++rpcId, method, ...(params ? { params } : {}) },
  });

/** 도구 호출 → { ok, data | message } */
async function call(token: string, name: string, args: object) {
  const res = await rpc(token, 'tools/call', { name, arguments: args });
  expect(res.statusCode).toBe(200);
  const result = res.json().result as { content: { text: string }[]; isError?: boolean };
  const textOut = result.content[0]!.text;
  return result.isError
    ? { ok: false as const, message: textOut }
    : // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { ok: true as const, data: JSON.parse(textOut) as any };
}
async function ok(token: string, name: string, args: object) {
  const r = await call(token, name, args);
  if (!r.ok) throw new Error(`${name}: ${r.message}`);
  return r.data;
}

async function newDiagram(who: Who, name = 'MCP 테스트') {
  const res = await api(who, 'POST', '/api/diagrams', { name });
  return res.json().diagram.id as string;
}

async function until(fn: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('시간 초과');
}

describe('OAuth 2.1', () => {
  const redirect = 'http://127.0.0.1:33418/callback';

  async function register(uris = [redirect]) {
    return h.app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      headers: { origin: 'https://claude.ai' },
      payload: {
        client_name: 'Claude Code',
        redirect_uris: uris,
        token_endpoint_auth_method: 'none',
      },
    });
  }

  const verifier = 'v'.repeat(43) + 'xyz';
  const authorizeParams = (clientId: string, extra: Record<string, string> = {}) => ({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: s256(verifier),
    code_challenge_method: 'S256',
    state: 'st-1',
    scope: 'erd',
    resource: `${WEB_ORIGIN}/mcp`,
    ...extra,
  });

  it('메타데이터는 요청한 주소 기준으로, 허용하지 않은 주소면 기본 주소로', async () => {
    const as = (
      await h.app.inject({
        url: '/.well-known/oauth-authorization-server',
        headers: { host: 'localhost:5173' },
      })
    ).json();
    expect(as).toMatchObject({
      issuer: WEB_ORIGIN,
      authorization_endpoint: `${WEB_ORIGIN}/oauth/authorize`,
      token_endpoint: `${WEB_ORIGIN}/api/oauth/token`,
      registration_endpoint: `${WEB_ORIGIN}/api/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    const other = (
      await h.app.inject({
        url: '/.well-known/oauth-protected-resource/mcp',
        headers: { host: 'erd.example:8083' },
      })
    ).json();
    expect(other).toMatchObject({
      resource: 'http://erd.example:8083/mcp',
      authorization_servers: ['http://erd.example:8083'],
    });
    const evil = (
      await h.app.inject({
        url: '/.well-known/oauth-protected-resource',
        headers: { host: 'evil.example' },
      })
    ).json();
    expect(evil.resource).toBe(`${WEB_ORIGIN}/mcp`);
  });

  it('클라이언트 등록: 다른 출처에서도 되고, 위험한 돌아갈 주소는 거부', async () => {
    const res = await register();
    expect(res.statusCode).toBe(201);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.json()).toMatchObject({
      client_name: 'Claude Code',
      token_endpoint_auth_method: 'none',
      redirect_uris: [redirect],
    });
    for (const bad of [
      ['http://evil.example/cb'],
      ['javascript:alert(1)'],
      [],
      ['not a url'],
      ['https://x.example/cb#frag'],
    ])
      expect((await register(bad)).json().error).toBe('invalid_redirect_uri');
    expect(
      (await register(['cursor://anysphere.cursor-retrieval/oauth/callback'])).statusCode,
    ).toBe(201);
    const grants = await h.app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      payload: { redirect_uris: [redirect], grant_types: ['client_credentials'] },
    });
    expect(grants.json().error).toBe('invalid_client_metadata');
    const preflight = await h.app.inject({
      method: 'OPTIONS',
      url: '/api/oauth/token',
      headers: { origin: 'https://claude.ai' },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toMatch(/Authorization/);
  });

  it('동의 → 코드 → PKCE 토큰 → MCP 호출 → 갱신(회전) → 연결 해제', async () => {
    const clientId = (await register()).json().client_id as string;
    const query = new URLSearchParams(authorizeParams(clientId)).toString();

    expect((await api(null, 'GET', `/api/oauth/authorize?${query}`)).statusCode).toBe(401);
    const info = await api('kim', 'GET', `/api/oauth/authorize?${query}`);
    expect(info.json()).toEqual({
      client: { name: 'Claude Code', redirect: 'http://127.0.0.1:33418' },
    });

    // 잘못된 요청은 앱으로 돌려보내지 않고 화면에 알린다
    for (const [extra, message] of [
      [{ client_id: 'nope' }, /등록되지 않은/],
      [{ redirect_uri: 'http://127.0.0.1:1/other' }, /redirect_uri/],
      [{ code_challenge_method: 'plain' }, /PKCE/],
      [{ code_challenge: 'short' }, /PKCE/],
      [{ response_type: 'token' }, /response_type/],
      [{ scope: 'admin' }, /scope/],
    ] as const) {
      const res = await api(
        'kim',
        'GET',
        `/api/oauth/authorize?${new URLSearchParams(authorizeParams(clientId, extra))}`,
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toMatch(message);
    }

    // 다른 사이트에서 보낸 허락 요청은 막힌다(CSRF)
    const csrf = await h.app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { origin: 'https://evil.example' },
      cookies: { erdhub_session: sessions.kim },
      payload: { ...authorizeParams(clientId), approve: true },
    });
    expect(csrf.statusCode).toBe(403);

    const denied = await api('kim', 'POST', '/api/oauth/authorize', {
      ...authorizeParams(clientId),
      approve: false,
    });
    const deniedUrl = new URL(denied.json().redirect);
    expect(Object.fromEntries(deniedUrl.searchParams)).toEqual({
      error: 'access_denied',
      state: 'st-1',
      iss: WEB_ORIGIN,
    });

    const approved = await api('kim', 'POST', '/api/oauth/authorize', {
      ...authorizeParams(clientId),
      approve: true,
    });
    const back = new URL(approved.json().redirect);
    expect(back.origin + back.pathname).toBe(redirect);
    expect(back.searchParams.get('state')).toBe('st-1');
    expect(back.searchParams.get('iss')).toBe(WEB_ORIGIN);
    const code = back.searchParams.get('code')!;

    const token = (body: Record<string, string>) =>
      h.app.inject({
        method: 'POST',
        url: '/api/oauth/token',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'https://claude.ai',
        },
        payload: new URLSearchParams(body).toString(),
      });
    const wrong = await token({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: 'w'.repeat(43),
    });
    expect(wrong.json().error).toBe('invalid_grant');
    // 틀린 검증값으로 한 번 쓴 코드도 다시 쓸 수 없다(한 번만)
    const again = await token({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: verifier,
    });
    expect(again.json().error).toBe('invalid_grant');

    const code2 = new URL(
      (
        await api('kim', 'POST', '/api/oauth/authorize', {
          ...authorizeParams(clientId),
          approve: true,
        })
      ).json().redirect,
    ).searchParams.get('code')!;
    const otherClient = (await register()).json().client_id as string;
    expect(
      (
        await token({
          grant_type: 'authorization_code',
          code: code2,
          client_id: otherClient,
          code_verifier: verifier,
        })
      ).json().error,
    ).toBe('invalid_grant');

    const code3 = new URL(
      (
        await api('kim', 'POST', '/api/oauth/authorize', {
          ...authorizeParams(clientId),
          approve: true,
        })
      ).json().redirect,
    ).searchParams.get('code')!;
    const granted = await token({
      grant_type: 'authorization_code',
      code: code3,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: verifier,
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.headers['cache-control']).toBe('no-store');
    const t = granted.json();
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'erd' });
    expect(t.access_token).toMatch(/^erdhub_at_/);

    const list = await ok(t.access_token, 'list_diagrams', {});
    expect(Array.isArray(list.diagrams)).toBe(true);

    // 갱신: 새 토큰 한 벌, 이전 리프레시·액세스는 못 쓴다
    const refreshed = (
      await token({
        grant_type: 'refresh_token',
        refresh_token: t.refresh_token,
        client_id: clientId,
      })
    ).json();
    expect(refreshed.access_token).not.toBe(t.access_token);
    expect(
      (
        await token({
          grant_type: 'refresh_token',
          refresh_token: t.refresh_token,
          client_id: clientId,
        })
      ).json().error,
    ).toBe('invalid_grant');
    expect((await rpc(t.access_token, 'ping')).statusCode).toBe(401);
    expect((await rpc(refreshed.access_token, 'ping')).statusCode).toBe(200);
    expect(
      (
        await token({
          grant_type: 'refresh_token',
          refresh_token: refreshed.refresh_token,
          client_id: otherClient,
        })
      ).json().error,
    ).toBe('invalid_grant');

    for (const [body, error] of [
      [{ grant_type: 'password', client_id: clientId }, 'unsupported_grant_type'],
      [{ grant_type: 'authorization_code', client_id: clientId }, 'invalid_request'],
      [{ grant_type: 'refresh_token', client_id: clientId }, 'invalid_request'],
      [{ grant_type: 'authorization_code', code: 'x', code_verifier: 'y' }, 'invalid_request'],
    ] as const)
      expect((await token(body)).json().error).toBe(error);

    // 연결된 앱 목록과 해제
    const apps = (await api('kim', 'GET', '/api/me/ai')).json().apps;
    expect(apps).toEqual([expect.objectContaining({ clientId, name: 'Claude Code' })]);
    expect((await api('lee', 'DELETE', `/api/me/ai/apps/${clientId}`)).statusCode).toBe(404);
    expect((await api('kim', 'DELETE', `/api/me/ai/apps/${clientId}`)).statusCode).toBe(204);
    expect((await rpc(refreshed.access_token, 'ping')).statusCode).toBe(401);
    expect(
      (
        await token({
          grant_type: 'refresh_token',
          refresh_token: refreshed.refresh_token,
          client_id: clientId,
        })
      ).json().error,
    ).toBe('invalid_grant');
  });
});

describe('개인 토큰', () => {
  it('발급(한 번만 보임)·목록·폐기, 만료된 토큰은 못 쓴다', async () => {
    expect((await api(null, 'GET', '/api/me/ai')).statusCode).toBe(401);
    expect((await api('lee', 'POST', '/api/me/ai/tokens', { name: '', days: 30 })).statusCode).toBe(
      400,
    );
    expect((await api('lee', 'POST', '/api/me/ai/tokens', { name: 'x', days: 3 })).statusCode).toBe(
      400,
    );
    const { token, item } = await pat('lee', 7);
    expect(token).toMatch(/^erdhub_pat_/);
    const list = (await api('lee', 'GET', '/api/me/ai')).json().tokens;
    expect(list).toEqual([
      expect.objectContaining({ id: item.id, name: '테스트', lastUsedAt: null }),
    ]);
    expect(JSON.stringify(list)).not.toContain(token);

    expect((await rpc(token, 'ping')).json()).toEqual({ jsonrpc: '2.0', id: rpcId, result: {} });
    expect((await api('lee', 'GET', '/api/me/ai')).json().tokens[0].lastUsedAt).not.toBeNull();

    await h.db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiTokens.id, item.id));
    expect((await rpc(token, 'ping')).statusCode).toBe(401);

    const second = await pat('lee');
    expect((await api('kim', 'DELETE', `/api/me/ai/tokens/${second.item.id}`)).statusCode).toBe(
      404,
    );
    expect((await api('lee', 'DELETE', '/api/me/ai/tokens/not-a-uuid')).statusCode).toBe(404);
    expect((await api('lee', 'DELETE', `/api/me/ai/tokens/${second.item.id}`)).statusCode).toBe(
      204,
    );
    expect((await rpc(second.token, 'ping')).statusCode).toBe(401);
  });

  it('무제한 토큰은 만료되지 않고 정리에도 지워지지 않는다. 폐기하면 막힌다', async () => {
    const res = await api('lee', 'POST', '/api/me/ai/tokens', { name: '무제한', days: null });
    expect(res.statusCode).toBe(201);
    const { token, item } = res.json() as { token: string; item: { id: string } };
    expect(item).toMatchObject({ expiresAt: null });
    await deleteExpiredTokens(h.db);
    expect((await rpc(token, 'ping')).statusCode).toBe(200);
    await api('lee', 'DELETE', `/api/me/ai/tokens/${item.id}`);
    expect((await rpc(token, 'ping')).statusCode).toBe(401);
    // 기간을 빠뜨리면 무제한으로 만들지 않고 거부한다
    expect((await api('lee', 'POST', '/api/me/ai/tokens', { name: 'x' })).statusCode).toBe(400);
  });

  it('한 사람당 20개까지', async () => {
    const { db } = h;
    const me = (await api('kim', 'GET', '/api/me')).json().user.id as string;
    await db.delete(apiTokens).where(eq(apiTokens.userId, me));
    for (let i = 0; i < 20; i++) await pat('kim');
    expect((await api('kim', 'POST', '/api/me/ai/tokens', { name: 'x', days: 1 })).statusCode).toBe(
      409,
    );
    await db.delete(apiTokens).where(eq(apiTokens.userId, me));
  });
});

describe('MCP 프로토콜', () => {
  it('토큰이 없으면 401과 인증 서버 안내, 쿠키로는 쓸 수 없다', async () => {
    const res = await rpc(null, 'initialize');
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer realm="erdhub-mcp", resource_metadata="${WEB_ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
    const bad = await rpc('erdhub_pat_nope', 'initialize');
    expect(bad.headers['www-authenticate']).toMatch(/error="invalid_token"/);
    const cookie = await h.app.inject({
      method: 'POST',
      url: '/mcp',
      cookies: { erdhub_session: sessions.kim },
      payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
    });
    expect(cookie.statusCode).toBe(401);
    expect((await h.app.inject({ method: 'GET', url: '/mcp' })).statusCode).toBe(405);
  });

  it('initialize·알림·도구 목록·일괄 요청·오류 코드', async () => {
    const { token } = await pat('kim');
    const init = (
      await rpc(token, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      })
    ).json();
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'erdhub' },
    });
    expect(
      (await rpc(token, 'initialize', { protocolVersion: '1999-01-01' })).json().result
        .protocolVersion,
    ).toBe('2025-11-25');

    const note = await h.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${token}`, origin: 'https://evil.example' },
      payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(note.statusCode).toBe(202);

    const batch = await h.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${token}` },
      payload: [
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/cancelled' },
        { jsonrpc: '2.0', id: 2, method: 'resources/list' },
        { id: 3 },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } },
      ],
    });
    expect(batch.json()).toEqual([
      { jsonrpc: '2.0', id: 1, result: {} },
      {
        jsonrpc: '2.0',
        id: 2,
        error: { code: -32601, message: 'Method not found: resources/list' },
      },
      { jsonrpc: '2.0', id: 3, error: { code: -32600, message: 'Invalid Request' } },
      { jsonrpc: '2.0', id: 4, error: { code: -32602, message: 'Unknown tool: nope' } },
    ]);
  });

  it('도구 이름과 인자가 바뀌지 않는다(이미 연결한 AI 도구·프롬프트가 깨지지 않게)', async () => {
    const { token } = await pat('kim');
    const tools = (await rpc(token, 'tools/list')).json().result.tools as {
      name: string;
      inputSchema: { properties: Record<string, unknown> };
      annotations: { readOnlyHint: boolean };
    }[];
    const ours = new Map(tools.map((t) => [t.name, t]));
    expect([...ours.keys()].sort()).toEqual(
      [...Object.keys(DIAGRAM_TOOLS), 'list_diagrams', 'create_diagram'].sort(),
    );
    for (const [name, args] of Object.entries(DIAGRAM_TOOLS))
      expect(Object.keys(ours.get(name)!.inputSchema.properties), name).toEqual(
        expect.arrayContaining(['diagram', ...args]),
      );
    expect(ours.get('list_tables')!.annotations.readOnlyHint).toBe(true);
    expect(ours.get('delete_table')!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
  });
});

describe('MCP 도구', () => {
  it('idempotencyKey가 같으면 다시 불러도 하나만 만든다', async () => {
    const { token } = await pat('kim');
    const first = await ok(token, 'create_diagram', { name: '재시도', idempotencyKey: 'd1' });
    const again = await ok(token, 'create_diagram', { name: '재시도', idempotencyKey: 'd1' });
    expect(again).toEqual(first);
    const memo = { diagram: first.id, text: '메모' };
    const [a, b] = await Promise.all([
      ok(token, 'create_memo', { ...memo, idempotencyKey: 'm1' }),
      ok(token, 'create_memo', { ...memo, idempotencyKey: 'm1' }),
    ]);
    expect(b).toEqual(a);
    await ok(token, 'create_memo', memo);
    expect((await ok(token, 'get_snapshot', { diagram: first.id })).memos).toHaveLength(2);
    expect(
      (await call(token, 'create_memo', { ...memo, text: '다름', idempotencyKey: 'm1' })).ok,
    ).toBe(false);
    // 다른 사람의 같은 키는 별개이고, 실패한 호출은 키를 쓰지 않은 것으로 본다
    const lee = (await pat('lee')).token;
    expect((await call(lee, 'create_memo', { ...memo, idempotencyKey: 'm1' })).ok).toBe(false);
    expect((await call(token, 'create_memo', { ...memo, idempotencyKey: '' })).ok).toBe(false);
  });

  it('ERD를 만들고 도메인·테이블·관계를 편집하고, 웹 접속자에게 바로 보인다', async () => {
    const { token } = await pat('kim');
    const made = await ok(token, 'create_diagram', { name: 'AI가 만든 ERD' });
    expect(made.url).toBe(`${WEB_ORIGIN}/d/${made.id}`);
    expect((await ok(token, 'list_diagrams', { query: 'AI가' })).diagrams[0]).toMatchObject({
      id: made.id,
      role: 'OWNER',
    });

    // 웹에서 열어 둔 사람
    const live = connect(made.id, 'kim');
    await until(() => live.provider.isSynced);

    const diagram = made.url; // 주소로도 받는다
    expect(
      await ok(token, 'create_domain', { diagram, name: 'var50', type: 'varchar(50)' }),
    ).toMatchObject({ name: 'var50', updated: false });
    expect(
      await ok(token, 'create_domain', { diagram, name: 'var50', type: 'varchar(60)' }),
    ).toMatchObject({ type: 'varchar(60)', updated: true });
    const member = await ok(token, 'create_table', {
      diagram,
      name: '회원',
      pName: 'member',
      color: 'teal-deep',
      columns: [
        { name: '회원ID', pName: 'id', type: 'bigint', pk: true },
        { name: '이름', pName: 'name', domain: 'var50', notNull: true },
      ],
    });
    expect(member).toMatchObject({ pName: 'member', color: '#138a7d' });
    expect(member.columns).toEqual([
      expect.objectContaining({ pName: 'id', pk: true, notNull: true }),
      expect.objectContaining({
        pName: 'name',
        domain: 'var50',
        type: 'varchar(60)',
        notNull: true,
      }),
    ]);
    await until(() =>
      [...entitiesOf(live.doc).values()].some((e) => readEntity(e).pName === 'member'),
    );

    const order = await ok(token, 'create_table', {
      diagram,
      name: '주문',
      pName: 'orders',
      columns: [{ name: 'id', pk: true }],
    });
    expect(order.position).not.toEqual(member.position); // 겹치지 않게 놓는다
    const rel = await ok(token, 'create_relation', {
      diagram,
      childTableId: order.id,
      parentTableId: member.id,
      identifying: false,
    });
    expect(rel).toMatchObject({ parent: 'member', child: 'orders', identifying: false });
    const tables = (await ok(token, 'list_tables', { diagram })).tables;
    const fk = tables
      .find((t: { pName: string }) => t.pName === 'orders')
      .columns.find((c: { fk: boolean }) => c.fk);
    expect(fk).toMatchObject({ pName: 'id2', relGroupId: rel.relGroupId });

    // PK 해제 → 자식 FK도 연쇄 제거
    const pkId = member.columns[0].id as string;
    await ok(token, 'update_column', {
      diagram,
      tableId: member.id,
      columnId: pkId,
      patch: { pk: false },
    });
    const after = await ok(token, 'get_table', { diagram, tableId: order.id });
    expect(after.columns.map((c: { pName: string }) => c.pName)).toEqual(['id']);
    expect(after.relations).toEqual([]); // 이을 PK가 없어진 관계도 함께 지워진다(웹과 같음)
    await ok(token, 'update_column', {
      diagram,
      tableId: member.id,
      columnId: pkId,
      patch: { pk: true },
    });
    const rel2 = await ok(token, 'create_relation', {
      diagram,
      childTableId: order.id,
      parentTableId: member.id,
      cardinality: 'ONE_OR_MANY',
    });
    expect(rel2.cardinality).toBe('ONE_OR_MANY');
    expect(
      await ok(token, 'update_relation', {
        diagram,
        relGroupId: rel2.relGroupId,
        identifying: true,
      }),
    ).toMatchObject({ identifying: true });

    const added = await ok(token, 'add_column', {
      diagram,
      tableId: order.id,
      column: { name: '금액', pName: 'amount', type: 'int', defaultValue: '0' },
    });
    expect(added.columnId).toBeTruthy();
    expect(added.column).toMatchObject({ pName: 'amount', defaultValue: '0', notNull: false });
    await ok(token, 'update_columns', {
      diagram,
      columns: [
        { tableId: order.id, columnId: added.columnId, patch: { notNull: true, comment: '원' } },
        { tableId: member.id, columnId: member.columns[1].id, patch: { domain: '' } },
      ],
    });
    await ok(token, 'update_tables', {
      diagram,
      tables: [
        { tableId: order.id, color: '#123456' },
        { tableId: member.id, name: '회원들' },
      ],
    });
    const snap = await ok(token, 'get_snapshot', { diagram });
    expect(snap.diagram.counts).toMatchObject({ tables: 2, relations: 1, domains: 1 });
    expect(snap.tables.find((t: { id: string }) => t.id === order.id)).toMatchObject({
      color: '#123456',
    });

    const imported = await ok(token, 'import_sql', {
      diagram,
      sql: 'CREATE TABLE member (id INT PRIMARY KEY); CREATE TABLE item (id INT PRIMARY KEY, order_id BIGINT, FOREIGN KEY (order_id) REFERENCES orders(id));',
    });
    expect(imported.created.map((t: { pName: string }) => t.pName)).toEqual(['item']);
    expect(imported.skipped).toEqual(['member']);
    expect((await ok(token, 'export_sql', { diagram, dialect: 'postgresql' })).sql).toMatch(
      /CREATE TABLE "?item"?/,
    );

    // 히스토리: AI 편집이 사람이 읽을 수 있는 문구로
    await until(() => logOf(live.doc).length > 0);
    const log = logOf(live.doc).toArray();
    expect(log.every((e) => e.user === 'kim (AI)')).toBe(true);
    expect(log.map((e) => e.message)).toContain('엔티티 [회원] 생성');
    live.close();

    expect(
      (await call(token, 'delete_relation', { diagram, relGroupId: rel2.relGroupId })).ok,
    ).toBe(true);
    expect((await call(token, 'delete_table', { diagram, tableId: order.id })).ok).toBe(true);
  });

  it('메모·도형·커넥터와 한 번에 그리기', async () => {
    const { token } = await pat('kim');
    const diagram = await newDiagram('kim');
    const memo = await ok(token, 'create_memo', { diagram, content: '메모', color: 'blue' });
    expect(memo).toMatchObject({
      content: '메모',
      color: 'blue',
      size: { width: 200, height: 120 },
    });
    await ok(token, 'update_memo', {
      diagram,
      memoId: memo.id,
      content: '고침',
      size: { width: 300, height: 150 },
    });
    expect((await ok(token, 'list_memos', { diagram })).memos[0]).toMatchObject({
      content: '고침',
      size: { width: 300 },
    });

    const frag = await ok(token, 'create_shape', {
      diagram,
      shapeType: 'frame',
      fragmentType: 'loop',
      text: '3번',
      position: { x: 0, y: 900 },
    });
    expect(frag).toMatchObject({ shapeType: 'frame', fragmentType: 'loop', text: '3번' });
    const a = await ok(token, 'create_shape', {
      diagram,
      shapeType: 'lifeline',
      lifelineKind: 'rparticipant',
      text: 'A',
      bottomHeader: true,
    });
    expect(a.lifelineKind).toBe('participant');
    expect(a.warnings).toHaveLength(2);
    const b = await ok(token, 'create_shape', {
      diagram,
      shapeType: 'lifeline',
      lifelineKind: 'database',
      text: 'DB',
    });
    const msg = await ok(token, 'create_connector', {
      diagram,
      from: a.id,
      to: b.id,
      lineStyle: 'message',
      label: 'query',
      y: 300,
      delay: 20,
    });
    expect(msg).toMatchObject({
      lineStyle: 'message',
      y: 300,
      arrowEnd: 'arrow',
      arrowStyle: 'filled',
    });
    expect(msg.warnings).toEqual(['delay는 지원하지 않아 무시했습니다.']);
    const next = await ok(token, 'create_connector', {
      diagram,
      from: b.id,
      to: a.id,
      lineStyle: 'message',
      dashed: true,
      arrowStyle: 'open',
    });
    expect(next.y).toBe(350);
    await ok(token, 'update_connector', { diagram, connectorId: next.id, y: 400, label: 'rows' });
    const line = await ok(token, 'create_connector', {
      diagram,
      from: memo.id,
      to: frag.id,
      arrowStart: 'arrow',
      startStyle: 'diamond',
      arrowEnd: 'none',
      waypoints: [{ x: 10, y: 10 }],
    });
    expect(line).toMatchObject({
      lineStyle: 'straight',
      startStyle: 'diamond',
      arrowEnd: 'none',
      waypoints: [{ x: 10, y: 10 }],
    });
    expect(
      (
        await call(token, 'update_connector', {
          diagram,
          connectorId: line.id,
          lineStyle: 'message',
        })
      ).message,
    ).toMatch(/바꿀 수 없습니다/);
    expect(
      (await call(token, 'update_connector', { diagram, connectorId: line.id, y: 3 })).message,
    ).toMatch(/메시지에만/);
    const conns = (await ok(token, 'list_connectors', { diagram })).connectors;
    expect(conns.find((c: { id: string }) => c.id === next.id)).toMatchObject({
      y: 400,
      label: 'rows',
      dashed: true,
    });

    await ok(token, 'update_shape', {
      diagram,
      shapeId: frag.id,
      fragmentType: 'alt',
      text: '성공',
    });
    expect(
      (await call(token, 'update_shape', { diagram, shapeId: a.id, fragmentType: 'alt' })).ok,
    ).toBe(false);
    expect(
      (await call(token, 'update_shape', { diagram, shapeId: frag.id, lifelineKind: 'actor' })).ok,
    ).toBe(false);
    await ok(token, 'update_shape', {
      diagram,
      shapeId: a.id,
      lifelineKind: 'actor',
      color: '#ffffff',
    });
    const shapes = (await ok(token, 'list_shapes', { diagram })).shapes;
    expect(shapes.find((s: { id: string }) => s.id === frag.id)).toMatchObject({
      fragmentType: 'alt',
      text: '성공',
    });
    expect(shapes.find((s: { id: string }) => s.id === a.id)).toMatchObject({
      lifelineKind: 'actor',
      color: '#ffffff',
    });

    // 메모 id로 도형 도구를 부르면 못 찾는다
    expect((await call(token, 'delete_shape', { diagram, shapeId: memo.id })).ok).toBe(false);
    expect((await call(token, 'delete_connector', { diagram, connectorId: line.id })).ok).toBe(
      true,
    );
    expect((await call(token, 'delete_shape', { diagram, shapeId: b.id })).ok).toBe(true);
    expect((await ok(token, 'list_connectors', { diagram })).connectors).toEqual([]);
    expect((await call(token, 'delete_memo', { diagram, memoId: memo.id })).ok).toBe(true);

    const seq = await ok(token, 'create_sequence_diagram', {
      diagram,
      participants: ['User', { name: 'Server', kind: 'control' }],
      messages: [
        { from: 'User', to: 'Server', text: 'login' },
        { from: 'Server', to: 'User', text: 'ok', reply: true },
      ],
      autoActivation: true,
      autoNumber: true,
    });
    expect(seq).toMatchObject({
      messages: [expect.any(String), expect.any(String)],
      autoNumber: 1,
    });
    expect(await ok(token, 'set_sequence_options', { diagram, autoNumber: false })).toEqual({
      autoNumber: false,
      messages: 2,
    });

    const flow = await ok(token, 'create_flowchart', {
      diagram,
      nodes: [
        { id: 's', type: 'start' },
        { id: 'e', type: 'end' },
      ],
      edges: [{ from: 's', to: 'e' }],
    });
    expect(Object.keys(flow.nodes)).toEqual(['s', 'e']);
    const cls = await ok(token, 'create_class_diagram', {
      diagram,
      classes: [{ name: 'A' }, { name: 'B' }],
      relations: [{ from: 'B', to: 'A', type: 'inherit' }],
    });
    expect(Object.keys(cls.classes)).toEqual(['A', 'B']);
    expect(
      (
        await call(token, 'create_flowchart', {
          diagram,
          nodes: [{ id: 'x' }],
          edges: [{ from: 'x', to: 'y' }],
        })
      ).message,
    ).toMatch(/없는 노드/);
  });

  it('권한·잠금·잘못된 인자', async () => {
    const kim = (await pat('kim')).token;
    const lee = (await pat('lee')).token;
    const id = await newDiagram('kim');
    // 공유받지 않았으면 존재도 알 수 없다
    expect((await call(lee, 'get_diagram', { diagram: id })).message).toMatch(/찾을 수 없습니다/);
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    expect((await ok(lee, 'get_diagram', { diagram: id })).role).toBe('VIEWER');
    expect((await call(lee, 'create_table', { diagram: id, name: 'x' })).message).toMatch(
      /권한이 없습니다/,
    );

    // 잠금
    const live = connect(id, 'kim');
    await until(() => live.provider.isSynced);
    live.doc.getMap('meta').set('locked', true);
    await until(
      () => h.app.collab.hocuspocus.documents.get(id)?.getMap('meta').get('locked') === true,
    );
    expect((await call(kim, 'create_table', { diagram: id, name: 'x' })).message).toMatch(
      /잠긴 ERD/,
    );
    live.doc.getMap('meta').set('locked', false);
    await until(
      () => h.app.collab.hocuspocus.documents.get(id)?.getMap('meta').get('locked') === false,
    );
    live.close();

    expect((await call(kim, 'create_table', { diagram: id })).message).toMatch(
      /^잘못된 인자 'name'/,
    );
    expect(
      (await call(kim, 'create_table', { diagram: id, name: 'x', position: { x: 1e9, y: 0 } }))
        .message,
    ).toMatch(/position\.x/);
    expect(
      (await call(kim, 'create_table', { diagram: id, name: 'x', color: 'neon' })).message,
    ).toMatch(/알 수 없는 색/);
    expect(
      (
        await call(kim, 'create_table', {
          diagram: id,
          name: 'x',
          columns: [{ name: 'a', domain: 'nope' }],
        })
      ).message,
    ).toMatch(/도메인을 찾을 수 없습니다/);
    expect(
      (
        await call(kim, 'create_table', {
          diagram: id,
          name: 'x',
          columns: [{ name: 'a' }, { name: 'A' }],
        })
      ).message,
    ).toMatch(/겹칩니다/);
    expect((await call(kim, 'get_table', { diagram: id, tableId: 'nope' })).message).toMatch(
      /테이블을 찾을 수 없습니다/,
    );
    expect(
      (await call(kim, 'delete_relation', { diagram: id, relGroupId: 'nope' })).message,
    ).toMatch(/관계를/);
    expect((await call(kim, 'update_domain', { diagram: id, domainId: 'nope' })).message).toMatch(
      /도메인을/,
    );
    expect((await call(kim, 'import_sql', { diagram: id, sql: 'select 1' })).message).toMatch(
      /CREATE TABLE/,
    );
    expect((await call(kim, 'create_memo', { diagram: id, color: 'neon' })).message).toMatch(
      /메모 색/,
    );
    const t = await ok(kim, 'create_table', { diagram: id, name: 'p', pName: 'p' });
    const c = await ok(kim, 'create_table', { diagram: id, name: 'c', pName: 'c' });
    expect(
      (await call(kim, 'create_relation', { diagram: id, childTableId: c.id, parentTableId: t.id }))
        .message,
    ).toMatch(/PK가 없습니다/);
    // 도메인 규칙 위반은 도메인 문구 그대로
    expect(
      (await call(kim, 'create_table', { diagram: id, name: 'p', pName: 'P' })).message,
    ).toMatch(/물리명이 이미 있습니다/);
    expect(
      (await call(kim, 'create_diagram', { teamId: '00000000-0000-0000-0000-000000000000' }))
        .message,
    ).toMatch(/팀원이 아닙니다/);
  });
});

/** 세션 쿠키로 실제 웹소켓 접속(웹에서 ERD를 연 사람) */
function connect(id: string, who: Who) {
  const headers = { origin: WEB_ORIGIN, cookie: `erdhub_session=${sessions[who]}` };
  class CookieWebSocket extends WebSocket {
    constructor(url: string, protocols?: string | string[]) {
      super(url, protocols, { headers });
    }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({
    url: `ws://127.0.0.1:${port}/api/collab`,
    WebSocketPolyfill: CookieWebSocket,
    delay: 50,
    minDelay: 50,
  });
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: id,
    document: doc,
    token: 'cookie',
  });
  provider.attach();
  return {
    doc,
    provider,
    close() {
      provider.destroy();
      socket.destroy();
    },
  };
}
