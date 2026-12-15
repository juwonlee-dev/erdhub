import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeProvider } from '../../testing/fake-provider.js';
import { tossProvider } from './toss.js';
import { ProviderError, type PaymentProvider } from './types.js';

/** 다음 청구를 어떻게 할지 */
type Next = 'ok' | 'declined' | 'lost-paid' | 'lost-unpaid';
interface Case {
  provider: PaymentProvider;
  /** 카드 등록을 마치고 돌아온 주소의 값 */
  params: (customerKey: string) => Record<string, string>;
  next: (mode: Next) => void;
  close?: () => void;
}

/** 공개 API 문서대로 답하는 가짜 토스페이먼츠 서버(실제 서버와는 통신하지 않는다) */
async function tossServer() {
  type P = { paymentKey: string; orderId: string; totalAmount: number; balanceAmount: number };
  const orders = new Map<string, P>();
  const keys = new Map<string, { customerKey: string }>();
  const replies = new Map<string, { status: number; body: object }>();
  const requests: { auth: string | undefined; path: string }[] = [];
  let mode: Next = 'ok';
  const view = (p: P) => ({
    ...p,
    status:
      p.balanceAmount === p.totalAmount
        ? 'DONE'
        : p.balanceAmount
          ? 'PARTIAL_CANCELED'
          : 'CANCELED',
    receipt: { url: `https://receipt.example/${p.paymentKey}` },
  });
  const error = (status: number, code: string, message: string) => ({
    status,
    body: { code, message },
  });

  function answer(method: string, path: string, body: Record<string, string & number>) {
    if (path === '/v1/billing/authorizations/issue') {
      if (body.authKey !== 'good') return error(400, 'INVALID_AUTH_KEY', '잘못된 인증입니다.');
      const billingKey = randomUUID();
      keys.set(billingKey, { customerKey: body.customerKey! });
      return { status: 200, body: { billingKey, card: { number: '43301234****123*' } } };
    }
    const billing = /^\/v1\/billing\/([^/]+)$/.exec(path);
    if (billing) {
      const key = keys.get(billing[1]!);
      if (!key) return error(404, 'NOT_FOUND_BILLING', '없는 빌링키입니다.');
      if (method === 'DELETE') {
        keys.delete(billing[1]!);
        return { status: 200, body: {} };
      }
      if (key.customerKey !== body.customerKey)
        return error(400, 'INVALID_REQUEST', '고객 키가 다릅니다.');
      if (orders.has(body.orderId!))
        return error(400, 'DUPLICATED_ORDER_ID', '이미 승인 및 취소가 진행된 주문번호입니다.');
      if (mode === 'declined')
        return error(403, 'REJECT_CARD_PAYMENT', '한도초과 혹은 잔액부족입니다.');
      if (mode === 'lost-unpaid') return error(500, 'FAILED_INTERNAL_SYSTEM_PROCESSING', '오류');
      const p: P = {
        paymentKey: randomUUID(),
        orderId: body.orderId!,
        totalAmount: body.amount!,
        balanceAmount: body.amount!,
      };
      orders.set(p.orderId, p);
      return mode === 'lost-paid'
        ? error(500, 'FAILED_INTERNAL_SYSTEM_PROCESSING', '오류')
        : { status: 200, body: view(p) };
    }
    const order = /^\/v1\/payments\/orders\/(.+)$/.exec(path);
    if (order) {
      const p = orders.get(order[1]!);
      return p ? { status: 200, body: view(p) } : error(404, 'NOT_FOUND_PAYMENT', '없습니다.');
    }
    const cancel = /^\/v1\/payments\/([^/]+)\/cancel$/.exec(path);
    const p = [...orders.values()].find((o) => o.paymentKey === cancel?.[1]);
    if (!p) return error(404, 'NOT_FOUND_PAYMENT', '없습니다.');
    if (body.cancelAmount! > p.balanceAmount)
      return error(403, 'NOT_CANCELABLE_AMOUNT', '취소할 수 없는 금액입니다.');
    p.balanceAmount -= body.cancelAmount!;
    return { status: 200, body: view(p) };
  }

  const server: Server = createServer((req, res) => {
    let text = '';
    req.on('data', (c: Buffer) => (text += c.toString()));
    req.on('end', () => {
      const path = req.url!;
      requests.push({ auth: req.headers.authorization, path });
      const idem = req.headers['idempotency-key'] as string | undefined;
      const id = idem && `${path} ${idem}`;
      const r =
        (id && replies.get(id)) ||
        answer(req.method!, path, (text ? JSON.parse(text) : {}) as never);
      if (id) replies.set(id, r);
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    next: (m: Next) => (mode = m),
    close: () => server.close(),
  };
}

const cases: Record<string, () => Promise<Case>> = {
  async toss() {
    const s = await tossServer();
    return {
      provider: tossProvider({ clientKey: 'test_ck_x', secretKey: 'test_sk_x', apiUrl: s.url }),
      params: (customerKey) => ({ authKey: 'good', customerKey }),
      next: s.next,
      close: s.close,
    };
  },
  async fake() {
    const { provider, state } = fakeProvider();
    return { provider, params: () => ({ card: '1234' }), next: (m) => (state.mode = m) };
  },
};

// 새 결제 모듈은 cases에 더하면 같은 규격으로 검사한다
describe.each(Object.keys(cases))('결제 모듈 규격: %s', (name) => {
  let c: Case;
  beforeAll(async () => void (c = await cases[name]!()));
  afterAll(() => c.close?.());

  const customerKey = randomUUID();
  let billingKey = '';
  const charge = (orderId: string, amount = 6_900, idempotencyKey = `${orderId}-1`) =>
    c.provider.charge({
      billingKey,
      customerKey,
      orderId,
      orderName: '테스트',
      amount,
      idempotencyKey,
    });

  it('카드 등록: 값이 없으면 안내할 수 있는 오류, 맞으면 빌링키', async () => {
    await expect(c.provider.confirmCard({ customerKey, params: {} })).rejects.toThrow(
      ProviderError,
    );
    const card = await c.provider.confirmCard({ customerKey, params: c.params(customerKey) });
    expect(card.billingKey).not.toBe('');
    expect(card.cardLabel.length).toBeLessThanOrEqual(4);
    billingKey = card.billingKey;
  });

  it('청구와 조회: 금액이 그대로 돌아온다', async () => {
    c.next('ok');
    const r = await charge('order-ok-1');
    expect(r).toMatchObject({ status: 'paid', amount: 6_900, refunded: 0 });
    expect(await c.provider.lookup('order-ok-1')).toEqual(r);
    expect(await c.provider.lookup('order-none')).toEqual({ status: 'none' });
  });

  it('이미 결제한 주문을 다른 시도로 다시 청구하면 거절이 아니라 unknown', async () => {
    expect((await charge('order-ok-1', 6_900, 'other-key')).status).toBe('unknown');
  });

  it('거절은 이유와 함께, 같은 주문을 나중에 다시 청구할 수 있다', async () => {
    c.next('declined');
    const r = await charge('order-retry');
    expect(r.status).toBe('declined');
    expect((r as { message: string }).message).not.toBe('');
    expect(await c.provider.lookup('order-retry')).toEqual({ status: 'none' });
    c.next('ok');
    expect((await charge('order-retry', 6_900, 'order-retry-2')).status).toBe('paid');
  });

  it('응답을 잃으면 unknown이고 조회로 실제 결과를 안다', async () => {
    c.next('lost-paid');
    expect((await charge('order-lost-1')).status).toBe('unknown');
    expect((await c.provider.lookup('order-lost-1')).status).toBe('paid');
    c.next('lost-unpaid');
    expect((await charge('order-lost-2')).status).toBe('unknown');
    expect((await c.provider.lookup('order-lost-2')).status).toBe('none');
    c.next('ok');
  });

  it('일부 환불·전액 환불, 같은 멱등 키는 한 번만', async () => {
    const paid = await charge('order-refund', 10_000);
    if (paid.status !== 'paid') throw new Error('결제되지 않음');
    const refund = (amount: number, idempotencyKey: string) =>
      c.provider.refund({ paymentKey: paid.paymentKey, amount, reason: '테스트', idempotencyKey });
    expect(await refund(3_000, 'r1')).toEqual({ status: 'done', refunded: 3_000 });
    expect(await refund(3_000, 'r1')).toEqual({ status: 'done', refunded: 3_000 });
    expect((await refund(8_000, 'r2')).status).toBe('failed');
    expect(await refund(7_000, 'r3')).toEqual({ status: 'done', refunded: 10_000 });
    expect(await c.provider.lookup('order-refund')).toMatchObject({
      status: 'paid',
      refunded: 10_000,
    });
  });

  it('폐기한 카드로는 청구할 수 없다', async () => {
    await c.provider.forget(billingKey);
    expect((await charge('order-after')).status).toBe('declined');
  });

  it('관계없는 웹훅은 무시', () => {
    expect(c.provider.webhookOrderId(null)).toBeNull();
    expect(c.provider.webhookOrderId({ eventType: 'X' })).toBeNull();
  });
});

describe('토스페이먼츠', () => {
  it('시크릿 키로 인증하고, 연결이 안 되면 unknown', async () => {
    const s = await tossServer();
    const options = { clientKey: 'test_ck_x', secretKey: 'test_sk_x', apiUrl: s.url };
    const toss = tossProvider(options);
    await toss.lookup('abc');
    expect(s.requests[0]).toEqual({
      auth: `Basic ${Buffer.from('test_sk_x:').toString('base64')}`,
      path: '/v1/payments/orders/abc',
    });
    expect(JSON.stringify(toss.start({ customerKey: 'c', returnUrl: 'r' }))).not.toContain('_sk_');
    const off = tossProvider({ ...options, apiUrl: 'http://127.0.0.1:1' });
    expect((await off.lookup('abc')).status).toBe('unknown');
    s.close();
  });

  it('결제 상태 웹훅에서 주문번호만 꺼낸다', () => {
    const toss = tossProvider({ clientKey: 'test_ck_x', secretKey: 'test_sk_x' });
    expect(
      toss.webhookOrderId({ eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId: 'o-1' } }),
    ).toBe('o-1');
  });
});
