import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

/** 같은 키의 재시도를 알아보는 시간 */
const KEY_TTL = 10 * 60 * 1000;
const MAX_KEYS = 10_000;
export const MAX_KEY_LENGTH = 100;

/**
 * 멱등 키별 결과. 같은 키로 다시 오면 실행하지 않고 처음 결과를 돌려준다(처리 중이면 끝날 때까지 기다린다).
 * 실패(null)는 남기지 않아 같은 키로 다시 시도할 수 있다. 서버 1대 기준 메모리
 */
export function createIdempotency<T>() {
  const entries = new Map<string, { hash: string; at: number; result: Promise<T | null> }>();
  return {
    /** replay: 처음 결과, mismatch: 다른 요청에 쓴 키, run: 처음 온 키(끝나면 finish를 꼭 부른다) */
    async begin(
      key: string,
      request: string,
    ): Promise<{ replay: T } | { mismatch: true } | { finish: (result: T | null) => void }> {
      const hash = createHash('sha256').update(request).digest('base64');
      for (;;) {
        const now = Date.now();
        // Map은 넣은 순서라 앞쪽이 가장 오래됐다
        for (const [k, e] of entries) {
          if (now - e.at < KEY_TTL && entries.size < MAX_KEYS) break;
          entries.delete(k);
        }
        const found = entries.get(key);
        if (!found) {
          let resolve!: (result: T | null) => void;
          const entry = { hash, at: now, result: new Promise<T | null>((r) => (resolve = r)) };
          entries.set(key, entry);
          return {
            finish(result) {
              if (result === null && entries.get(key) === entry) entries.delete(key);
              resolve(result);
            },
          };
        }
        if (found.hash !== hash) return { mismatch: true };
        const result = await found.result;
        if (result !== null) return { replay: result };
      }
    },
  };
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Idempotency-Key를 받는 생성 라우트. 응답을 메모리에 두므로 토큰처럼 비밀값을 돌려주는 곳에는 켜지 않는다 */
    idempotent?: boolean;
  }
  interface FastifyRequest {
    finishIdempotent: ((result: SavedResponse | null) => void) | null;
  }
}

interface SavedResponse {
  status: number;
  type: string | undefined;
  body: string;
}

/** config.idempotent 라우트에 Idempotency-Key가 오면 한 번만 처리한다. req.user를 채우는 훅 뒤에 등록한다 */
export function registerIdempotency(app: FastifyInstance) {
  const store = createIdempotency<SavedResponse>();
  app.decorateRequest('finishIdempotent', null);

  app.addHook('preHandler', async (req, reply) => {
    const key = req.headers['idempotency-key'];
    if (!req.routeOptions.config.idempotent || !req.user || typeof key !== 'string') return;
    if (!key || key.length > MAX_KEY_LENGTH)
      return reply
        .code(400)
        .send({ error: 'INVALID', message: `Idempotency-Key는 1~${MAX_KEY_LENGTH}자여야 합니다.` });
    const r = await store.begin(
      `${req.user.id}:${key}`,
      `${req.url}\n${JSON.stringify(req.body ?? null)}`,
    );
    if ('mismatch' in r)
      return reply.code(422).send({
        error: 'IDEMPOTENCY_MISMATCH',
        message: '다른 요청에 이미 쓴 Idempotency-Key입니다.',
      });
    if ('finish' in r) {
      req.finishIdempotent = r.finish;
      return;
    }
    const { status, type, body } = r.replay;
    if (type) reply.header('content-type', type);
    return reply.code(status).header('idempotency-replayed', 'true').send(body);
  });

  // 성공한 응답만 남긴다. async로 바꾸면 전송이 늦어져, 응답을 보내고 값 없이 끝나는 핸들러(requireUser 등)가 두 번 보내게 된다
  app.addHook('onSend', (req, reply, payload, done) => {
    const ok = reply.statusCode >= 200 && reply.statusCode < 300;
    req.finishIdempotent?.(
      ok
        ? {
            status: reply.statusCode,
            type: reply.getHeader('content-type') as string | undefined,
            body: typeof payload === 'string' ? payload : '',
          }
        : null,
    );
    done();
  });
}
