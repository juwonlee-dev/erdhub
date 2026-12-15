import type * as Y from 'yjs';

/** L: 논리명, P: 물리명, LP: 둘 다(기본값) */
export type ViewMode = 'L' | 'P' | 'LP';
export const VIEW_MODES: ViewMode[] = ['LP', 'L', 'P'];

/** 엔티티 표에 보일 컬럼 속성. 이름(논리·물리)은 보기 모드가 정한다 */
export interface DisplayOptions {
  domain: boolean;
  type: boolean;
  nullable: boolean;
  default: boolean;
  comment: boolean;
}

export interface DiagramMeta {
  viewMode: ViewMode;
  display: DisplayOptions;
  /** 대상 DB(@erdhub/sql의 Dialect 값). 타입 자동완성·Export 기본값에 쓴다 */
  dialect: string;
  /** 잠금: 권한과 별개로 소유자·편집자의 실수 편집을 막는다(§2.5) */
  locked: boolean;
}

/** 새 다이어그램 기본값: 도메인·타입만 표시 */
export const DEFAULT_META: DiagramMeta = {
  viewMode: 'LP',
  display: { domain: true, type: true, nullable: false, default: false, comment: false },
  dialect: 'mysql',
  locked: false,
};

/** 설정 변경은 Undo 대상이 아니다(DomainOrigin이 아닌 origin으로 기록) */
export const META_ORIGIN = 'meta';

export const metaOf = (doc: Y.Doc) => doc.getMap<unknown>('meta');

export function readMeta(doc: Y.Doc): DiagramMeta {
  const m = metaOf(doc);
  return {
    viewMode: (m.get('viewMode') as ViewMode | undefined) ?? DEFAULT_META.viewMode,
    display: {
      ...DEFAULT_META.display,
      ...(m.get('display') as Partial<DisplayOptions> | undefined),
    },
    dialect: (m.get('dialect') as string | undefined) ?? DEFAULT_META.dialect,
    locked: m.get('locked') === true,
  };
}

export function updateMeta(doc: Y.Doc, patch: Partial<DiagramMeta>): void {
  const m = metaOf(doc);
  doc.transact(() => {
    if (patch.viewMode !== undefined) m.set('viewMode', patch.viewMode);
    if (patch.display !== undefined)
      m.set('display', { ...readMeta(doc).display, ...patch.display });
    if (patch.dialect !== undefined) m.set('dialect', patch.dialect);
    if (patch.locked !== undefined) m.set('locked', patch.locked);
  }, META_ORIGIN);
}
