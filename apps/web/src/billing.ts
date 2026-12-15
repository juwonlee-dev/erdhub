import type { Plan, PlanLimits } from './admin';
import { api } from './api';

export interface Payment {
  id: string;
  /** 안내 메일과 결제사 화면에 나오는 번호와 같다 */
  orderId: string;
  plan: Plan;
  kind: 'FIRST' | 'RENEWAL' | 'SEATS';
  status: 'PENDING' | 'PAID' | 'FAILED';
  amount: number;
  refundedAmount: number;
  seats: number;
  receiptUrl: string | null;
  failReason: string;
  at: string;
}

export interface Subscription {
  id: string;
  plan: Plan;
  team: { id: string; name: string } | null;
  status: 'PENDING' | 'ACTIVE' | 'PAST_DUE';
  seats: number;
  /** 다음 결제부터 바뀔 인원 */
  nextSeats: number | null;
  monthly: number;
  periodEnd: string;
  nextAttemptAt: string;
  cancelAtEnd: boolean;
  cardLabel: string;
  /** 첫 결제 뒤 7일 안이라 전액 환불할 수 있는지 */
  withdrawable: boolean;
}

export interface Billing {
  /** 비어 있으면 결제를 아직 열지 않은 것 */
  providers: { id: string; name: string }[];
  prices: { PRO: number; TEAM: number };
  /** 지금 쓰는 요금제(구독·부여·팀 중 가장 높은 것) */
  plan: Plan;
  subscriptions: Subscription[];
  payments: Payment[];
}

/** 카드 등록을 시작하는 방법. 결제 모듈마다 다르다 */
type StartCard =
  | { kind: 'redirect'; url: string }
  | { kind: 'toss'; clientKey: string; customerKey: string; returnUrl: string };

export interface Checkout {
  id: string;
  start: StartCard;
  /** 지금 결제할 금액 */
  amount: number;
  /** 쓰던 Pro의 남은 금액을 뺀 만큼 */
  credit: number;
  monthly: number;
  /** 첫 결제 뒤 화면에서 직접 전액 환불할 수 있는지(요금제마다 한 번) */
  withdrawable: boolean;
}

/** 누구나 볼 수 있는 요금제 안내 */
export interface PlanInfo {
  /** 결제를 열었는지 */
  open: boolean;
  /** false면 한도를 아직 적용하지 않는다 */
  enforce: boolean;
  limits: Record<Plan, PlanLimits>;
  prices: { PRO: number; TEAM: number };
}
export const getPlans = () => api<PlanInfo>('/api/plans');

const upTo = (n: number | null, unit: string, none = '무제한') =>
  n === null ? none : n === 0 ? '-' : `${n.toLocaleString('ko')}${unit}`;
/** 요금제 비교표와 안내 창에 쓰는 한도 이름과 값 */
export const LIMIT_ROWS: [string, keyof PlanLimits, (l: PlanLimits) => string | boolean][] = [
  ['내 ERD', 'diagrams', (l) => upTo(l.diagrams, '개')],
  ['ERD마다 초대할 수 있는 편집자', 'editors', (l) => upTo(l.editors, '명')],
  ['AI로 ERD 만들고 고치기', 'aiWrite', (l) => l.aiWrite],
  ['PDF·Excel·SVG 내보내기', 'exportFiles', (l) => l.exportFiles],
  ['버전 기록', 'versionDays', (l) => upTo(l.versionDays, '일', '전체 기간')],
  ['ERD마다 이름 붙인 버전', 'snapshots', (l) => upTo(l.snapshots, '개')],
  ['만들 수 있는 팀', 'teams', (l) => upTo(l.teams, '개')],
  ['팀 인원', 'teamMembers', (l) => upTo(l.teamMembers, '명', '구독한 인원만큼')],
];

/** 이 한도가 더 넉넉한 가장 낮은 요금제. 없으면 null */
export function nextPlan(info: PlanInfo, from: Plan, key: string): 'PRO' | 'TEAM' | null {
  const size = (p: Plan) => {
    const v = info.limits[p][key as keyof PlanLimits];
    return v === null ? Infinity : Number(v);
  };
  if (from === 'FREE' && size('PRO') > size('FREE')) return 'PRO';
  return from !== 'TEAM' && size('TEAM') > size(from) ? 'TEAM' : null;
}

