import { ArrowLeft, Ban, EyeOff, LogOut, MonitorSmartphone, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  adminDeleteDiagram,
  adminUser,
  deviceName,
  formatBytes,
  revokeAllSessions,
  revokeSession,
  suspendUser,
  unpublishDiagram,
  unsuspendUser,
  type AdminUserDetail,
} from '../../admin';
import { Avatar } from '../../components/Avatar';
import { timeAgo } from '../../editor/time';
import { GrantControl } from './GrantControl';
import { UserPayments } from './UserPayments';

const ACCESS = { RESTRICTED: '제한됨', LINK: '링크', PUBLIC: '공개' } as const;
const PLAN = { FREE: 'Free', PRO: 'Pro', TEAM: 'Team' } as const;
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ko') : '-');

/** 사용자 상세: 정보, 접속 기기(기기별·전체 로그아웃), 정지, ERD 관리 */
export function AdminUser() {
  const { id = '' } = useParams();
  const [data, setData] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      adminUser(id)
        .then(setData)
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data)
    return error ? (
      <p className="alert alert-error">{error}</p>
    ) : (
      <p className="hint">불러오는 중…</p>
    );
  const { user: u, devices, diagrams, teams } = data;

  return (
    <div className="stack">
      <Link to="/admin/users" className="back-link">
        <ArrowLeft size={14} /> 사용자 목록
      </Link>
      <section className="card admin-user-head">
        <Avatar url={u.avatarUrl} name={u.name} size={64} />
        <div className="grow">
          <h1>
            {u.name} {u.isAdmin && <span className="badge">관리자</span>}
            {u.suspendedAt && <span className="badge danger">정지</span>}
          </h1>
          <p className="muted">
            <Link to={`/u/${u.publicId}`}>@{u.publicId}</Link> · {u.email}
          </p>
          <p className="muted small">
            가입 {dt(u.createdAt)} · 마지막 로그인 {dt(u.lastLoginAt)}
          </p>
          {u.suspendedAt && (
            <p className="alert alert-warning">
              {dt(u.suspendedAt)}에 정지됨{u.suspendReason && ` — ${u.suspendReason}`}
            </p>
          )}
        </div>
        {!u.isAdmin &&
          (u.suspendedAt ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void run(() => unsuspendUser(u.id))}
            >
              정지 해제
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={busy}
              onClick={() => {
                const reason = prompt(
                  `${u.name}님을 정지할까요? 모든 기기에서 로그아웃되고 다시 로그인할 수 없습니다.\n사유(선택):`,
                );
                if (reason !== null) void run(() => suspendUser(u.id, reason));
              }}
            >
              <Ban size={15} /> 정지
            </button>
          ))}
      </section>
      {error && <p className="alert alert-error">{error}</p>}

      <section className="card">
        <div className="card-head">
          <h2>요금제: {PLAN[data.plan]}</h2>
        </div>
        <div className="card-body stack">
          <GrantControl
            target="user"
            id={u.id}
            name={u.name}
            grant={data.grant}
            busy={busy}
            run={run}
          />
          {teams.map((t) => (
            <div key={t.id} className="stack">
              <h3>
                {t.name}{' '}
                <span className="badge plain">
                  {t.role === 'OWNER' ? '소유자' : t.role === 'ADMIN' ? '관리자' : '팀원'}
                </span>
              </h3>
              <GrantControl
                target="team"
                id={t.id}
                name={`${t.name} 팀`}
                grant={t.grant}
                busy={busy}
                run={run}
              />
            </div>
          ))}
        </div>
      </section>

      {data.payments.length > 0 && <UserPayments payments={data.payments} busy={busy} run={run} />}

      <section className="card">
        <div className="card-head">
          <h2>접속 기기 {devices.length}대</h2>
          {devices.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              disabled={busy}
              onClick={() =>
                confirm(`${u.name}님을 모든 기기에서 로그아웃할까요?`) &&
                void run(() => revokeAllSessions(u.id))
              }
            >
              <LogOut size={14} /> 모든 기기 로그아웃
            </button>
          )}
        </div>
        <div className="card-body">
          {devices.length === 0 ? (
            <p className="hint">로그인된 기기가 없습니다.</p>
          ) : (
            <ul className="device-list">
              {devices.map((d) => (
                <li key={d.id}>
                  <MonitorSmartphone size={20} aria-hidden="true" />
                  <div className="grow">
                    <div className="strong">
                      {deviceName(d.userAgent)}{' '}
                      {d.current && <span className="badge">이 기기</span>}
                    </div>
                    <div className="muted small">
                      {d.ip ?? 'IP 모름'} · 마지막 사용 {timeAgo(Date.parse(d.lastSeenAt))} · 로그인{' '}
                      {dt(d.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    aria-label={`${deviceName(d.userAgent)} 로그아웃`}
                    onClick={() => void run(() => revokeSession(u.id, d.id))}
                  >
                    로그아웃
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>ERD {diagrams.length}개</h2>
        </div>
        <div className="card-body">
          {diagrams.length === 0 ? (
            <p className="hint">만든 ERD가 없습니다.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>공개</th>
                    <th className="num">엔티티</th>
                    <th className="num">조회</th>
                    <th className="num">크기</th>
                    <th>수정</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {diagrams.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <Link to={`/d/${d.id}`}>{d.name}</Link>
                      </td>
                      <td>{ACCESS[d.generalAccess]}</td>
                      <td className="num">{d.entityCount}</td>
                      <td className="num">{d.viewCount}</td>
                      <td className="num">{formatBytes(d.docSize)}</td>
                      <td>{new Date(d.updatedAt).toLocaleDateString('ko')}</td>
                      <td className="action-row">
                        {d.generalAccess !== 'RESTRICTED' && (
                          <button
                            type="button"
                            className="icon-btn sm"
                            title="공개 중지"
                            aria-label={`${d.name} 공개 중지`}
                            disabled={busy}
                            onClick={() => void run(() => unpublishDiagram(d.id))}
                          >
                            <EyeOff size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn sm danger"
                          title="삭제"
                          aria-label={`${d.name} 삭제`}
                          disabled={busy}
                          onClick={() =>
                            confirm(`"${d.name}"을(를) 삭제할까요? 되돌릴 수 없습니다.`) &&
                            void run(() => adminDeleteDiagram(d.id))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
