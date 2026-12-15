import { Check, Minus, Plus } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { Plan } from '../admin';
import { useAuth } from '../auth-context';
import { LIMIT_ROWS, PLAN_LABEL, getBilling, getPlans, won, type PlanInfo } from '../billing';

const PLANS: Plan[] = ['FREE', 'PRO', 'TEAM'];
const FOR: Record<Plan, string> = {
  FREE: '개인 프로젝트와 학습에',
  PRO: '혼자서 ERD를 많이 그리는 분께',
  TEAM: '회사와 팀에',
};

/** 카드의 기능 목록 제목 */
const INCLUDES: Record<Plan, string> = {
  FREE: '쓸 수 있는 기능',
  PRO: 'Free의 모든 기능과',
  TEAM: '팀원 모두 Pro의 모든 기능과',
};

/** 카드에 쓸 기능. Free는 전부, Pro·Team은 아래 요금제와 다른 것만. 관리자가 정한 한도를 그대로 쓴다 */
function features(info: PlanInfo, p: Plan): string[] {
  const below = p === 'TEAM' ? 'PRO' : p === 'PRO' ? 'FREE' : null;
  const own = LIMIT_ROWS.flatMap(([name, , text]) => {
    const v = text(info.limits[p]);
    if (v === false || v === '-' || (below && v === text(info.limits[below]))) return [];
    return v === true ? name : `${name} ${v}`;
  });
  return below ? own : [...COMMON, ...own];
}

/** 모든 요금제에 들어 있는 기능 */
const COMMON = [
  '실시간 공동 편집과 오프라인 편집',
  '보기·댓글 초대, 링크 공유',
  'SQL 가져오기·내보내기, PNG 내보내기',
  'AI로 ERD 읽기',
];

const FAQ: [string, ReactNode][] = [
  [
    '어떻게 결제되나요?',
    '처음 구독할 때 등록한 카드로 매달 같은 날 자동 결제됩니다. 표시된 금액에는 부가세가 들어 있습니다.',
  ],
  [
    '해지와 환불은 어떻게 하나요?',
    '구독·결제 화면에서 언제든 해지할 수 있고, 이미 낸 기간이 끝날 때까지 그대로 쓸 수 있습니다. 첫 결제 뒤 7일 안에는 같은 화면에서 전액 환불받을 수 있습니다. 화면에서 직접 하는 전액 환불은 요금제마다 한 번이고, 그다음부터는 문의해 주시면 처리합니다.',
  ],
  [
    '구독이 끝나면 ERD는 어떻게 되나요?',
    '지우지 않습니다. 한도를 넘은 ERD도 계속 열고 고치고 SQL로 내보낼 수 있습니다. 새로 만들기와 유료 기능만 멈춥니다.',
  ],
  [
    '초대받은 사람도 구독해야 하나요?',
    '아니요. 한도는 ERD 소유자와 그 ERD가 있는 팀의 요금제로 정해집니다. 초대받은 사람은 무료로 함께 쓸 수 있습니다.',
  ],
  [
    'Pro를 쓰다가 Team으로 바꿀 수 있나요?',
    '네. Pro의 남은 기간 금액을 Team 첫 결제에서 빼고, Pro는 바로 끝납니다. 이중으로 내지 않습니다.',
  ],
];

const BILLING = '/settings/billing';

