/**
 * 결제 모듈 규격. 결제사마다 파일 하나가 이 규격을 지키고, 구독 규칙(기간·재시도·환불 계산)은 모른다.
 * 새 결제사는 모듈을 만들어 index.ts에 더한 뒤 providers.test.ts의 공통 테스트를 통과시킨다
 */
export interface PaymentProvider {
  /** DB에 저장하는 이름. 바꾸면 기존 구독이 결제사를 찾지 못한다 */
  id: string;
  /** 화면에 보이는 이름 */
  name: string;

  /** 카드 등록을 시작할 때 브라우저에 줄 값. 끝나면 returnUrl로 돌아온다 */
  start(input: { customerKey: string; returnUrl: string }): StartCard;

  /** 돌아온 주소의 값으로 카드 등록을 확정한다. 실패하면 ProviderError */
  confirmCard(input: {
    customerKey: string;
    params: Record<string, string>;
  }): Promise<{ billingKey: string; cardLabel: string }>;

  /**
   * 청구. 같은 orderId는 결제사에서 두 번 승인되지 않아야 한다.
   * idempotencyKey는 시도마다 다르고, 같은 값이면 처음 결과가 돌아와야 한다.
   * 결제됐는지 확실하지 않으면(시간 초과·서버 오류) 반드시 unknown을 돌려준다
   */
  charge(input: {
    billingKey: string;
    customerKey: string;
    orderId: string;
    orderName: string;
    amount: number;
    idempotencyKey: string;
  }): Promise<ChargeResult>;

  /** 주문번호로 실제 결제 상태 확인 */
  lookup(orderId: string): Promise<LookupResult>;

  /** 전액 또는 일부 환불. 같은 idempotencyKey는 한 번만 환불한다 */
  refund(input: {
    paymentKey: string;
    amount: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<RefundResult>;

  /** 카드 정보(빌링키) 폐기 */
  forget(billingKey: string): Promise<void>;

  /** 웹훅 본문에서 주문번호만 꺼낸다(내용은 믿지 않고 lookup으로 확인). 관계없는 알림이면 null */
  webhookOrderId(body: unknown): string | null;
}

/** redirect: 이 주소로 이동, toss: 토스페이먼츠 결제창 열기 */
export type StartCard =
  | { kind: 'redirect'; url: string }
  | { kind: 'toss'; clientKey: string; customerKey: string; returnUrl: string };

export interface Paid {
  status: 'paid';
  paymentKey: string;
  receiptUrl: string | null;
  amount: number;
  /** 지금까지 환불한 금액의 합 */
  refunded: number;
}
export type ChargeResult =
  Paid | { status: 'declined'; message: string } | { status: 'unknown'; message: string };
/** none: 결제되지 않은 주문 */
export type LookupResult = Paid | { status: 'none' } | { status: 'unknown'; message: string };
export type RefundResult =
  | { status: 'done'; refunded: number }
  | { status: 'failed'; message: string }
  | { status: 'unknown'; message: string };

/** 사용자에게 보여 줄 수 있는 결제사 오류 */
export class ProviderError extends Error {}
