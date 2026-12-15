import { shapeSpec, type MemoData, type ShapeType } from '@erdhub/domain';

/** 생명선 머리 높이(메시지는 이 아래부터) */
export const LIFELINE_HEAD = 44;
/** 프레임 왼쪽 위 태그 크기 */
const TAG_W = 56;
const TAG_H = 22;

/** 연결선이 붙는 바깥 모양 */
export type Outline = 'rect' | 'ellipse' | 'diamond';
export function outlineOf(shape: ShapeType): Outline {
  switch (shape) {
    case 'ellipse':
    case 'umlUseCase':
    case 'umlInitial':
    case 'umlFinal':
    case 'cloud':
      return 'ellipse';
    case 'diamond':
    case 'decision':
      return 'diamond';
    default:
      return 'rect';
  }
}

/** 글자 자리(도형 안에서 글자를 놓을 영역과 정렬) */
export function textBox(
  shape: ShapeType,
  w: number,
  h: number,
  variant: string,
): { x: number; y: number; w: number; h: number; align: 'center' | 'top' | 'bottom' | 'left' } {
  switch (shape) {
    case 'lifeline':
      return variant && variant !== 'participant'
        ? { x: -20, y: LIFELINE_HEAD, w: w + 40, h: 20, align: 'top' }
        : { x: 4, y: 0, w: w - 8, h: LIFELINE_HEAD, align: 'center' };
    case 'frame':
    case 'fragment':
      return { x: TAG_W + 8, y: 3, w: w - TAG_W - 12, h: Math.max(18, h - 6), align: 'left' };
    case 'ref':
      return { x: 8, y: TAG_H, w: w - 16, h: h - TAG_H - 4, align: 'center' };
    case 'swimlane':
      return { x: 8, y: 0, w: w - 16, h: 30, align: 'center' };
    case 'umlPackage':
      return { x: 8, y: 20, w: w - 16, h: h - 24, align: 'center' };
    case 'umlActor':
      return { x: -30, y: h - 18, w: w + 60, h: 18, align: 'top' };
    case 'else':
      return { x: 8, y: 2, w: w - 16, h: h - 2, align: 'left' };
    case 'cylinder':
      return { x: 4, y: h * 0.2, w: w - 8, h: h * 0.75, align: 'center' };
    case 'cube': {
      const k = Math.min(w, h) * 0.2;
      return { x: 4, y: k, w: w - k - 8, h: h - k, align: 'center' };
    }
    case 'callout':
      return { x: 6, y: 4, w: w - 12, h: h * 0.75 - 8, align: 'center' };
    case 'diamond':
    case 'decision':
      return { x: w * 0.18, y: h * 0.18, w: w * 0.64, h: h * 0.64, align: 'center' };
    case 'umlClass':
    case 'umlInterface':
      return { x: 0, y: 0, w, h, align: 'top' };
    case 'umlComponent':
      return { x: 8, y: 4, w: w - 44, h: h - 8, align: 'center' };
    default:
      return { x: 6, y: 4, w: w - 12, h: h - 8, align: 'center' };
  }
}

/** 프레임 태그 글자 */
export function tagText(shape: ShapeType, variant: string): string | null {
  if (shape === 'ref') return 'ref';
  if (shape === 'fragment') return variant || 'alt';
  if (shape === 'frame') return variant || null;
  return null;
}
export const TAG = { w: TAG_W, h: TAG_H };

/** 채우기에 맞춘 글자색(투명하면 테마 글자색) */
export function autoTextColor(fill: string): string {
  const rgb = parseColor(fill);
  if (!rgb || rgb[3] < 0.35) return 'var(--text)';
  const [r, g, b] = rgb.map((v, k) => (k < 3 ? v / 255 : v)) as [number, number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.55 ? '#1b1b1b' : '#ffffff';
}

export function parseColor(c: string): [number, number, number, number] | null {
  const v = c.trim().toLowerCase();
  if (v === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/.exec(v);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(v);
  if (rgb) {
    const p = rgb[1]!.split(',').map((x) => parseFloat(x));
    return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
  }
  return null;
}

/** 채우기 색을 바꿀 때 테두리 색(밝으면 어둡게, 어두우면 밝게 35% 섞기) */
function borderFor(fill: string): string {
  const c = parseColor(fill);
  if (!c) return fill;
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const to = lum > 0.38 ? 0 : 255;
  const mix = (v: number) => Math.round(v + (to - v) * 0.35);
  return `#${[mix(c[0]), mix(c[1]), mix(c[2])].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** 프레임류는 반투명 채우기 + 선택한 색의 테두리 */
export function colorPatch(m: MemoData, color: string) {
  if (shapeSpec(m.shape).frame) {
    const c = parseColor(color)!;
    return { color: `rgba(${c[0]},${c[1]},${c[2]},0.14)`, stroke: color };
  }
  if (m.shape === 'text' || m.shape === 'bracket' || m.shape === 'brace' || m.shape === 'else')
    return { stroke: color, textColor: '' };
  return { color, stroke: borderFor(color) };
}
