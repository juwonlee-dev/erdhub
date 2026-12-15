import type { DiagramMeta, DomainData } from '@erdhub/domain';
import { createContext, use } from 'react';
import type { CellField } from './ui';

/** 엔티티 노드가 공통으로 쓰는 값. 자주 바뀌지 않아 노드 전체를 다시 그리는 일이 드물다 */
export interface MetaValue {
  meta: DiagramMeta;
  domains: DomainData[];
  domainById: Map<string, DomainData>;
  fields: CellField[];
  readOnly: boolean;
}

export const MetaContext = createContext<MetaValue | null>(null);

export function useMeta(): MetaValue {
  const v = use(MetaContext);
  if (!v) throw new Error('MetaContext 밖에서 useMeta를 호출했습니다.');
  return v;
}

/** 보기 모드·표시 설정에 따른 셀 순서(좌→우) */
export function visibleFields(meta: DiagramMeta): CellField[] {
  const f: CellField[] = [];
  if (meta.viewMode !== 'P') f.push('name');
  if (meta.viewMode !== 'L') f.push('pName');
  if (meta.display.domain) f.push('domain');
  if (meta.display.type) f.push('type');
  if (meta.display.nullable) f.push('nullable');
  if (meta.display.default) f.push('default');
  if (meta.display.comment) f.push('comment');
  return f;
}

export type Move = 'right' | 'left' | 'up' | 'down';

/** 셀 이동 목적지. 'new'는 마지막 행 아래에 새 컬럼을 만들어 이동 */
export function nextCell(
  rows: number,
  cols: number,
  row: number,
  col: number,
  move: Move,
): { row: number; col: number } | 'new' | null {
  switch (move) {
    case 'right':
      if (col + 1 < cols) return { row, col: col + 1 };
      return row + 1 < rows ? { row: row + 1, col: 0 } : 'new';
    case 'left':
      if (col > 0) return { row, col: col - 1 };
      return row > 0 ? { row: row - 1, col: cols - 1 } : null;
    case 'down':
      return row + 1 < rows ? { row: row + 1, col } : 'new';
    case 'up':
      return row > 0 ? { row: row - 1, col } : null;
  }
}
