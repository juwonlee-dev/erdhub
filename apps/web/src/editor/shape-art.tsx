import type { ShapeType } from '@erdhub/domain';
import type { ReactNode } from 'react';
import { LIFELINE_HEAD, TAG } from './shape-geom';

/** 0~1 단위 좌표로 그린 다각형(크기는 viewBox로 늘린다) */
const POLY: Partial<Record<ShapeType, string>> = {
  diamond: '0.5,0 1,0.5 0.5,1 0,0.5',
  decision: '0.5,0 1,0.5 0.5,1 0,0.5',
  parallelogram: '0.18,0 1,0 0.82,1 0,1',
  trapezoid: '0.2,0 0.8,0 1,1 0,1',
  hexagon: '0.15,0 0.85,0 1,0.5 0.85,1 0.15,1 0,0.5',
  manualInput: '0,0.25 1,0 1,1 0,1',
  pentagon: '0.5,0 1,0.38 0.81,1 0.19,1 0,0.38',
  star: '0.5,0 0.618,0.38 1,0.38 0.69,0.62 0.81,1 0.5,0.76 0.19,1 0.31,0.62 0,0.38 0.382,0.38',
  blockArrow: '0,0.3 0.65,0.3 0.65,0 1,0.5 0.65,1 0.65,0.7 0,0.7',
};

interface ArtProps {
  shape: ShapeType;
  w: number;
  h: number;
  fill: string;
  stroke: string;
  variant: string;
}

