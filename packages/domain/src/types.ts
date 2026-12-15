import type { ShapeType } from './shapes.js';

/** 자식(FK 보유) 쪽 카디널리티. 부모 쪽은 항상 ONE (IE 표기) */
export const CARDINALITIES = [
  'ZERO_OR_ONE_OR_MANY',
  'ZERO_OR_MANY',
  'ZERO_OR_ONE',
  'ONE_OR_MANY',
  'ONLY_ONE',
  'MANY',
  'ONE',
] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

export interface Position {
  x: number;
  y: number;
}

/** Y.Doc 내용을 평범한 객체로 꺼낸 형태. 스냅샷 JSON·Export·MCP 응답이 이 형태를 쓴다 */
export interface ColumnData {
  id: string;
  name: string;
  pName: string;
  domainId: string | null;
  type: string;
  nullable: boolean;
  default: string;
  comment: string;
  pk: boolean;
  unique: boolean;
  autoIncrement: boolean;
  /** 엔티티 안 표시 순서 키(fractional index). 같으면 id로 정렬 */
  order: string;
}

export interface EntityData {
  id: string;
  name: string;
  pName: string;
  comment: string;
  /** 팔레트 이름(예: 'default', 'blue', 'teal-deep'). 테마별 실제 색은 UI가 결정 */
  color: string;
  position: Position;
  /** 표시 순서: PK 먼저, 각 묶음 안에서는 order 순 */
  columns: ColumnData[];
  indexes: IndexData[];
}

/** 이름은 다이어그램 전체에서 유일(PostgreSQL·Oracle은 스키마 단위라서) */
export interface IndexData {
  id: string;
  name: string;
  unique: boolean;
  /** 같은 엔티티의 컬럼 id, 인덱스 키 순서 */
  columnIds: string[];
}

export interface ColumnMapping {
  parentColumnId: string;
  childColumnId: string;
}

export interface RelationData {
  id: string;
  parentId: string;
  childId: string;
  identifying: boolean;
  cardinality: Cardinality;
  mappings: ColumnMapping[];
}

export interface DomainData {
  id: string;
  name: string;
  type: string;
  default: string;
}

/**
 * 캔버스 메모·도형. shape가 'memo'면 메모(색은 팔레트 이름, UI가 테마별 실제 색을 정함),
 * 그 밖에는 도형(색은 CSS 색).
 */
export interface MemoData {
  id: string;
  shape: ShapeType;
  content: string;
  color: string;
  /** 테두리 색(메모는 쓰지 않음) */
  stroke: string;
  /** 글자색. 비어 있으면 채우기 색에 맞춰 자동 */
  textColor: string;
  fontSize: number;
  /** 회전 각도(도) */
  rotation: number;
  /** 도형별 종류: 프래그먼트 태그(alt·loop…), 생명선 머리 모양(actor·database…) */
  variant: string;
  position: Position;
  width: number;
  height: number;
}

export interface DiagramData {
  entities: EntityData[];
  relations: RelationData[];
  domains: DomainData[];
}
