/** 살펴보는 차례대로의 테이블 왼쪽 위 좌표 */
const TABLES = [
  [20, 18],
  [188, 70],
  [20, 122],
] as const;

/**
 * 점검 화면 그림: 돋보기가 테이블을 하나 살피면 관계선이 이어지고, 선을 따라 다음 테이블로 간다(10초 반복).
 * 움직임은 styles.css의 maint-*. 동작 줄이기를 켜면 다 이어진 그림으로 멈춰 있다
 */
export function MaintenanceArt() {
  return (
    <svg className="maint-art" viewBox="0 0 300 208" width="330" aria-hidden="true">
      {TABLES.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <rect className="maint-table" width="92" height="64" rx="8" />
          <path
            className="maint-head"
            d="M.5 20V8A7.5 7.5 0 0 1 8 .5h76A7.5 7.5 0 0 1 91.5 8v12z"
          />
          <rect className="maint-text" x="10" y="8" width="34" height="5" rx="2.5" />
          <rect className="maint-key" x="10" y="29" width="8" height="5" rx="2.5" />
          <rect className="maint-text" x="24" y="29" width="46" height="5" rx="2.5" />
          <rect className="maint-text" x="24" y="46" width="32" height="5" rx="2.5" />
          <rect className={`maint-seen maint-seen-${i + 1}`} width="92" height="64" rx="8" />
        </g>
      ))}
      <path className="maint-line maint-line-1" pathLength="1" d="M112 50H150V92H188" />
      <path className="maint-line maint-line-2" pathLength="1" d="M188 112H150V154H112" />
      <g className="maint-lens">
        <path d="M15 15l15 15" />
        <circle r="20" />
      </g>
    </svg>
  );
}
