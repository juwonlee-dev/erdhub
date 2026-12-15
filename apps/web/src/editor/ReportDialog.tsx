import { useEffect, useRef, useState, type FormEvent } from 'react';
import { REPORT_REASONS, reportDiagram, type ReportReason } from '../library';
import { useUi } from './ui';

/** 남의 ERD 신고(관리자가 확인한다) */
export function ReportDialog({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog report-dialog"
      aria-labelledby="report-title"
      onClose={onClose}
    >
      {open && <ReportForm id={id} onClose={() => ref.current?.close()} />}
    </dialog>
  );
}

function ReportForm({ id, onClose }: { id: string; onClose(): void }) {
  const toast = useUi((s) => s.toast);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason) return setError('신고 사유를 고르세요.');
    setBusy(true);
    try {
      await reportDiagram(id, reason, detail);
      toast('신고했습니다. 관리자가 확인합니다.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <div className="dialog-body">
        <h2 id="report-title">ERD 신고</h2>
        <fieldset className="report-reasons">
          <legend className="label">사유</legend>
          {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => (
            <label key={r} className="check">
              <input
                type="radio"
                name="reason"
                checked={reason === r}
                onChange={() => {
                  setReason(r);
                  setError('');
                }}
              />
              {REPORT_REASONS[r]}
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span className="label">자세한 내용 (선택)</span>
          <textarea
            className="input"
            rows={3}
            maxLength={1000}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
        </label>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={onClose}>
          취소
        </button>
        <button type="submit" className="btn btn-danger" disabled={busy}>
          신고
        </button>
      </div>
    </form>
  );
}
