import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chatMessages, diagrams, reports, users } from './db/schema.js';
import { MAX_DIAGRAMS_PER_USER } from './billing/plans.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
let port: number;
const sessions = { kim: '', lee: '' };
type Who = keyof typeof sessions;

beforeAll(async () => {
  h = await createHarness();
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  port = (h.app.server.address() as { port: number }).port;
  for (const n of ['kim', 'lee'] as const) {
    const user = { sub: n, email: `${n}@example.com`, email_verified: true, name: n };
    sessions[n] = (await h.login(user)).session!;
  }
});
afterAll(async () => {
  await h?.close();
});

const post = (who: Who, url: string, payload: object, key?: string) =>
  h.app.inject({
    method: 'POST',
    url,
    headers: { origin: WEB_ORIGIN, ...(key ? { 'idempotency-key': key } : {}) },
    cookies: { erdhub_session: sessions[who] },
    payload,
  });
const newDiagram = async (who: Who = 'kim') =>
  (await post(who, '/api/diagrams', {})).json().diagram.id as string;
const chats = (id: string) =>
  h.db.select().from(chatMessages).where(eq(chatMessages.diagramId, id));

describe('Idempotency-Key', () => {
  it('같은 키로 다시 보내면 처음 응답을 돌려주고 또 만들지 않는다', async () => {
    const id = await newDiagram();
    const url = `/api/diagrams/${id}/chat`;
    const key = randomUUID();
    const first = await post('kim', url, { body: '안녕' }, key);
    const again = await post('kim', url, { body: '안녕' }, key);
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect(again.headers['content-type']).toBe(first.headers['content-type']);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(await chats(id)).toHaveLength(1);
  });

  it('키가 없거나 다르면 지금까지처럼 매번 만든다', async () => {
    const id = await newDiagram();
    const url = `/api/diagrams/${id}/chat`;
    for (const key of [undefined, undefined, randomUUID(), randomUUID()])
      expect((await post('kim', url, { body: 'ㅇㅇ' }, key)).statusCode).toBe(201);
    expect(await chats(id)).toHaveLength(4);
  });

  it('동시에 와도 한 번만 처리한다(팀·사본·댓글·스냅샷)', async () => {
    const id = await newDiagram();
    for (const [url, body] of [
      ['/api/teams', { name: '팀' }],
      [`/api/diagrams/${id}/copy`, {}],
      [`/api/diagrams/${id}/comments`, { targetType: 'diagram', body: '댓글' }],
      [`/api/diagrams/${id}/snapshots`, { name: '스냅샷' }],
    ] as const) {
      const key = randomUUID();
      const all = await Promise.all([1, 2, 3].map(() => post('kim', url, body, key)));
      expect(
        all.map((r) => r.statusCode),
        url,
      ).toEqual([201, 201, 201]);
      expect(new Set(all.map((r) => r.body)).size, url).toBe(1);
    }
  });

  it('응답을 받기 전에 연결이 끊겨도 다시 보내면 하나만 남는다', async () => {
    const id = await newDiagram();
    const url = `/api/diagrams/${id}/chat`;
    const key = randomUUID();
    const body = JSON.stringify({ body: '끊김' });
    await new Promise<void>((resolve) => {
      const req = request({
        port,
        host: '127.0.0.1',
        method: 'POST',
        path: url,
        headers: {
          origin: WEB_ORIGIN,
          cookie: `erdhub_session=${sessions.kim}`,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'idempotency-key': key,
        },
      });
      req.on('error', () => resolve());
      // 서버가 본문까지 받아 처리를 시작하면 끊는다
      h.app.server.once('request', (r) => r.once('end', () => setImmediate(() => req.destroy())));
      req.on('close', () => resolve());
      req.end(body);
    });
    expect((await post('kim', url, { body: '끊김' }, key)).statusCode).toBe(201);
    expect(await chats(id)).toHaveLength(1);
  });

  it('실패는 남기지 않고, 다른 요청·다른 사람과 섞이지 않는다', async () => {
    const id = await newDiagram();
    const url = `/api/diagrams/${id}/chat`;
    const key = randomUUID();
    expect((await post('lee', url, { body: '안녕' }, key)).statusCode).toBe(403);
    expect((await post('kim', url, { body: '' }, key)).statusCode).toBe(400);
    expect((await post('kim', url, { body: '안녕' }, key)).statusCode).toBe(201);
    expect((await post('kim', url, { body: '다른 글' }, key)).statusCode).toBe(422);
    // 같은 키라도 남의 응답은 볼 수 없다
    expect((await post('lee', url, { body: '안녕' }, key)).statusCode).toBe(403);
    expect((await post('kim', url, { body: '안녕' }, 'x'.repeat(101))).statusCode).toBe(400);
  });

  it('비밀값을 돌려주는 토큰 발급에는 적용하지 않는다', async () => {
    const key = randomUUID();
    const make = () => post('kim', '/api/me/ai/tokens', { name: '토큰', days: 30 }, key);
    const [a, b] = [await make(), await make()];
    expect(a.statusCode).toBe(201);
    expect(b.json().token).not.toBe(a.json().token);
  });
});

