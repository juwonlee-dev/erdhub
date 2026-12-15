import type { Cardinality } from '@erdhub/domain';
import { useEffect, useRef } from 'react';
import { SymbolMarks } from './RelationEdge';

/** 도구 버튼·메뉴에 쓰는 작은 카디널리티 그림(오른쪽 끝이 자식 쪽) */
export function CardinalityIcon({ card, size = 32 }: { card: Cardinality; size?: number }) {
  return (
    <svg width={size} height={size / 2} viewBox="0 0 40 20" aria-hidden className="card-icon">
      <path d="M2,10 L38,10" />
      <g transform="translate(38,10) rotate(180)">
        <SymbolMarks card={card} />
      </g>
    </svg>
  );
}

/** 두 번째 엔티티를 고른 뒤 식별/비식별을 묻는 작은 팝업 */
export function IdentifyingChooser({
  x,
  y,
  onPick,
  onCancel,
}: {
  x: number;
  y: number;
  onPick(identifying: boolean): void;
  onCancel(): void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="chooser" style={{ left: x, top: y }} role="dialog" aria-label="관계 종류">
      <button ref={first} type="button" onClick={() => onPick(true)}>
        <span className="line solid" />
        <span>
          <b>식별 관계</b>
          <small>FK가 자식의 PK가 됩니다</small>
        </span>
      </button>
      <button type="button" onClick={() => onPick(false)}>
        <span className="line dashed" />
        <span>
          <b>비식별 관계</b>
          <small>FK가 일반 컬럼이 됩니다</small>
        </span>
      </button>
    </div>
  );
}