export const won = (n: number) => `${n.toLocaleString('ko')}원`;
export const PLAN_LABEL: Record<Plan, string> = { FREE: 'Free', PRO: 'Pro', TEAM: 'Team' };
export const paymentLabel = (p: Payment) =>
  p.plan === 'PRO'
    ? 'Pro 1개월'
    : p.kind === 'SEATS'
      ? `Team 인원 추가 (${p.seats}명으로)`
      : `Team 1개월 (${p.seats}명)`;
export const paymentStatus = (p: Payment) =>
  p.status === 'PENDING'
    ? '확인 중'
    : p.status === 'FAILED'
      ? '실패'
      : p.refundedAmount === 0
        ? '결제 완료'
        : p.refundedAmount < p.amount
          ? `${won(p.refundedAmount)} 환불`
          : '전액 환불';

const SUBS = '/api/billing/subscriptions';

export const getBilling = () => api<Billing>('/api/billing');
export const startCheckout = (
  json:
    | { plan: 'PRO'; provider: string }
    | { plan: 'TEAM'; provider: string; teamId: string; seats: number },
) => api<Checkout>('/api/billing/checkouts', { method: 'POST', json });
export const startCardChange = (id: string, provider: string) =>
  api<Checkout>(`${SUBS}/${id}/card`, { method: 'POST', json: { provider } });
export const subscriptionAction = (id: string, action: 'cancel' | 'resume' | 'withdraw') =>
  api<void>(`${SUBS}/${id}/${action}`, { method: 'POST' });
export const previewSeats = (id: string, seats: number) =>
  api<{ amount: number; monthly: number }>(`${SUBS}/${id}/seats?seats=${seats}`);
export const changeSeats = (id: string, seats: number, amount: number) =>
  api<{ result: 'active' | 'pending' }>(`${SUBS}/${id}/seats`, {
    method: 'PUT',
    json: { seats, amount },
  });

export type ConfirmResult = 'active' | 'pending' | 'card' | 'card-late';
const confirming = new Map<string, Promise<ConfirmResult>>();
/** 카드 등록 확정. 화면이 두 번 그려져도 한 번만 보낸다 */
export function confirmCheckout(id: string, params: Record<string, string>) {
  let p = confirming.get(id);
  if (!p) {
    p = api<{ result: ConfirmResult }>(`/api/billing/checkouts/${id}/confirm`, {
      method: 'POST',
      json: { params },
    }).then((r) => r.result);
    confirming.set(id, p);
  }
  return p;
}

/** 카드 등록 화면으로 이동한다. 끝나면 /settings/billing/return/:id 로 돌아온다 */
export async function openCard(start: StartCard): Promise<void> {
  if (start.kind === 'redirect') {
    location.assign(start.url);
    return;
  }
  const { clientKey, customerKey, returnUrl } = start;
  const TossPayments = await loadToss();
  await TossPayments(clientKey)
    .payment({ customerKey })
    .requestBillingAuth({ method: 'CARD', successUrl: returnUrl, failUrl: returnUrl });
}

type Toss = (clientKey: string) => {
  payment(o: { customerKey: string }): {
    requestBillingAuth(o: { method: 'CARD'; successUrl: string; failUrl: string }): Promise<void>;
  };
};

/** 결제창 스크립트는 카드를 등록할 때만 받는다 */
function loadToss(): Promise<Toss> {
  const loaded = () => (window as unknown as { TossPayments?: Toss }).TossPayments;
  const now = loaded();
  if (now) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    const fail = () => {
      script.remove();
      reject(
        new Error('결제창을 불러오지 못했습니다. 인터넷 연결이나 차단 프로그램을 확인하세요.'),
      );
    };
    const script = document.createElement('script');
    script.src = 'https://js.tosspayments.com/v2/standard';
    script.onload = () => {
      const toss = loaded();
      if (toss) resolve(toss);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
}
