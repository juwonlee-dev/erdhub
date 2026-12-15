import { ProviderError, type Paid, type PaymentProvider } from '../billing/providers/types.js';

/** 다음 청구가 어떻게 될지. lost-*: 응답을 잃는다(결제는 됐거나 안 됐거나) */
export type FakeMode = 'ok' | 'declined' | 'lost-paid' | 'lost-unpaid';

/** 테스트용 결제사. 실제 결제사처럼 주문번호·멱등 키로 중복을 막고, 실패와 응답 유실을 흉내 낸다 */
export function fakeProvider() {
  const orders = new Map<string, Paid>();
  const byKey = new Map<string, { refunded: number }>();
  const cards = new Set<string>();
  const state = {
    mode: 'ok' as FakeMode,
    /** 실제로 빠져나간 금액(주문별 한 번) */
    charged: [] as { orderId: string; amount: number }[],
    /** charge를 부른 횟수 */
    calls: 0,
    refundLost: false,
    /** 폐기하지 않은 카드 */
    cards,
    orders,
  };

  const provider: PaymentProvider = {
    id: 'fake',
    name: '테스트 결제',
    start: ({ returnUrl }) => ({ kind: 'redirect', url: `${returnUrl}?card=4242` }),
    async confirmCard({ customerKey, params }) {
      if (!params.card) throw new ProviderError('카드 등록을 마치지 않았습니다.');
      const billingKey = `card-${customerKey}`;
      cards.add(billingKey);
      return { billingKey, cardLabel: params.card };
    },
    async charge({ billingKey, orderId, amount }) {
      state.calls++;
      if (!cards.has(billingKey)) return { status: 'declined', message: '없는 카드입니다.' };
      if (orders.has(orderId)) return { status: 'unknown', message: '중복된 주문번호' };
      if (state.mode === 'declined') return { status: 'declined', message: '잔액이 부족합니다.' };
      if (state.mode === 'lost-unpaid') return { status: 'unknown', message: '시간 초과' };
      const paid: Paid = {
        status: 'paid',
        paymentKey: `pay-${orderId}`,
        receiptUrl: `https://receipt.test/${orderId}`,
        amount,
        refunded: 0,
      };
      orders.set(orderId, paid);
      state.charged.push({ orderId, amount });
      return state.mode === 'lost-paid' ? { status: 'unknown', message: '시간 초과' } : { ...paid };
    },
    async lookup(orderId) {
      const p = orders.get(orderId);
      return p ? { ...p } : { status: 'none' };
    },
    async refund({ paymentKey, amount, idempotencyKey }) {
      const p = [...orders.values()].find((o) => o.paymentKey === paymentKey);
      if (!p) return { status: 'failed', message: '없는 결제입니다.' };
      let done = byKey.get(idempotencyKey);
      if (!done) {
        if (p.refunded + amount > p.amount) return { status: 'failed', message: '금액 초과' };
        p.refunded += amount;
        done = { refunded: p.refunded };
        byKey.set(idempotencyKey, done);
      }
      return state.refundLost
        ? { status: 'unknown', message: '시간 초과' }
        : { status: 'done', refunded: done.refunded };
    },
    async forget(billingKey) {
      cards.delete(billingKey);
    },
    webhookOrderId: (body) => (body as { orderId?: string } | null)?.orderId ?? null,
  };
  return { provider, state };
}
