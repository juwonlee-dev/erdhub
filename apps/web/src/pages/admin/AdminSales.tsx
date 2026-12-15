import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { adminSales, type AdminSalesData } from '../../admin';
import { paymentLabel, paymentStatus, won } from '../../billing';
import { BarChart } from './BarChart';

/** 세로축: 100,000 → 10만 */
const short = (n: number) => (n >= 10_000 ? `${n / 10_000}만` : n.toLocaleString('ko'));
const count = (n: number) => `${n.toLocaleString('ko')}건`;
/** 2026-12-14 → 12/14 */
const dayLabel = (day: string) => day.slice(5).replace('-', '/');
const when = (iso: string) => new Date(iso).toLocaleString('ko');

/** 매출: 지금 구독, 그래프, 달별 매출, 확인할 결제·환불, 최근 결제 */
export function AdminSales() {
  const [data, setData] = useState<AdminSalesData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    adminSales()
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <p className="alert alert-error">{error}</p>;
  if (!data) return <p className="hint">불러오는 중…</p>;
  const a = data.active;
  const months = data.months.map((m) => ({ ...m, net: m.paid - m.refunded }));
  const cards = [
    { label: '이번 달 순매출', value: won(months.at(-1)!.net) },
    { label: '월 정기 매출', value: won(a.monthly) },
    { label: 'Pro 구독', value: `${a.pro.toLocaleString()}명` },
    { label: 'Team 구독', value: `${a.team.toLocaleString()}팀 · ${a.seats.toLocaleString()}명` },
    { label: '결제 실패로 재시도 중', value: `${a.pastDue.toLocaleString()}건` },
    { label: '해지 예약', value: `${a.cancelling.toLocaleString()}건` },
  ];
  const problems = data.stuck.length + data.refunds.length;
  return (
    <div className="stack">
      <h1>매출</h1>
      <ul className="stat-grid">
        {cards.map((c) => (
          <li key={c.label} className="card stat">
            <span className="stat-label">{c.label}</span>
            <span className="stat-value">{c.value}</span>
          </li>
        ))}
      </ul>
      <p className="hint">
        월 정기 매출은 해지를 예약하지 않은 구독의 한 달 금액입니다. 관리자가 부여한 요금제는 세지
        않습니다.
      </p>

      {problems > 0 && (
        <section className="card" aria-label="확인할 것">
          <div className="card-head">
            <h2>확인할 것 {problems}건</h2>
            <p>결제사 화면에서 실제 상태를 확인하세요.</p>
          </div>
          <div className="card-body">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>날짜</th>
                    <th>이용자</th>
                    <th className="num">금액</th>
                    <th>상태</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stuck.map((p) => (
                    <tr key={p.id}>
                      <td>{when(p.at)}</td>
                      <td>
                        <Payer p={p} />
                      </td>
                      <td className="num">{won(p.amount)}</td>
                      <td>
                        결제 결과를 30분 넘게 확인하지 못함
                        <div className="order-id">주문번호 {p.orderId}</div>
                      </td>
                    </tr>
                  ))}
                  {data.refunds.map((r) => (
                    <tr key={r.id}>
                      <td>{when(r.at)}</td>
                      <td>
                        <Payer p={r} />
                      </td>
                      <td className="num">{won(r.amount)}</td>
                      <td>
                        {r.status === 'PENDING'
                          ? '환불 확인 중(1분마다 다시 시도)'
                          : `환불 거절: ${r.failReason}`}
                        <div className="order-id">주문번호 {r.orderId}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      <div className="chart-row">
        <BarChart
          title="최근 12개월 순매출"
          series={['Pro', 'Team']}
          stacked
          data={months.map((m) => ({ label: m.month, value: [m.pro, m.team] }))}
          format={won}
          axis={short}
        />
        <BarChart
          title="최근 30일 순매출"
          data={data.days.map((d) => ({ label: dayLabel(d.day), value: d.net }))}
          format={won}
          axis={short}
        />
        <BarChart
          title="시작한 구독과 끝난 구독"
          series={['시작', '끝남']}
          data={months.map((m) => ({ label: m.month, value: [m.started, m.ended] }))}
          format={count}
        />
        <BarChart
          title="달별 환불 금액"
          data={months.map((m) => ({ label: m.month, value: m.refunded }))}
          format={won}
          axis={short}
        />
      </div>
      <p className="hint">
        그래프는 한국 시간 기준이며, 환불은 환불한 날이 아니라 결제한 날에서 뺍니다. Pro에서
        Team으로 바꾸면 Pro는 끝난 구독, Team은 시작한 구독으로 셉니다.
      </p>

      {data.recent.length === 0 ? (
        <p className="hint">아직 결제가 없습니다.</p>
      ) : (
        <>
          <section className="card" aria-label="달별 매출">
            <div className="card-head">
              <h2>달별 매출</h2>
              <p>한국 시간 기준입니다. 환불은 환불한 달이 아니라 결제한 달에서 뺍니다.</p>
            </div>
            <div className="card-body">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>달</th>
                      <th className="num">결제</th>
                      <th className="num">결제 금액</th>
                      <th className="num">환불</th>
                      <th className="num">순매출</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...months].reverse().map((m) => (
                      <tr key={m.month}>
                        <td>{m.month}</td>
                        <td className="num">{m.count.toLocaleString()}건</td>
                        <td className="num">{won(m.paid)}</td>
                        <td className="num">{won(m.refunded)}</td>
                        <td className="num">{won(m.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
          <section className="card" aria-label="최근 결제">
            <div className="card-head">
              <h2>최근 결제 {data.recent.length}건</h2>
              <p>환불하려면 이용자 이름을 누르세요.</p>
            </div>
            <div className="card-body">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>날짜</th>
                      <th>이용자</th>
                      <th>내용</th>
                      <th className="num">금액</th>
                      <th>상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map((p) => (
                      <tr key={p.id}>
                        <td>{when(p.at)}</td>
                        <td>
                          <Payer p={p} />
                        </td>
                        <td>
                          {paymentLabel(p)}
                          <div className="order-id">주문번호 {p.orderId}</div>
                        </td>
                        <td className="num">{won(p.amount)}</td>
                        <td>
                          {paymentStatus(p)}
                          {p.status === 'FAILED' && (
                            <span className="muted"> · {p.failReason}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Payer({ p }: { p: { payerId: string | null; payer: string | null } }) {
  return p.payerId ? (
    <Link to={`/admin/users/${p.payerId}`}>{p.payer}</Link>
  ) : (
    <span className="muted">탈퇴한 이용자</span>
  );
}
