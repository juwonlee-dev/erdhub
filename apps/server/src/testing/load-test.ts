/**
 * 부하 테스트: 문서 방 N개(기본 50)에 방마다 두 사람이 실시간으로 접속해 편집하고,
 * 한쪽의 변경이 다른 쪽에 도착하기까지 걸린 시간을 잰다(plan.md M9 검증).
 * 실행: pnpm --filter @erdhub/server load-test [방 수] [방마다 편집 수]
 * 테스트용 DB를 새로 만들고 끝나면 지운다(TEST_DATABASE_URL, 기본 localhost:5433)
 */
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WEB_ORIGIN, createHarness } from './harness.js';

const ROOMS = Number(process.argv[2] ?? 50);
const EDITS = Number(process.argv[3] ?? 40);
const EDIT_MS = 100; // 방마다 초당 10번 편집

const h = await createHarness({ rateLimit: false });
await h.app.listen({ port: 0, host: '127.0.0.1' });
const port = (h.app.server.address() as { port: number }).port;

const sessions: string[] = [];
for (const who of ['load-a', 'load-b']) {
  const { session } = await h.login({
    sub: who,
    email: `${who}@example.com`,
    email_verified: true,
    name: who,
  });
  sessions.push(session!);
}
const [a, b] = sessions as [string, string];
const bId = (
  await h.app.inject({
    method: 'GET',
    url: '/api/me',
    cookies: { erdhub_session: b },
  })
).json().user.publicId as string;

const inject = (session: string, method: 'POST' | 'PUT', url: string, payload: object) =>
  h.app.inject({
    method,
    url,
    payload,
    headers: { origin: WEB_ORIGIN },
    cookies: { erdhub_session: session },
  });

function connect(id: string, session: string) {
  class CookieWebSocket extends WebSocket {
    constructor(url: string, protocols?: string | string[]) {
      super(url, protocols, {
        headers: { origin: WEB_ORIGIN, cookie: `erdhub_session=${session}` },
      });
    }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({
    url: `ws://127.0.0.1:${port}/api/collab`,
    WebSocketPolyfill: CookieWebSocket,
  });
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: id,
    document: doc,
    token: 'cookie',
  });
  provider.attach();
  const synced = new Promise<void>((resolve) => {
    if (provider.isSynced) resolve();
    provider.on('synced', () => resolve());
  });
  return {
    doc,
    synced,
    close() {
      provider.destroy();
      socket.destroy();
    },
  };
}

const pct = (xs: number[], p: number) =>
  xs[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))]!;

console.log(`방 ${ROOMS}개 × 2명, 방마다 편집 ${EDITS}번(초당 ${1000 / EDIT_MS}번)`);
const ids: string[] = [];
for (let i = 0; i < ROOMS; i++) {
  const res = await inject(a, 'POST', '/api/diagrams', { name: `부하 ${i + 1}` });
  const id = res.json().diagram.id as string;
  await inject(a, 'PUT', `/api/diagrams/${id}/shares`, { publicId: bId, role: 'EDITOR' });
  ids.push(id);
}

const t0 = performance.now();
const rooms = ids.map((id) => ({ writer: connect(id, a), reader: connect(id, b) }));
await Promise.all(rooms.flatMap((r) => [r.writer.synced, r.reader.synced]));
const connectMs = performance.now() - t0;
console.log(`접속 ${ROOMS * 2}개 동기화까지 ${connectMs.toFixed(0)}ms`);

const latencies: number[] = [];
const mem0 = process.memoryUsage().rss;
await Promise.all(
  rooms.map(
    (room, r) =>
      new Promise<void>((done) => {
        const sentAt = new Map<number, number>();
        let received = 0;
        room.reader.doc.getMap('load').observe((e) => {
          for (const key of e.keysChanged) {
            const at = sentAt.get(Number(key));
            if (at !== undefined) latencies.push(performance.now() - at);
          }
          received += e.keysChanged.size;
          if (received >= EDITS) done();
        });
        let n = 0;
        // 방마다 시작 시점을 흩어 동시에 몰리지 않게
        setTimeout(() => {
          const timer = setInterval(() => {
            sentAt.set(n, performance.now());
            room.writer.doc.getMap('load').set(String(n), { r, n, text: 'x'.repeat(200) });
            if (++n >= EDITS) clearInterval(timer);
          }, EDIT_MS);
        }, Math.random() * EDIT_MS);
      }),
  ),
);
const sorted = latencies.sort((x, y) => x - y);
console.log(
  `전파 지연(ms, ${sorted.length}건): p50 ${pct(sorted, 50).toFixed(1)} · p95 ${pct(sorted, 95).toFixed(1)} · p99 ${pct(sorted, 99).toFixed(1)} · 최대 ${sorted.at(-1)!.toFixed(1)}`,
);
console.log(
  `처리량 약 ${((ROOMS * 1000) / EDIT_MS).toFixed(0)}건/초, 메모리(RSS) ${(mem0 / 2 ** 20).toFixed(0)}MB → ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)}MB (서버·클라이언트 한 프로세스)`,
);

for (const r of rooms) {
  r.writer.close();
  r.reader.close();
}
// 모두 나가면 서버가 문서를 저장한다. 다 저장한 뒤 DB를 닫는다
await new Promise((r) => setTimeout(r, 3000));
await h.close();
process.exit(0);
