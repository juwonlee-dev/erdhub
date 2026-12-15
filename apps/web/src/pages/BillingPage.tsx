import { ArrowLeft, CreditCard, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  PLAN_LABEL,
  changeSeats,
  getBilling,
  openCard,
  paymentLabel,
  paymentStatus,
  previewSeats,
  startCardChange,
  startCheckout,
  subscriptionAction,
  won,
  type Billing,
  type Checkout,
  type Subscription,
} from '../billing';
import { Page } from '../components/Layout';
import { listTeams, type TeamSummary } from '../teams';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('ko', { year: 'numeric', month: 'long', day: 'numeric' });
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Run = (fn: () => Promise<string | void>) => Promise<void>;

/** 구독·결제: 요금제 고르기, 인원·카드 변경, 해지, 환불, 결제 내역 */
export function BillingPage() {
  const [data, setData] = useState<Billing | null>(null);
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([getBilling(), listTeams()])
        .then(([billing, list]) => {
          setData(billing);
          setTeams(list.teams.filter((t) => t.role === 'OWNER'));
          setProvider((p) => p || (billing.providers[0]?.id ?? ''));
        })
        .catch((e: unknown) => setError(messageOf(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run: Run = async (fn) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const done = await fn();
      await load();
      setNotice(done ?? '');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const subscribed = new Set(data?.subscriptions.map((s) => s.team?.id));
  return (
    <Page narrow>
      <Link to="/settings" className="back-link">
        <ArrowLeft size={14} /> 설정
      </Link>
      <div className="page-head">
        <div>
          <h1>구독·결제</h1>
          {data && <p>지금 쓰는 요금제: {PLAN_LABEL[data.plan]}</p>}
        </div>
      </div>
      <div className="stack">
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="alert alert-success" role="status">
            {notice}
          </p>
        )}
        {!data && !error && <p className="hint">불러오는 중…</p>}
        {data && !data.providers.length && (
          <p className="alert alert-warning">아직 결제를 열지 않았습니다.</p>
        )}
        {data?.subscriptions.map((s) => (
          <SubscriptionCard key={s.id} sub={s} provider={provider} busy={busy} run={run} />
        ))}
        {data && data.providers.length > 0 && (
          <>
            {data.providers.length > 1 && (
              <label className="field">
                <span className="label">결제 수단</span>
                <select
                  className="input"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                >
                  {data.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {data.plan === 'FREE' && (
              <NewPro price={data.prices.PRO} provider={provider} busy={busy} run={run} />
            )}
            <NewTeam
              price={data.prices.TEAM}
              teams={teams.filter((t) => !subscribed.has(t.id))}
              provider={provider}
              busy={busy}
              run={run}
            />
          </>
        )}
        {data && data.payments.length > 0 && <History payments={data.payments} />}
      </div>
    </Page>
  );
}

function SubscriptionCard({
  sub: s,
  provider,
  busy,
  run,
}: {
  sub: Subscription;
  provider: string;
  busy: boolean;
  run: Run;
}) {
  const name = s.team ? `Team · ${s.team.name}` : PLAN_LABEL[s.plan];
  return (
    <section className="card" aria-label={name}>
      <div className="card-head">
        <h2>
          {name} {s.status === 'PENDING' && <span className="badge plain">결제 확인 중</span>}
          {s.status === 'PAST_DUE' && <span className="badge danger">결제 실패</span>}
          {s.cancelAtEnd && <span className="badge plain">해지 예약</span>}
        </h2>
      </div>
      <div className="card-body">
        {s.status === 'PENDING' ? (
          <p>결제 결과를 확인하고 있습니다. 몇 분 안에 알림으로 알려 드립니다.</p>
        ) : s.status === 'PAST_DUE' ? (
          <p className="alert alert-warning">
            정기 결제가 실패했습니다. {day(s.nextAttemptAt)}에 다시 시도하며, 계속 실패하면 구독이
            끝납니다. 카드를 바꾸면 바로 다시 결제합니다.
          </p>
        ) : s.cancelAtEnd ? (
          <p>{day(s.periodEnd)}까지 쓸 수 있고, 그 뒤에는 결제되지 않습니다.</p>
        ) : (
          <p>
            다음 결제: {day(s.periodEnd)} · <strong>{won(s.monthly)}</strong>
            {s.cardLabel && <span className="muted"> · 카드 끝자리 {s.cardLabel}</span>}
          </p>
        )}
        {s.team && s.status === 'ACTIVE' && !s.cancelAtEnd && (
          <Seats key={`${s.seats}-${s.nextSeats}`} sub={s} busy={busy} run={run} />
        )}
        {s.status !== 'PENDING' && (
          <div className="action-row start">
            <button
              type="button"
              className="btn"
              disabled={busy || !provider}
              onClick={() =>
                void run(async () => openCard((await startCardChange(s.id, provider)).start))
              }
            >
              <CreditCard size={15} /> 카드 바꾸기
            </button>
            {s.cancelAtEnd ? (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await subscriptionAction(s.id, 'resume');
                    return '해지 예약을 취소했습니다.';
                  })
                }
              >
                계속 구독하기
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger-outline"
                disabled={busy}
                onClick={() =>
                  confirm(
                    s.status === 'PAST_DUE'
                      ? `${name} 구독을 해지할까요? 결제가 밀려 있어 바로 끝납니다.`
                      : `${name} 구독을 해지할까요? ${day(s.periodEnd)}까지는 그대로 쓸 수 있습니다.`,
                  ) &&
                  void run(async () => {
                    await subscriptionAction(s.id, 'cancel');
                    return '해지했습니다.';
                  })
                }
              >
                해지
              </button>
            )}
            {s.withdrawable && (
              <button
                type="button"
                className="btn btn-danger-outline"
                disabled={busy}
                onClick={() =>
                  confirm(`${name} 구독을 지금 끝내고 낸 금액을 모두 환불할까요?`) &&
                  void run(async () => {
                    await subscriptionAction(s.id, 'withdraw');
                    return '구독을 끝내고 환불을 요청했습니다.';
                  })
                }
              >
                전액 환불
              </button>
            )}
          </div>
        )}
        {s.withdrawable && <p className="hint">첫 결제 뒤 7일 안에는 전액 환불받을 수 있습니다.</p>}
      </div>
    </section>
  );
}

/** 팀 인원 변경: 금액을 먼저 보여 주고 확인받는다 */
function Seats({ sub, busy, run }: { sub: Subscription; busy: boolean; run: Run }) {
  const current = sub.nextSeats ?? sub.seats;
  const [seats, setSeats] = useState(current);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { amount, monthly } = await previewSeats(sub.id, seats);
      const now = amount
        ? `남은 기간만큼 ${won(amount)}을 지금 결제합니다.`
        : '지금 결제할 금액은 없습니다.';
      const from = day(sub.periodEnd);
      if (!confirm(`${seats}명으로 바꿀까요?\n${now}\n${from}부터 매달 ${won(monthly)}입니다.`))
        return;
      const { result } = await changeSeats(sub.id, seats, amount);
      return result === 'active'
        ? '인원을 바꿨습니다.'
        : '결제 결과를 확인하고 있습니다. 확인되면 인원이 바뀝니다.';
    });
  };
  return (
    <form className="action-row start" onSubmit={submit}>
      <label className="action-row start">
        <span>인원</span>
        <SeatInput value={seats} onChange={setSeats} label="구독 인원" />
      </label>
      <button type="submit" className="btn" disabled={busy || seats === current}>
        인원 바꾸기
      </button>
      {sub.nextSeats !== null && (
        <span className="hint">
          지금 {sub.seats}명, {day(sub.periodEnd)}부터 {sub.nextSeats}명
        </span>
      )}
    </form>
  );
}

function SeatInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange(n: number): void;
  label: string;
}) {
  return (
    <input
      type="number"
      className="input seat-input"
      aria-label={label}
      min={1}
      max={500}
      required
      value={value || ''}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

/** 결제 전 확인: 지금 낼 금액, 매달 낼 금액, 자동 결제·해지·환불 안내 */
function Confirm({
  checkout: c,
  busy,
  run,
  onBack,
}: {
  checkout: Checkout;
  busy: boolean;
  run: Run;
  onBack(): void;
}) {
  return (
    <div className="stack checkout">
      <dl>
        {c.credit > 0 && (
          <>
            <dt>1개월 요금</dt>
            <dd>{won(c.monthly)}</dd>
            <dt>쓰던 Pro의 남은 금액</dt>
            <dd>-{won(c.credit)}</dd>
          </>
        )}
        <dt>지금 결제</dt>
        <dd>
          <strong>{won(c.amount)}</strong>
        </dd>
        <dt>다음 달부터 매달</dt>
        <dd>{won(c.monthly)}</dd>
      </dl>
      <p className="hint">
        부가세가 포함된 금액입니다. 해지할 때까지 매달 같은 날 등록한 카드로 자동 결제됩니다. 언제든
        해지할 수 있습니다.{' '}
        {c.withdrawable
          ? '첫 결제 뒤 7일 안에는 전액 환불받을 수 있습니다.'
          : '전에 전액 환불을 받은 적이 있어, 이번에 환불이 필요하면 문의해 주셔야 합니다.'}
        {c.credit > 0 && ' 쓰던 Pro 구독은 Team 결제와 함께 끝납니다.'}
      </p>
      <div className="action-row start">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void run(() => openCard(c.start))}
        >
          <CreditCard size={15} /> 카드 등록하고 {won(c.amount)} 결제
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onBack}>
          취소
        </button>
      </div>
    </div>
  );
}

