import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useUi } from './ui';

/** 오른쪽 패널 틀(속성 패널 자리에 뜬다) */
export function SidePanel({
  title,
  children,
  wide,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const set = useUi((s) => s.set);
  return (
    <aside className={`inspector side-panel${wide ? ' wide' : ''}`} aria-label={title}>
      <div className="insp-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label={`${title} 닫기`}
          onClick={() => set({ panel: null })}
        >
          <X size={16} />
        </button>
      </div>
      <div className="insp-body panel-body">{children}</div>
    </aside>
  );
}