/** 도형 그림(글자는 따로 HTML로 얹는다) */
export function ShapeArt({ shape, w, h, fill, stroke, variant }: ArtProps) {
  const s = { fill, stroke, strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' } as const;
  const line = {
    fill: 'none',
    stroke,
    strokeWidth: 1.5,
    vectorEffect: 'non-scaling-stroke',
  } as const;
  let body: ReactNode;
  const poly = POLY[shape];
  if (poly) {
    body = (
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" width={w} height={h} className="shape-svg">
        <polygon points={poly} {...s} />
      </svg>
    );
    return body;
  }
  const svg = (children: ReactNode) => (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="shape-svg" overflow="visible">
      {children}
    </svg>
  );
  const i = 0.75; // 테두리가 잘리지 않게 안쪽으로
  switch (shape) {
    case 'rect':
    case 'process':
    case 'activation':
    case 'umlClass':
    case 'umlInterface':
      return svg(<rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />);
    case 'roundRect':
    case 'abox':
    case 'umlState':
      return svg(
        <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={Math.min(16, h / 3)} {...s} />,
      );
    case 'terminator':
      return svg(<rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={h / 2} {...s} />);
    case 'ellipse':
    case 'umlUseCase':
      return svg(<ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} {...s} />);
    case 'umlInitial':
      return svg(<ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} {...s} />);
    case 'umlFinal':
      return svg(
        <>
          <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} {...line} />
          <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - 6} ry={h / 2 - 6} {...s} />
        </>,
      );
    case 'text':
      return null;
    case 'cloud': {
      // 원 여러 개를 겹친 윤곽
      const d = `M${w * 0.25},${h * 0.8} C${w * 0.02},${h * 0.8} ${w * 0.02},${h * 0.42} ${w * 0.22},${h * 0.42} C${w * 0.2},${h * 0.12} ${w * 0.55},${h * 0.05} ${w * 0.6},${h * 0.3} C${w * 0.7},${h * 0.12} ${w * 0.95},${h * 0.22} ${w * 0.85},${h * 0.45} C${w * 1.02},${h * 0.5} ${w * 0.98},${h * 0.85} ${w * 0.78},${h * 0.8} Z`;
      return svg(<path d={d} {...s} />);
    }
    case 'cube': {
      const k = Math.min(w, h) * 0.2;
      return svg(
        <>
          <rect x={i} y={k} width={w - k - i} height={h - k - i} {...s} />
          <path d={`M${i},${k} L${k},${i} L${w - i},${i} L${w - k},${k} Z`} {...s} />
          <path
            d={`M${w - k},${k} L${w - i},${i} L${w - i},${h - k} L${w - k},${h - i} Z`}
            {...s}
          />
        </>,
      );
    }
    case 'callout': {
      const b = h * 0.75;
      return svg(
        <path
          d={`M${i},${i} H${w - i} V${b} H${w * 0.45} L${w * 0.25},${h - i} L${w * 0.28},${b} H${i} Z`}
          {...s}
        />,
      );
    }
    case 'bracket':
      return svg(<path d={`M${w - i},${i} H${i} V${h - i} H${w - i}`} {...line} />);
    case 'brace': {
      const m = h / 2;
      return svg(
        <path
          d={`M${w - i},${i} Q${w / 2},${i} ${w / 2},${h * 0.12} V${m - h * 0.08} Q${w / 2},${m} ${i},${m} Q${w / 2},${m} ${w / 2},${m + h * 0.08} V${h * 0.88} Q${w / 2},${h - i} ${w - i},${h - i}`}
          {...line}
        />,
      );
    }
    case 'folder': {
      const t = Math.min(16, h * 0.2);
      return svg(
        <path
          d={`M${i},${t} V${i} H${w * 0.4} L${w * 0.48},${t} H${w - i} V${h - i} H${i} Z`}
          {...s}
        />,
      );
    }
    case 'serverRack':
      return svg(
        <>
          <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={4} {...s} />
          {[0.25, 0.5, 0.75].map((r) => (
            <line key={r} x1={6} x2={w - 6} y1={h * r} y2={h * r} {...line} />
          ))}
          {[0.125, 0.375, 0.625, 0.875].map((r) => (
            <circle key={r} cx={w - 12} cy={h * r} r={2.5} fill={stroke} />
          ))}
        </>,
      );
    case 'note':
    case 'umlNote': {
      const f = Math.min(14, w / 4, h / 4);
      return svg(
        <>
          <path d={`M${i},${i} H${w - f} L${w - i},${f} V${h - i} H${i} Z`} {...s} />
          <path d={`M${w - f},${i} V${f} H${w - i}`} {...line} />
        </>,
      );
    }
    case 'document': {
      const b = h * 0.85;
      return svg(
        <path
          d={`M${i},${i} H${w - i} V${b} C${w * 0.75},${h * 0.7} ${w * 0.5},${h * 1.05} ${i},${b} Z`}
          {...s}
        />,
      );
    }
    case 'subprocess':
      return svg(
        <>
          <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />
          <line x1={12} x2={12} y1={0} y2={h} {...line} />
          <line x1={w - 12} x2={w - 12} y1={0} y2={h} {...line} />
        </>,
      );
    case 'cylinder': {
      const e = Math.min(h * 0.15, 16);
      return svg(
        <>
          <path
            d={`M${i},${e} V${h - e} A${w / 2 - i},${e} 0 0 0 ${w - i},${h - e} V${e}`}
            {...s}
          />
          <ellipse cx={w / 2} cy={e} rx={w / 2 - i} ry={e - i} {...s} />
        </>,
      );
    }
    case 'frame':
    case 'fragment':
    case 'ref':
      return svg(
        <>
          <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />
          <path
            d={`M${i},${TAG.h} H${TAG.w - 8} L${TAG.w},${TAG.h - 8} V${i}`}
            {...line}
            fill={stroke}
            fillOpacity={0.18}
          />
        </>,
      );
    case 'swimlane':
      return svg(
        <>
          <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />
          <line x1={0} x2={w} y1={30} y2={30} {...line} />
        </>,
      );
    case 'umlPackage': {
      const t = Math.min(20, h * 0.25);
      return svg(
        <>
          <rect x={i} y={i} width={Math.min(80, w * 0.4)} height={t} {...s} />
          <rect x={i} y={t} width={w - 2 * i} height={h - t - i} {...s} />
        </>,
      );
    }
    case 'umlComponent':
      return svg(
        <>
          <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />
          <rect x={w - 28} y={8} width={16} height={20} {...line} />
          <rect x={w - 32} y={11} width={8} height={4} {...s} />
          <rect x={w - 32} y={20} width={8} height={4} {...s} />
        </>,
      );
    case 'umlActor':
      return svg(<StickFigure w={w} h={h - Math.min(18, h * 0.2)} stroke={stroke} />);
    case 'divider':
      return svg(<rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />);
    case 'else':
      return svg(<line x1={0} x2={w} y1={i} y2={i} {...line} strokeDasharray="6 4" />);
    case 'lifeline':
      return svg(<LifelineArt w={w} h={h} fill={fill} stroke={stroke} kind={variant} />);
    default:
      return svg(<rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} {...s} />);
  }
}