/** 누구나 보는 요금제 안내. 결제를 열기 전에는 구독 단추 자리에 "준비 중"이 나온다 */
export function PricingPage() {
  const { me } = useAuth();
  const [info, setInfo] = useState<PlanInfo | null>(null);
  const [mine, setMine] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  /** Team 금액을 계산해 볼 인원 */
  const [seats, setSeats] = useState(5);

  useEffect(() => {
    getPlans()
      .then(setInfo)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  const open = info?.open;
  const userId = me?.id;
  useEffect(() => {
    if (!open || !userId) return;
    // 실패하면 지금 쓰는 요금제 표시만 빠진다
    getBilling().then(
      (b) => setMine(b.plan),
      () => {},
    );
  }, [open, userId]);

  const action = (p: Plan) => {
    if (mine === p) return <span className="plan-mine">지금 쓰는 요금제</span>;
    if (p === 'FREE')
      return me ? (
        !open && (
          <Link to="/" className="btn">
            내 ERD로 가기
          </Link>
        )
      ) : (
        <Link to="/login" className="btn">
          무료로 시작하기
        </Link>
      );
    if (!open)
      return (
        <button type="button" className="btn" disabled>
          준비 중
        </button>
      );
    // Team에는 Pro가 들어 있다
    if (p === 'PRO' && mine === 'TEAM') return null;
    const to = p === 'TEAM' ? `${BILLING}?seats=${seats}` : BILLING;
    return (
      <Link
        to={me ? to : `/login?returnTo=${encodeURIComponent(to)}`}
        className={`btn${p === 'PRO' ? ' btn-primary' : ''}`}
      >
        {PLAN_LABEL[p]} 구독하기
      </Link>
    );
  };

  return (
    <main className="landing">
      <section className="landing-hero">
        <h1>요금제</h1>
        <p className="landing-lead">
          {info && !info.open
            ? `유료 요금제를 준비하고 있습니다.${info.enforce ? '' : ' 지금은 모든 기능을 무료로 쓸 수 있습니다.'}`
            : '그리고 함께 고치는 일은 무료입니다. 더 많이, 팀으로 쓸 때 구독하세요.'}
        </p>
      </section>
      <div className="pricing">
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {info?.open && !info.enforce && (
          <p className="alert alert-warning">
            지금은 한도를 적용하지 않아 구독하지 않아도 모든 기능을 쓸 수 있습니다.
          </p>
        )}
        {info && (
          <>
            <ul className="plan-cards">
              {PLANS.map((p) => (
                <li
                  key={p}
                  className={`card${p === 'PRO' ? ' plan-main' : ''}`}
                  aria-label={PLAN_LABEL[p]}
                >
                  <div>
                    <h2>{PLAN_LABEL[p]}</h2>
                    <p>{FOR[p]}</p>
                  </div>
                  <p className="plan-price">
                    <strong>{p === 'FREE' ? '0원' : won(info.prices[p])}</strong>
                    {p === 'PRO' && ' 매달'}
                    {p === 'TEAM' && ' 한 사람에 매달'}
                  </p>
                  <div className="plan-note">
                    {p === 'FREE' && '기간 제한 없음'}
                    {p === 'PRO' && '구독한 본인에게 적용'}
                    {p === 'TEAM' && (
                      <>
                        <button
                          type="button"
                          className="btn"
                          aria-label="인원 줄이기"
                          disabled={seats <= 1}
                          onClick={() => setSeats(seats - 1)}
                        >
                          <Minus size={15} />
                        </button>
                        <strong>{seats}명</strong>
                        <button
                          type="button"
                          className="btn"
                          aria-label="인원 늘리기"
                          disabled={seats >= 500}
                          onClick={() => setSeats(seats + 1)}
                        >
                          <Plus size={15} />
                        </button>
                        <span>
                          매달 <strong>{won(info.prices.TEAM * seats)}</strong>
                        </span>
                      </>
                    )}
                  </div>
                  <div className="plan-action">{action(p)}</div>
                  <div className="plan-features">
                    <h3>{INCLUDES[p]}</h3>
                    <ul>
                      {features(info, p).map((f) => (
                        <li key={f}>
                          <Check size={16} aria-hidden /> {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              ))}
            </ul>

            {!info.open && (
              <p className="hint">가격과 한도는 유료 요금제를 여는 날까지 바뀔 수 있습니다.</p>
            )}

            <section className="landing-section">
              <h2>요금제 비교</h2>
              <table className="table compare-table">
                <thead>
                  <tr>
                    <th scope="col">기능</th>
                    {PLANS.map((p) => (
                      <th key={p} scope="col">
                        {PLAN_LABEL[p]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMMON.map((name) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {PLANS.map((p) => (
                        <td key={p}>
                          <Value v />
                        </td>
                      ))}
                    </tr>
                  ))}
                  {LIMIT_ROWS.map(([name, key, text]) => (
                    <tr key={key}>
                      <th scope="row">{name}</th>
                      {PLANS.map((p) => (
                        <td key={p}>
                          <Value v={text(info.limits[p])} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="hint">
                무제한이라도 남용을 막기 위해 한 사람이 가질 수 있는 ERD는 1,000개까지입니다.
                Team으로 구독한 팀은 팀 개수에 세지 않습니다.
              </p>
            </section>

            <section className="landing-section landing-faq">
              <h2>자주 묻는 질문</h2>
              <div>
                {FAQ.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <p>{a}</p>
                  </details>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Value({ v }: { v: string | boolean }) {
  if (typeof v === 'string' && v !== '-') return v;
  return v === true ? (
    <Check size={16} role="img" aria-label="포함" />
  ) : (
    <Minus size={16} role="img" aria-label="없음" className="muted" />
  );
}
