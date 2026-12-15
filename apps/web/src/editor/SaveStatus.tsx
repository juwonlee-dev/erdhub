import { CloudOff, Cloud, Loader, Lock, Eye, ShieldAlert } from 'lucide-react';
import { useSnapshot } from './context';
import { useReadOnly } from './diagram-context';

/** 저장 상태(§2.3): 저장 중… / 모든 변경사항 저장됨 / 오프라인 — 연결되면 동기화 */
export function SaveStatus() {
  const { net } = useSnapshot();
  const ro = useReadOnly();

  let icon = <Cloud size={13} />;
  let text = '모든 변경사항 저장됨';
  let tone = '';
  if (net.mode === 'local') {
    text = '이 브라우저에 자동 저장';
  } else if (net.denied) {
    icon = <ShieldAlert size={13} />;
    text = '접근 권한 없음';
    tone = 'error';
  } else if (!net.connected) {
    icon = <CloudOff size={13} />;
    text = net.pending
      ? `오프라인 — 변경 ${net.pending}건 동기화 대기`
      : '오프라인 — 연결되면 동기화';
    tone = 'warn';
  } else if (net.pending > 0 && !net.readOnly) {
    icon = <Loader size={13} className="spin" />;
    text = '저장 중…';
  }

  return (
    <span className="save-status" data-tone={tone} role="status" aria-live="polite">
      {icon}
      <span className="text">{text}</span>
      {ro === 'role' && (
        <span className="ro-badge">
          <Eye size={12} /> 보기 전용
        </span>
      )}
      {ro === 'locked' && (
        <span className="ro-badge">
          <Lock size={12} /> 잠김
        </span>
      )}
    </span>
  );
}
