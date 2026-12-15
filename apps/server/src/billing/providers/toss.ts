import { ProviderError, type Paid, type PaymentProvider } from './types.js';

const API = 'https://api.tosspayments.com';
/** 자동결제 승인은 최대 60초 걸린다(토스페이먼츠 안내) */
const TIMEOUT_MS = 65_000;

/** 4xx지만 거절이 아니라 결제 여부를 알 수 없는 오류. 조회로 확인해야 한다 */
const UNSURE = new Set([
  'DUPLICATED_ORDER_ID',
  'IDEMPOTENT_REQUEST_PROCESSING',
  // 키·권한 설정 문제는 이용자 카드 탓이 아니므로 거절로 세지 않는다
  'UNAUTHORIZED_KEY',
  'FORBIDDEN_REQUEST',
]);
const PAID = ['DONE', 'PARTIAL_CANCELED', 'CANCELED'];

interface TossPayment {
  paymentKey: string;
  status: string;
  totalAmount: number;
  balanceAmount: number;
  receipt?: { url: string } | null;
}
type Answer<T> =
  | { ok: true; data: T }
  /** sure: 처리되지 않은 것이 확실한 오류 */
  | { ok: false; sure: boolean; code: string; message: string };

const paid = (p: TossPayment): Paid => ({
  status: 'paid',
  paymentKey: p.paymentKey,
  receiptUrl: p.receipt?.url ?? null,
  amount: p.totalAmount,
  refunded: p.totalAmount - p.balanceAmount,
});

export function tossProvider(options: {
  clientKey: string;
  secretKey: string;
  /** 테스트에서만 바꾼다 */
  apiUrl?: string;
}): PaymentProvider {
  const authorization = `Basic ${Buffer.from(`${options.secretKey}:`).toString('base64')}`;

  async function call<T>(
    method: string,
    path: string,
    body?: object,
    idempotencyKey?: string,
  ): Promise<Answer<T>> {
    try {
      const res = await fetch(`${options.apiUrl ?? API}${path}`, {
        method,
        headers: {
          authorization,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      const data = (text ? JSON.parse(text) : {}) as { code?: string; message?: string };
      if (res.ok) return { ok: true, data: data as T };
      const code = data.code ?? `HTTP_${res.status}`;
      const sure = res.status < 500 && res.status !== 429 && !UNSURE.has(code);
      return { ok: false, sure, code, message: data.message ?? '' };
    } catch (e) {
      return { ok: false, sure: false, code: 'NETWORK', message: String(e) };
    }
  }

  return {
    id: 'toss',
    name: '토스페이먼츠',

    start: ({ customerKey, returnUrl }) => ({
      kind: 'toss',
      clientKey: options.clientKey,
      customerKey,
      returnUrl,
    }),

    async confirmCard({ customerKey, params }) {
      if (!params.authKey || params.customerKey !== customerKey)
        throw new ProviderError('카드 등록을 마치지 않았습니다. 다시 시도해 주세요.');
      const r = await call<{ billingKey: string; card?: { number?: string } }>(
        'POST',
        '/v1/billing/authorizations/issue',
        { authKey: params.authKey, customerKey },
      );
      if (!r.ok)
        throw new ProviderError(
          (r.sure && r.message) || '카드를 등록하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.',
        );
      return { billingKey: r.data.billingKey, cardLabel: r.data.card?.number?.slice(-4) ?? '' };
    },

    async charge({ billingKey, idempotencyKey, ...body }) {
      const path = `/v1/billing/${encodeURIComponent(billingKey)}`;
      const r = await call<TossPayment>('POST', path, body, idempotencyKey);
      if (r.ok)
        return r.data.status === 'DONE'
          ? paid(r.data)
          : { status: 'unknown', message: `상태 ${r.data.status}` };
      return r.sure
        ? { status: 'declined', message: r.message || '결제가 거절되었습니다.' }
        : { status: 'unknown', message: `${r.code} ${r.message}` };
    },

    async lookup(orderId) {
      const r = await call<TossPayment>(
        'GET',
        `/v1/payments/orders/${encodeURIComponent(orderId)}`,
      );
      if (!r.ok)
        return r.code === 'NOT_FOUND_PAYMENT'
          ? { status: 'none' }
          : { status: 'unknown', message: `${r.code} ${r.message}` };
      if (PAID.includes(r.data.status)) return paid(r.data);
      return ['ABORTED', 'EXPIRED'].includes(r.data.status)
        ? { status: 'none' }
        : { status: 'unknown', message: `상태 ${r.data.status}` };
    },

    async refund({ paymentKey, amount, reason, idempotencyKey }) {
      const r = await call<TossPayment>(
        'POST',
        `/v1/payments/${encodeURIComponent(paymentKey)}/cancel`,
        { cancelReason: reason.slice(0, 200), cancelAmount: amount },
        idempotencyKey,
      );
      if (r.ok) return { status: 'done', refunded: r.data.totalAmount - r.data.balanceAmount };
      return { status: r.sure ? 'failed' : 'unknown', message: `${r.code} ${r.message}` };
    },

    async forget(billingKey) {
      const r = await call('DELETE', `/v1/billing/${encodeURIComponent(billingKey)}`);
      if (!r.ok) throw new Error(`빌링키 폐기 실패: ${r.code} ${r.message}`);
    },

    webhookOrderId(body) {
      const b = body as { eventType?: unknown; data?: { orderId?: unknown } } | null;
      const id = b?.eventType === 'PAYMENT_STATUS_CHANGED' ? b.data?.orderId : null;
      return typeof id === 'string' ? id : null;
    },
  };
}