describe('동시 요청', () => {
  it('같은 id로 ERD를 동시에 만들어도 하나만 생기고 모두 성공한다', async () => {
    const id = randomUUID();
    const all = await Promise.all([1, 2, 3, 4].map(() => post('kim', '/api/diagrams', { id })));
    expect(all.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 201]);
    expect(all.every((r) => r.json().diagram.id === id)).toBe(true);
  });

  it('신고를 동시에 보내도 하나만 남는다', async () => {
    const id = await newDiagram();
    await h.db.update(diagrams).set({ generalAccess: 'PUBLIC' }).where(eq(diagrams.id, id));
    const all = await Promise.all(
      [1, 2, 3, 4].map(() => post('lee', `/api/diagrams/${id}/reports`, { reason: 'SPAM' })),
    );
    expect(all.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409]);
    expect(await h.db.select().from(reports).where(eq(reports.diagramId, id))).toHaveLength(1);
  });
});

it('한도를 채운 마지막 ERD도 다시 보내면 같은 ERD를 돌려준다', async () => {
  const id = randomUUID();
  expect((await post('lee', '/api/diagrams', { id })).statusCode).toBe(201);
  const [lee] = await h.db.select().from(users).where(eq(users.publicId, 'lee'));
  await h.db
    .insert(diagrams)
    .values(
      Array.from({ length: MAX_DIAGRAMS_PER_USER - 1 }, () => ({ ownerId: lee!.id, name: 'x' })),
    );
  expect((await post('lee', '/api/diagrams', { id })).statusCode).toBe(200);
  expect((await post('lee', '/api/diagrams', { id: randomUUID() })).statusCode).toBe(403);
});

it('거절 응답을 한 번만 보낸다(onSend 훅이 전송을 늦추면 두 번 보내려다 500으로 기록된다)', async () => {
  const id = await newDiagram();
  const cookie = `erdhub_session=${sessions.lee}`;
  for (const [method, path, headers, status] of [
    ['POST', '/api/diagrams', {}, 401],
    ['GET', '/api/diagrams', {}, 401],
    ['GET', '/api/admin/stats', { cookie }, 404],
    ['GET', `/api/diagrams/${id}`, { cookie }, 403],
    ['GET', `/api/teams/${id}`, { cookie }, 404],
  ] as const) {
    const recorded = new Promise<number>((resolve) =>
      h.app.server.once('request', (_req, res) =>
        res.once('finish', () => setTimeout(() => resolve(res.statusCode), 20)),
      ),
    );
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { origin: WEB_ORIGIN, ...headers },
    });
    expect(res.status, path).toBe(status);
    expect(await recorded, path).toBe(status);
  }
});
