import { Check, EyeOff, RotateCcw, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  adminDeleteDiagram,
  adminReports,
  setReportStatus,
  unpublishDiagram,
  type AdminReport,
  type ReportStatus,
} from '../../admin';
import { timeAgo } from '../../editor/time';
import { REPORT_REASONS, type ReportReason } from '../../library';

const TABS: [ReportStatus, string][] = [
  ['OPEN', '처리 전'],
  ['RESOLVED', '처리함'],
  ['DISMISSED', '기각'],
];

/** 신고 목록: ERD 공개 중지·삭제, 처리·기각 */
export function AdminReports() {
  const [status, setStatus] = useState<ReportStatus>('OPEN');
  const [list, setList] = useState<{ status: ReportStatus; reports: AdminReport[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      adminReports(status)
        .then((reports) => setList({ status, reports }))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [status],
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

  const shown = list?.status === status ? list.reports : null;
  return (
    <div className="stack">
      <h1>신고</h1>
      <div className="segmented" role="radiogroup" aria-label="상태">
        {TABS.map(([v, label]) => (
          <label key={v}>
            <input
              type="radio"
              name="report-status"
              checked={status === v}
              onChange={() => setStatus(v)}
            />
            {label}
          </label>
        ))}
      </div>
      {error && <p className="alert alert-error">{error}</p>}
      {!shown ? (
        <p className="hint">불러오는 중…</p>
      ) : shown.length === 0 ? (
        <p className="hint">신고가 없습니다.</p>
      ) : (
        <ul className="report-list">
          {shown.map((r) => (
            <li key={r.id} className="card report">
              <div className="grow">
                <div className="report-head">
                  <span className="badge danger">
                    {REPORT_REASONS[r.reason as ReportReason] ?? r.reason}
                  </span>
                  <Link to={`/d/${r.diagram.id}`} className="strong">
                    {r.diagram.name}
                  </Link>
                  {r.diagram.generalAccess === 'RESTRICTED' && (
                    <span className="badge plain">공개 중지됨</span>
                  )}
                </div>
                {r.detail && <p className="report-detail">{r.detail}</p>}
                <p className="muted small">
                  소유자 <Link to={`/admin/users/${r.owner.id}`}>{r.owner.name}</Link> · 신고{' '}
                  {r.reporter ?? '탈퇴한 사용자'} · {timeAgo(Date.parse(r.createdAt))}
                </p>
              </div>
              <div className="report-actions">
                {r.diagram.generalAccess !== 'RESTRICTED' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => void run(() => unpublishDiagram(r.diagram.id))}
                  >
                    <EyeOff size={14} /> 공개 중지
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-danger-outline"
                  disabled={busy}
                  onClick={() =>
                    confirm(`"${r.diagram.name}"을(를) 삭제할까요? 되돌릴 수 없습니다.`) &&
                    void run(() => adminDeleteDiagram(r.diagram.id))
                  }
                >
                  <Trash2 size={14} /> ERD 삭제
                </button>
                {r.status === 'OPEN' ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => void run(() => setReportStatus(r.id, 'RESOLVED'))}
                    >
                      <Check size={14} /> 처리 완료
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void run(() => setReportStatus(r.id, 'DISMISSED'))}
                    >
                      <X size={14} /> 기각
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => void run(() => setReportStatus(r.id, 'OPEN'))}
                  >
                    <RotateCcw size={14} /> 다시 열기
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
