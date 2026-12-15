import { useViewportStore, ViewportPortal } from '@xyflow/react';
import { useCursors } from './context';

/** 다른 접속자의 마우스 커서와 이름표(확대율과 상관없이 같은 크기) */
export function RemoteCursors() {
  const cursors = useCursors();
  const zoom = useViewportStore((s) => s.transform[2]);
  if (!cursors.length) return null;
  return (
    <ViewportPortal>
      {cursors.map((c) => (
        <div
          key={c.clientId}
          className="remote-cursor"
          style={{ transform: `translate(${c.x}px, ${c.y}px) scale(${1 / zoom})` }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
            <path d="M2 1 L16 8 L9 10 L6 17 Z" fill={c.color} stroke="#fff" strokeWidth="1.5" />
          </svg>
          <span className="name" style={{ background: c.color }}>
            {c.name}
          </span>
        </div>
      ))}
    </ViewportPortal>
  );
}
