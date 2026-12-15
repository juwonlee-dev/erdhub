import type { EntityData, MemoData } from '@erdhub/domain';

/** 엔티티 색(기본 10색). 'default'는 테마의 기본 머리글 색 */
export const ENTITY_COLORS: Record<string, string | null> = {
  default: null,
  blue: '0 106 178',
  cyan: '0 150 160',
  green: '0 150 90',
  yellow: '150 140 0',
  orange: '196 120 0',
  brown: '160 72 20',
  red: '190 40 30',
  magenta: '178 0 120',
  purple: '123 40 178',
};

/** 메모 색(도형 색의 밝은 톤) */
export const MEMO_COLORS: Record<string, string> = {
  yellow: '#f0e1a8',
  orange: '#f0caa8',
  red: '#f0ada8',
  pink: '#f0a8cc',
  purple: '#caa8f0',
  blue: '#a8c6f0',
  teal: '#a8f0ea',
  green: '#a8f0ba',
  gray: '#e4e7ec',
};

const HEX = /^#[0-9a-f]{6}$/i;

/** 밝은 배경이면 어두운 글자(AI가 #rrggbb로 칠한 색) */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 160 ? '#1f2937' : '#fff';
};

export const entityHeadStyle = (color: string) => {
  if (HEX.test(color)) return { background: color, color: inkOn(color) };
  const rgb = ENTITY_COLORS[color];
  return rgb ? { background: `rgb(${rgb})`, color: '#fff' } : undefined;
};

export const memoColor = (color: string) =>
  HEX.test(color) ? color : (MEMO_COLORS[color] ?? MEMO_COLORS.yellow!);

/** 미니맵·목록 미리보기에서 노드를 칠할 색 */
export function minimapColor(n: { type?: string | undefined; data: unknown }): string {
  if (n.type === 'shape') {
    const m = (n.data as { memo: MemoData }).memo;
    return m.color === 'transparent' ? '#888888' : m.color;
  }
  if (n.type === 'memo') return memoColor((n.data as { memo: MemoData }).memo.color);
  return (
    entityHeadStyle((n.data as { entity: EntityData }).entity.color)?.background ??
    'var(--minimap-entity)'
  );
}

/** 도형·연결선 색(4톤 × 8색 + 회색 4단계) */
export const SHAPE_PALETTE: string[] = [
  '#f0ada8',
  '#f0caa8',
  '#f0e1a8',
  '#a8f0ba',
  '#a8f0ea',
  '#a8c6f0',
  '#caa8f0',
  '#f0a8cc',
  '#ffffff',
  '#dd685f',
  '#dd9a5f',
  '#ddc45f',
  '#5fdd7f',
  '#5fddd3',
  '#5f94dd',
  '#9a5fdd',
  '#dd5f9e',
  '#c8c8c8',
  '#c32d22',
  '#c36d22',
  '#c3a322',
  '#22c34b',
  '#22c3b6',
  '#2265c3',
  '#6d22c3',
  '#c32273',
  '#7d7d7d',
  '#761f19',
  '#764419',
  '#766319',
  '#197630',
  '#19766e',
  '#194076',
  '#441976',
  '#761947',
  '#3a3a3a',
];
