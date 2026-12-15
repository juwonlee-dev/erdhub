import { LOG_ORIGIN, logOf, readLog } from '@erdhub/domain';
import { History, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSession } from './context';
import { useReadOnly } from './diagram-context';
import { SidePanel } from './SidePanel';
import { timeAgo } from './time';

export function HistoryPanel() {
  const session = useSession();
  const readOnly = useReadOnly() !== null;

  // 변경 기록(문서와 함께 동기화)
  const [log, setLog] = useState(() => readLog(session.doc));
  useEffect(() => {
    const arr = logOf(session.doc);
    const update = () => setLog(readLog(session.doc));
    arr.observe(update);
    return () => arr.unobserve(update);
  }, [session]);

  return (
    <SidePanel title="히스토리">
      <section className="insp-section">
        <div className="section-head">
          <h3>변경 기록</h3>
          {!readOnly && log.length > 0 && (
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              title="기록 지우기"
              aria-label="변경 기록 지우기"
              onClick={() => {
                if (!confirm('변경 기록을 모두 지울까요? ERD 내용은 바뀌지 않습니다.')) return;
                const arr = logOf(session.doc);
                session.doc.transact(() => arr.delete(0, arr.length), LOG_ORIGIN);
              }}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
        {log.length === 0 ? (
          <p className="insp-empty">
            <History size={14} /> 아직 기록이 없습니다.
          </p>
        ) : (
          <ul className="panel-list log-list">
            {log.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <span className="grow">
                  <span>{e.message}</span>
                  <span className="muted">
                    {e.user} · {timeAgo(e.at)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </SidePanel>
  );
}