function NewPro({
  price,
  provider,
  busy,
  run,
}: {
  price: number;
  provider: string;
  busy: boolean;
  run: Run;
}) {
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  return (
    <section className="card" aria-label="Pro 구독">
      <div className="card-head">
        <h2>Pro</h2>
        <p>혼자 쓰는 분께 · 매달 {won(price)}</p>
      </div>
      <div className="card-body">
        {checkout ? (
          <Confirm checkout={checkout} busy={busy} run={run} onBack={() => setCheckout(null)} />
        ) : (
          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => setCheckout(await startCheckout({ plan: 'PRO', provider })))
              }
            >
              Pro 구독하기
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function NewTeam({
  price,
  teams,
  provider,
  busy,
  run,
}: {
  price: number;
  teams: TeamSummary[];
  provider: string;
  busy: boolean;
  run: Run;
}) {
  const [teamId, setTeamId] = useState('');
  const [seats, setSeats] = useState(0);
  // 요금제 페이지에서 고른 인원
  const wanted = Number(useSearchParams()[0].get('seats')) || 1;
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const team = teams.find((t) => t.id === teamId) ?? teams[0];
  const count = seats || Math.max(wanted, team?.memberCount ?? 1);

  return (
    <section className="card" aria-label="Team 구독">
      <div className="card-head">
        <h2>Team</h2>
        <p>팀 하나에 구독하며 팀원 모두 Pro 기능을 쓸 수 있습니다 · 한 사람에 매달 {won(price)}</p>
      </div>
      <div className="card-body">
        {!team ? (
          <p className="hint">
            구독할 팀이 없습니다. <Link to="/teams">팀</Link>을 만들면 소유자가 구독할 수 있습니다.
          </p>
        ) : checkout ? (
          <Confirm checkout={checkout} busy={busy} run={run} onBack={() => setCheckout(null)} />
        ) : (
          <form
            className="action-row start"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () =>
                setCheckout(
                  await startCheckout({ plan: 'TEAM', provider, teamId: team.id, seats: count }),
                ),
              );
            }}
          >
            <select
              className="input"
              aria-label="구독할 팀"
              value={team.id}
              onChange={(e) => {
                setTeamId(e.target.value);
                setSeats(0);
              }}
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <SeatInput value={count} onChange={setSeats} label="새 구독 인원" />
            <span>명 · 매달 {won(price * count)}</span>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Team 구독하기
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

function History({ payments }: { payments: Billing['payments'] }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>결제 내역</h2>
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
                  <td>{new Date(p.at).toLocaleDateString('ko')}</td>
                  <td>
                    {paymentLabel(p)}
                    <div className="order-id">주문번호 {p.orderId}</div>
                  </td>
                  <td className="num">{won(p.amount)}</td>
                  <td title={p.failReason}>{paymentStatus(p)}</td>
                  <td>
                    {p.receiptUrl && (
                      <a href={p.receiptUrl} target="_blank" rel="noreferrer">
                        영수증 <ExternalLink size={12} />
                      </a>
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
