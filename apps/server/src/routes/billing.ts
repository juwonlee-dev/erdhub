import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { BillingError, MAX_SEATS, PRICES } from '../billing/subscriptions.js';
import { publicOrigin } from '../origin.js';
import { invalid } from './diagrams.js';
import { requireUser } from './util.js';

/** 결제사가 부르는 주소. 다른 출처에서 오므로 Origin 검사를 하지 않는다 */
export const WEBHOOK_PREFIX = '/api/billing/webhook/';

const seats = z.number().int().min(1).max(MAX_SEATS, `인원은 ${MAX_SEATS}명까지 정할 수 있습니다`);
const provider = z.string().max(20);
const checkoutBody = z.discriminatedUnion('plan', [
  z.object({ plan: z.literal('PRO'), provider }).strict(),
  z.object({ plan: z.literal('TEAM'), provider, teamId: z.uuid(), seats }).strict(),
]);
const confirmBody = z
  .object({ params: z.record(z.string().max(50), z.string().max(500)) })
  .strict();
const cardBody = z.object({ provider }).strict();
const seatsBody = z.object({ seats, amount: z.number().int().min(0) }).strict();
const id = z.uuid();

export async function billingRoutes(app: FastifyInstance) {
  const { billing } = app;

  /** 이용자에게 보여 줄 오류는 그대로, 나머지는 공통 오류 처리로 */
  async function answer<T>(reply: FastifyReply, fn: () => Promise<T>) {
    try {
      return (await fn()) ?? reply.code(204).send();
    } catch (e) {
      if (!(e instanceof BillingError)) throw e;
      return reply.code(e.status).send({ error: e.code, message: e.message });
    }
  }
  const validId = (reply: FastifyReply, value: string) => {
    if (id.safeParse(value).success) return true;
    void reply.code(404).send({ error: 'NOT_FOUND', message: '구독을 찾을 수 없습니다.' });
    return false;
  };
  const originOf = (req: { protocol: string; headers: { host?: string | undefined } }) =>
    publicOrigin(app.opts, req.protocol, req.headers.host);

  /** 요금제 안내(로그인하지 않아도 볼 수 있다) */
  app.get('/api/plans', async () => ({
    open: billing.enabled,
    ...app.settings.plans,
    prices: PRICES,
  }));

  /** 내 구독·결제 내역. providers가 비어 있으면 결제를 아직 열지 않은 것 */
  app.get('/api/billing', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    return billing.overview(me.id);
  });

  app.post('/api/billing/checkouts', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = checkoutBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    return answer(reply, () => billing.checkout(me.id, originOf(req), parsed.data));
  });

  app.post<{ Params: { id: string } }>('/api/billing/checkouts/:id/confirm', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me || !validId(reply, req.params.id)) return;
    const parsed = confirmBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    return answer(reply, async () => ({
      result: await billing.confirm(me.id, req.params.id, parsed.data.params),
    }));
  });

  const SUB = '/api/billing/subscriptions/:id';

  /** 카드 바꾸기 시작(확정은 checkouts/:id/confirm) */
  app.post<{ Params: { id: string } }>(`${SUB}/card`, async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me || !validId(reply, req.params.id)) return;
    const parsed = cardBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    return answer(reply, () =>
      billing.checkout(me.id, originOf(req), {
        provider: parsed.data.provider,
        subscriptionId: req.params.id,
      }),
    );
  });

  for (const action of ['cancel', 'resume', 'withdraw'] as const)
    app.post<{ Params: { id: string } }>(`${SUB}/${action}`, async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me || !validId(reply, req.params.id)) return;
      return answer(reply, () => billing[action](me.id, req.params.id));
    });

  app.get<{ Params: { id: string }; Querystring: { seats?: string } }>(
    `${SUB}/seats`,
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me || !validId(reply, req.params.id)) return;
      const parsed = seats.safeParse(Number(req.query.seats));
      if (!parsed.success) return invalid(reply, parsed.error);
      return answer(reply, () => billing.seatsPreview(me.id, req.params.id, parsed.data));
    },
  );

  app.put<{ Params: { id: string } }>(`${SUB}/seats`, async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me || !validId(reply, req.params.id)) return;
    const parsed = seatsBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const { seats: n, amount } = parsed.data;
    return answer(reply, async () => ({
      result: await billing.setSeats(me.id, req.params.id, n, amount),
    }));
  });

  app.post<{ Params: { provider: string } }>(`${WEBHOOK_PREFIX}:provider`, async (req, reply) => {
    await billing.webhook(req.params.provider, req.body);
    return reply.code(200).send({ ok: true });
  });
}
