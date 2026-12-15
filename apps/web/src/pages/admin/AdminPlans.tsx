import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  adminPlans,
  GRANT_PERIODS,
  grantEveryone,
  revokeGrant,
  savePlans,
  type AdminPlansData,
  type Plan,
  type PlanLimits,
} from '../../admin';

const PLANS: [Plan, string][] = [
  ['FREE', 'Free'],
  ['PRO', 'Pro'],
  ['TEAM', 'Team'],
];
const LIMITS: [keyof PlanLimits, string][] = [
  ['diagrams', '내 ERD (개)'],
  ['editors', 'ERD당 편집자 초대 (명)'],
  ['snapshots', 'ERD당 이름 붙인 버전 (개)'],
  ['versionDays', '버전 기록 보기 (일)'],
  ['teams', 'Team이 아닌 팀 (개)'],
  ['teamMembers', '팀 인원 (명, 소유자 포함)'],
  ['aiWrite', 'AI 연결로 편집'],
  ['exportFiles', 'PDF·Excel·SVG 내보내기'],
];

/** 요금제 한도 조정, 적용 여부, 걸린 횟수, 부여 목록 */
export function AdminPlans() {
  const [data, setData] = useState<AdminPlansData | null>(null);
  const [limits, setLimits] = useState<AdminPlansData['limits'] | null>(null);
  const [period, setPeriod] = useState('12');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      adminPlans()
        .then((d) => {
          setData(d);
          setLimits(d.limits);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const done = await fn();
      await load();
      setNotice(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data || !limits)
    return error ? (
      <p className="alert alert-error">{error}</p>
    ) : (
      <p className="hint">불러오는 중…</p>
    );

  const change = (plan: Plan, key: keyof PlanLimits, value: number | boolean | null) =>
    setLimits({ ...limits, [plan]: { ...limits[plan], [key]: value } });
  const hitsOf = (plan: Plan, key: string) =>
    data.hits.find((h) => h.plan === plan && h.limitKey === key)?.hits ?? 0;
  const dirty = JSON.stringify(limits) !== JSON.stringify(data.limits);

  return (
    <div className="stack">
      <h1>요금제</h1>
      {error && <p className="alert alert-error">{error}</p>}
      {notice && <p className="alert alert-success">{notice}</p>}

      <section className="card">
        <div className="card-head">
          <h2>한도 적용</h2>
        </div>
        <div className="card-body stack">
          <p>
            지금 상태:{' '}
            <span className={`badge ${data.enforce ? '' : 'plain'}`}>
              {data.enforce ? '적용 중' : '기록만 하는 중'}
            </span>
          </p>
          <p className="hint">
            기록만 하는 동안에는 아무도 막지 않고, 아래 표에 한도에 걸린 횟수만 쌓입니다.
          </p>
          <div className="action-row">
            <button
              type="button"
              className={`btn ${data.enforce ? '' : 'btn-danger'}`}
              disabled={busy || dirty}
              title={dirty ? '바꾼 한도를 먼저 저장하세요' : undefined}
              onClick={() =>
                (data.enforce ||
                  confirm(
                    '한도를 적용할까요? 한도를 넘은 사용자는 바로 새로 만들기와 유료 기능을 쓸 수 없습니다(있던 ERD는 그대로 쓸 수 있습니다).',
                  )) &&
                void run(async () => {
                  await savePlans(!data.enforce, data.limits);
                  return data.enforce ? '기록만 하도록 바꿨습니다.' : '한도를 적용했습니다.';
                })
              }
            >
              {data.enforce ? '기록만 하기' : '한도 적용하기'}
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>요금제별 한도</h2>
        </div>
        <form
          className="card-body stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await savePlans(data.enforce, limits);
              return '한도를 저장했습니다.';
            });
          }}
        >
          <p className="hint">
            숫자를 비우면 무제한입니다. 괄호는 최근 30일 동안 한도에 걸린 횟수입니다. Team 팀의
            팀원은 개인 ERD에도 Team 한도를 씁니다. 저장하면{' '}
            <Link to="/pricing">요금제 페이지</Link>에도 바로 반영됩니다. 결제를 열면 바뀔 문서
            초안: <Link to="/terms?draft">이용약관</Link>,{' '}
            <Link to="/privacy?draft">개인정보처리방침</Link>
          </p>
          <div className="table-wrap">
            <table className="table plan-table">
              <thead>
                <tr>
                  <th>한도</th>
                  {PLANS.map(([p, label]) => (
                    <th key={p}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {LIMITS.map(([key, label]) => (
                  <tr key={key}>
                    <td>{label}</td>
                    {PLANS.map(([p, planLabel]) => {
                      const value = limits[p][key];
                      const name = `${planLabel} ${label}`;
                      const hits = hitsOf(p, key);
                      return (
                        <td key={p}>
                          {typeof value === 'boolean' ? (
                            <input
                              type="checkbox"
                              aria-label={name}
                              checked={value}
                              onChange={(e) => change(p, key, e.target.checked)}
                            />
                          ) : (
                            <input
                              type="number"
                              className="input"
                              min={0}
                              max={100000}
                              aria-label={name}
                              placeholder="무제한"
                              value={value ?? ''}
                              onChange={(e) =>
                                change(
                                  p,
                                  key,
                                  e.target.value === '' ? null : Number(e.target.value),
                                )
                              }
                            />
                          )}
                          {hits > 0 && <span className="muted small"> ({hits}회)</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="action-row">
            <button type="submit" className="btn btn-primary" disabled={busy || !dirty}>
              한도 저장
            </button>
            {dirty && (
              <button type="button" className="btn" onClick={() => setLimits(data.limits)}>
                되돌리기
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>부여한 요금제 {data.grants.length}건</h2>
        </div>
        <div className="card-body stack">
          <p className="hint">
            한 사람이나 팀에게 주려면 <Link to="/admin/users">사용자</Link> 상세 화면에서
            부여하세요.
          </p>
          <div className="action-row grant-all">
            <select
              className="input"
              aria-label="전체 부여 기간"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {GRANT_PERIODS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                confirm(
                  '지금 가입한 모든 사용자에게 Pro를 부여할까요? 기간은 지금부터 셉니다. 이미 부여한 사람은 바뀌지 않습니다.',
                ) &&
                void run(async () => {
                  const { count } = await grantEveryone(
                    period ? Number(period) : null,
                    '기존 이용자',
                  );
                  return `${count}명에게 Pro를 부여했습니다.`;
                })
              }
            >
              모든 사용자에게 Pro 부여
            </button>
          </div>
          {data.grants.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>대상</th>
                    <th>요금제</th>
                    <th>기간</th>
                    <th>메모</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.grants.map((g) => {
                    const name = g.userName ?? g.teamName ?? '';
                    const plan = g.plan === 'PRO' ? 'Pro' : 'Team';
                    return (
                      <tr key={g.id}>
                        <td>
                          {g.userId ? (
                            <Link to={`/admin/users/${g.userId}`}>{name}</Link>
                          ) : (
                            `${name} (팀)`
                          )}
                        </td>
                        <td>{plan}</td>
                        <td>
                          {g.expiresAt
                            ? `${new Date(g.expiresAt).toLocaleDateString('ko')}까지`
                            : '무기한'}
                          {g.expired && ' (끝남)'}
                        </td>
                        <td>{g.note}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`${name} ${plan} 거두기`}
                            disabled={busy}
                            onClick={() =>
                              confirm(`${name}에게 부여한 ${plan}를 거둘까요? 바로 적용됩니다.`) &&
                              void run(async () => {
                                await revokeGrant(g.id);
                                return `${name}의 ${plan}를 거뒀습니다.`;
                              })
                            }
                          >
                            거두기
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
