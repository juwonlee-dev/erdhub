import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, uuid } from './api';
import { createDiagram, flushPendingDiagrams, listDiagrams, pendingDiagrams } from './diagrams';

const calls: { path: string; key: string | null; type: string | null; body: unknown }[] = [];
let respond: () => Response;

beforeEach(() => {
  calls.length = 0;
  const ls = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => ls.get(k) ?? null,
    setItem: (k: string, v: string) => void ls.set(k, v),
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({
      path,
      key: headers.get('idempotency-key'),
      type: headers.get('content-type'),
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    return respond();
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lost = () => {
  throw new TypeError('Failed to fetch');
};
const send = (body: string) =>
  api('/api/chat', { method: 'POST', json: { body } }).catch(() => undefined);

describe('멱등 키', () => {
  it('결과를 모르는 실패 뒤 같은 요청에만 같은 키를 쓴다', async () => {
    respond = lost;
    await send('안녕');
    respond = () => new Response('{}', { status: 502 });
    await send('안녕');
    respond = () => Response.json({});
    await send('다른 글');
    await send('안녕');
    await send('안녕');
    const [a, b, other, retried, later] = calls.map((c) => c.key);
    expect(b).toBe(a);
    expect(retried).toBe(a);
    expect(other).not.toBe(a);
    expect(later).not.toBe(a);
  });

  it('1분이 지나면 새 요청으로 본다', async () => {
    vi.useFakeTimers();
    respond = lost;
    await send('ㅇㅇ');
    vi.advanceTimersByTime(61_000);
    await send('ㅇㅇ');
    expect(calls[1]!.key).not.toBe(calls[0]!.key);
  });

  it('POST가 아니면 붙이지 않고, 본문이 있을 때만 JSON 형식을 붙인다', async () => {
    respond = () => Response.json({});
    await api('/api/me');
    await api('/api/me', { method: 'PATCH', json: {} });
    await api('/api/x', { method: 'POST' });
    expect(calls.map((c) => [c.key !== null, c.type])).toEqual([
      [false, null],
      [false, 'application/json'],
      [true, null],
    ]);
  });

  it('uuid는 v4 형식', () => {
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

it('ERD를 만들다 응답을 잃어도 같은 id로 다시 보내고 목록에 한 번만 보인다', async () => {
  respond = lost;
  const d = await createDiagram(
    { id: 'u1', publicId: 'kim', name: 'kim', avatarUrl: null },
    '주문',
  );
  expect(d.pending).toBe(true);
  respond = () => Response.json({ diagrams: [{ id: d.id }] });
  expect((await listDiagrams()).diagrams).toHaveLength(1);
  respond = () => Response.json({ diagram: { id: d.id } });
  await flushPendingDiagrams();
  expect(calls.filter((c) => c.path === '/api/diagrams' && c.body).map((c) => c.body)).toEqual([
    { id: d.id, name: '주문' },
    { id: d.id, name: '주문', offline: true },
  ]);
  expect(pendingDiagrams()).toEqual([]);
});
