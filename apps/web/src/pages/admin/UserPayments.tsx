import { refundPayment } from '../../admin';
import { paymentLabel, paymentStatus, won, type Payment } from '../../billing';

/** 사용자의 결제 내역과 환불 */
export function UserPayments({
  payments,
  busy,
  run,
}: {
  payments: Payment[];
  busy: boolean;
  run(fn: () => Promise<unknown>): Promise<void>;
}) {
  const refund = (p: Payment) => {
    const left = p.amount - p.refundedAmount;
    const amount = prompt(
      `환불할 금액(원). ${won(left)}까지 환불할 수 있습니다.\n구독은 그대로 이어집니다.`,
      String(left),
    );
    if (amount === null) return;
    const n = Number(amount.replaceAll(',', ''));
    const reason = prompt('환불 사유(결제사에 함께 전달됩니다)');
    if (!reason?.trim()) return;
    void run(async () => {
      const { result } = await refundPayment(p.id, n, reason);
      if (result === 'FAILED') throw new Error('결제사가 환불을 거절했습니다.');
      if (result === 'PENDING')
        throw new Error('환불 결과를 확인하고 있습니다. 1분마다 자동으로 다시 시도합니다.');
    });
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>결제 {payments.length}건</h2>
      </div>
      <div className="card-body">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>날짜</th>
                <th>내용</th>
                <th className="num">금액</th>
                <th>상태</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{new Date(p.at).toLocaleString('ko')}</td>
                  <td>
                    {paymentLabel(p)}
                    <div className="order-id">주문번호 {p.orderId}</div>
                  </td>
                  <td className="num">{won(p.amount)}</td>
                  <td>
                    {paymentStatus(p)}
                    {p.status === 'FAILED' && <span className="muted"> · {p.failReason}</span>}
                  </td>
                  <td>
                    {p.status === 'PAID' && p.refundedAmount < p.amount && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => refund(p)}
                      >
                        환불
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