function StickFigure({
  w,
  h,
  stroke,
  x = 0,
}: {
  w: number;
  h: number;
  stroke: string;
  x?: number;
}) {
  const cx = x + w / 2;
  const r = Math.min(w, h) * 0.16;
  const p = { stroke, strokeWidth: 1.8, fill: 'none', vectorEffect: 'non-scaling-stroke' } as const;
  return (
    <>
      <circle cx={cx} cy={r + 1} r={r} {...p} />
      <line x1={cx} x2={cx} y1={2 * r + 1} y2={h * 0.62} {...p} />
      <line x1={x + w * 0.12} x2={x + w * 0.88} y1={h * 0.38} y2={h * 0.38} {...p} />
      <path d={`M${x + w * 0.15},${h} L${cx},${h * 0.62} L${x + w * 0.85},${h}`} {...p} />
    </>
  );
}

/** 생명선: 머리(종류별 모양) + 아래로 점선 */
function LifelineArt({
  w,
  h,
  fill,
  stroke,
  kind,
}: {
  w: number;
  h: number;
  fill: string;
  stroke: string;
  kind: string;
}) {
  const s = { fill, stroke, strokeWidth: 1.5 } as const;
  const H = LIFELINE_HEAD;
  const cx = w / 2;
  let head: ReactNode;
  switch (kind) {
    case 'actor':
      head = <StickFigure w={28} h={H - 4} stroke={stroke} x={cx - 14} />;
      break;
    case 'database':
      head = (
        <>
          <path d={`M${cx - 18},8 V${H - 8} A18,6 0 0 0 ${cx + 18},${H - 8} V8`} {...s} />
          <ellipse cx={cx} cy={8} rx={18} ry={6} {...s} />
        </>
      );
      break;
    case 'boundary':
      head = (
        <>
          <line x1={cx - 22} x2={cx - 22} y1={8} y2={H - 8} stroke={stroke} strokeWidth={1.5} />
          <line x1={cx - 22} x2={cx - 13} y1={H / 2} y2={H / 2} stroke={stroke} strokeWidth={1.5} />
          <circle cx={cx + 3} cy={H / 2} r={15} {...s} />
        </>
      );
      break;
    case 'control':
      head = (
        <>
          <circle cx={cx} cy={H / 2 + 2} r={15} {...s} />
          <path
            d={`M${cx + 2},${H / 2 - 17} l-6,4 l6,4`}
            fill="none"
            stroke={stroke}
            strokeWidth={1.5}
          />
        </>
      );
      break;
    case 'entity':
      head = (
        <>
          <circle cx={cx} cy={H / 2 - 2} r={15} {...s} />
          <line
            x1={cx - 15}
            x2={cx + 15}
            y1={H / 2 + 15}
            y2={H / 2 + 15}
            stroke={stroke}
            strokeWidth={1.5}
          />
        </>
      );
      break;
    default:
      head = <rect x={0.75} y={0.75} width={w - 1.5} height={H - 1.5} rx={4} {...s} />;
  }
  return (
    <>
      <line x1={cx} x2={cx} y1={H} y2={h} stroke={stroke} strokeWidth={1.5} strokeDasharray="6 5" />
      {head}
    </>
  );
}
