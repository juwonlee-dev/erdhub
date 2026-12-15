import { useState } from 'react';

const W = 600;
const H = 140;
const PAD = { top: 8, right: 12, bottom: 20, left: 44 };

/** 날짜·달별 막대 차트. 계열이 둘이면 범례가 나온다. 막대에 마우스를 올리면 값, 표는 화면 읽기용 */
export function BarChart({
  title,
  data,
  format,
  axis = String,
  series,
  stacked = false,
}: {
  title: string;
  /** label은 서로 달라야 한다 */
  data: { label: string; value: number | number[] }[];
  /** 말풍선과 표에 쓰는 값 */
  format(n: number): string;
  /** 세로축 눈금에 쓰는 짧은 값 */
  axis?(n: number): string;
  /** 계열이 둘일 때 이름. value도 같은 순서의 배열로 준다 */
  series?: [string, string];
  /** 나란히 두지 않고 쌓는다(합계가 뜻이 있을 때) */
  stacked?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = data.map((d) => ({ label: d.label, values: [d.value].flat() }));
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...rows.map((d) => (stacked ? total(d.values) : Math.max(...d.values))));
  const top = niceMax(max);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / data.length;
  const side = stacked ? 1 : (series?.length ?? 1); // 한 칸에 나란히 놓는 막대 수
  const bar = Math.min(24, Math.max(2, (slot - 2) / side - 2)); // 막대 사이 2px 이상
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const h = hover === null ? null : rows[hover]!;

  // 말풍선 가로 위치(%). 같은 비율만큼 왼쪽으로 당겨 카드 밖으로 나가지 않게 한다
  const at = hover === null ? 0 : ((PAD.left + hover * slot + slot / 2) / W) * 100;

  return (
    <section className="card chart-card">
      <div className="card-head">
        <h2>{title}</h2>
        {series && (
          <ul className="chart-legend" aria-hidden="true">
            {series.map((name, i) => (
              <li key={name}>
                <i className={`s${i}`} />
                {name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="card-body chart-body">
        <svg viewBox={`0 0 ${W} ${H}`} className="daily-chart" role="img" aria-label={title}>
          {[0, top / 2, top].map((v) => (
            <g key={v}>
              <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} />
              <text className="axis" x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
                {axis(v)}
              </text>
            </g>
          ))}
          {rows.map((d, i) => {
            const left = PAD.left + i * slot;
            const start = left + (slot - side * bar - (side - 1) * 2) / 2;
            return (
              <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                {/* 막대보다 넓은 마우스 영역 */}
                <rect x={left} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {d.values.map((v, s) => {
                  if (v <= 0) return null;
                  const below = stacked ? total(d.values.slice(0, s)) : 0;
                  const isTop = !stacked || total(d.values.slice(s + 1)) === 0;
                  const bottom = y(below) - (below > 0 ? 2 : 0); // 쌓은 조각 사이 2px
                  const height = Math.max(1, bottom - y(below + v));
                  const x = start + (stacked ? 0 : s * (bar + 2));
                  return (
                    <path
                      key={s}
                      className={`bar s${s}${hover === i ? ' on' : ''}`}
                      d={roundedTop(x, bottom - height, bar, height, isTop ? 4 : 0)}
                    />
                  );
                })}
              </g>
            );
          })}
          {[0, Math.floor(data.length / 2), data.length - 1].map((i) =>
            data[i] ? (
              <text
                key={i}
                className="axis"
                x={PAD.left + i * slot + slot / 2}
                y={H - 4}
                textAnchor="middle"
              >
                {data[i].label}
              </text>
            ) : null,
          )}
        </svg>
        {h && hover !== null && (
          <div
            className="chart-tip"
            style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}
            role="status"
          >
            <span className="muted">{h.label}</span>{' '}
            {series
              ? series.map((name, i) => `${name} ${format(h.values[i]!)}`).join(' · ')
              : format(h.values[0]!)}
          </div>
        )}
        <table className="sr-only">
          <caption>{title}</caption>
          {series && (
            <thead>
              <tr>
                <td />
                {series.map((name) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((d) => (
              <tr key={d.label}>
                <th>{d.label}</th>
                {d.values.map((v, i) => (
                  <td key={i}>{format(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 위쪽 모서리만 둥근 막대(바닥은 기준선에 붙는다) */
function roundedTop(x: number, top: number, w: number, h: number, radius: number) {
  const r = Math.min(radius, w / 2, h);
  const bottom = top + h;
  return `M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${bottom}Z`;
}

/** 눈금이 깔끔하게 떨어지는 최대값 */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
