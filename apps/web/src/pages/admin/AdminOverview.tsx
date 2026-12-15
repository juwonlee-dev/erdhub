import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ACTION_LABEL, adminStats, formatBytes, type AdminStats } from '../../admin';
import { timeAgo } from '../../editor/time';
import { BarChart } from './BarChart';

/** 통계 카드·최근 30일 추이·큰 ERD·관리 기록 */
export function AdminOverview() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    adminStats()
      .then(setStats)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <p className="alert alert-error">{error}</p>;
  if (!stats) return <p className="hint">불러오는 중…</p>;
  const t = stats.totals;
  const cards = [
    { label: '가입자', value: t.users.toLocaleString(), to: '/admin/users' },
    { label: '최근 24시간 접속', value: t.activeUsers.toLocaleString() },
    {
      label: '정지된 사용자',
      value: t.suspended.toLocaleString(),
      to: '/admin/users?filter=suspended',
    },
    { label: '팀', value: t.teams.toLocaleString() },
    { label: 'ERD', value: t.diagrams.toLocaleString() },
    { label: '공개 ERD', value: t.publicDiagrams.toLocaleString(), to: '/library' },
    { label: '처리 안 된 신고', value: t.openReports.toLocaleString(), to: '/admin/reports' },
    { label: '문서 저장 용량', value: formatBytes(t.docBytes) },
  ];
  const added = (k: 'users' | 'diagrams') => stats.daily.reduce((s, d) => s + d[k], 0);

  return (
    <div className="stack">
      <h1>개요</h1>
      <OpsStatus ops={stats.ops} />
      <ul className="stat-grid">
        {cards.map((c) => (
          <li key={c.label} className="card stat">
            <span className="stat-label">{c.label}</span>
            <span className="stat-value">{c.to ? <Link to={c.to}>{c.value}</Link> : c.value}</span>
          </li>
        ))}
      </ul>
      <div className="chart-row">
        <BarChart
          title={`최근 30일 가입자 (${added('users').toLocaleString()}명)`}
          format={(n) => `${n.toLocaleString()}명`}
          data={stats.daily.map((d) => ({ label: dayLabel(d.day), value: d.users }))}
        />
        <BarChart
          title={`최근 30일 새 ERD (${added('diagrams').toLocaleString()}개)`}
          format={(n) => `${n.toLocaleString()}개`}
          data={stats.daily.map((d) => ({ label: dayLabel(d.day), value: d.diagrams }))}
        />
      </div>
      <div className="chart-row">
        <section className="card">
          <div className="card-head">
            <h2>저장 용량이 큰 ERD</h2>
          </div>
          <div className="card-body">
            <table className="table">
              <thead>
                <tr>
                  <th>ERD</th>
                  <th>소유자</th>
                  <th className="num">엔티티</th>
                  <th className="num">크기</th>
                </tr>
              </thead>
              <tbody>
                {stats.largest.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link to={`/d/${d.id}`}>{d.name}</Link>
                    </td>
                    <td>
                      <Link to={`/admin/users/${d.ownerId}`}>{d.owner}</Link>
                    </td>
                    <td className="num">{d.entityCount}</td>
                    <td className="num">{formatBytes(d.docSize)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>최근 관리 기록</h2>
          </div>
          <div className="card-body">
            {stats.audit.length === 0 ? (
              <p className="hint">아직 기록이 없습니다.</p>
            ) : (
              <ul className="audit-list">
                {stats.audit.map((a) => (
                  <li key={a.id}>
                    <span className="strong">{ACTION_LABEL[a.action] ?? a.action}</span>
                    <span className="muted">
                      {auditTarget(a)} · {a.actor ?? '알 수 없음'} ·{' '}
                      {timeAgo(Date.parse(a.createdAt))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** 운영 상태: 확인할 문제, 마지막 백업, 빠진 설정 */
function OpsStatus({ ops }: { ops: AdminStats['ops'] }) {
  const b = ops.backup;
  return (
    <section className="card" aria-label="운영 상태">
      <div className="card-head">
        <h2>
          운영 상태{' '}
          <span className={`badge ${ops.problems.length ? 'danger' : 'plain'}`}>
            {ops.problems.length ? `확인 필요 ${ops.problems.length}건` : '정상'}
          </span>
        </h2>
      </div>
      <div className="card-body stack">
        {ops.problems.map((p) => (
          <p key={p.key} className="alert alert-error">
            {p.text}
          </p>
        ))}
        <p>
          마지막 백업:{' '}
          {b
            ? `${new Date(b.at).toLocaleString('ko')} · ${formatBytes(b.bytes)}${b.failed ? '' : ' · 복원 확인함'}`
            : '아직 기록이 없습니다.'}
        </p>
        {b && !b.copied && !b.failed && (
          <p className="hint">
            백업이 이 PC에만 있습니다. deploy/.env의 BACKUP_COPY_DIR에 다른 장소를 정하세요.
          </p>
        )}
        {!ops.mail && (
          <p className="hint">
            메일이 꺼져 있어 문제가 생겨도 이 화면에만 나옵니다. deploy/.env의 SMTP 설정을 넣으세요.
          </p>
        )}
      </div>
    </section>
  );
}

const dayLabel = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;

function auditTarget(a: AdminStats['audit'][number]): string {
  const name = typeof a.detail.name === 'string' ? a.detail.name : '';
  if (a.targetType === 'service') return '서비스';
  return name || a.targetId.slice(0, 8);
}
