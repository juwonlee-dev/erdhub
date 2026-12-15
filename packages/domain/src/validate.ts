import type * as Y from 'yjs';
import { toPlain } from './doc.js';
import type { DiagramData } from './types.js';

export type DiagnosticCode =
  | 'ENTITY_PNAME_EMPTY'
  | 'ENTITY_PNAME_DUPLICATE'
  | 'COLUMN_PNAME_EMPTY'
  | 'COLUMN_PNAME_DUPLICATE'
  | 'COLUMN_TYPE_EMPTY'
  | 'DOMAIN_TYPE_MISMATCH'
  | 'RELATION_DANGLING';

export interface Diagnostic {
  code: DiagnosticCode;
  severity: 'error' | 'warning';
  message: string;
  entityId?: string;
  columnId?: string;
  relationId?: string;
}

/**
 * 문서 상태 점검. 공개 연산은 규칙 위반을 막지만, 셀을 직접 타이핑(Y.Text)하거나
 * 여러 사람이 동시에 편집한 결과는 규칙을 어길 수 있으므로 UI가 이 결과를 경고로 표시한다.
 */
export function validate(input: Y.Doc | DiagramData): Diagnostic[] {
  const data = 'entities' in input ? input : toPlain(input);
  const out: Diagnostic[] = [];
  const domains = new Map(data.domains.map((d) => [d.id, d]));

  const byPName = new Map<string, string[]>();
  for (const e of data.entities) {
    const key = e.pName.trim().toLowerCase();
    if (!key) {
      out.push({
        code: 'ENTITY_PNAME_EMPTY',
        severity: 'error',
        message: `엔티티 [${e.name}]의 물리명이 비어 있습니다.`,
        entityId: e.id,
      });
    } else byPName.set(key, [...(byPName.get(key) ?? []), e.id]);

    const colByPName = new Map<string, string[]>();
    for (const c of e.columns) {
      const ck = c.pName.trim().toLowerCase();
      const where = { entityId: e.id, columnId: c.id };
      if (!ck) {
        out.push({
          code: 'COLUMN_PNAME_EMPTY',
          severity: 'error',
          message: `[${e.pName}]의 컬럼 물리명이 비어 있습니다.`,
          ...where,
        });
      } else colByPName.set(ck, [...(colByPName.get(ck) ?? []), c.id]);
      if (!c.type.trim()) {
        out.push({
          code: 'COLUMN_TYPE_EMPTY',
          severity: 'warning',
          message: `[${e.pName}.${c.pName}]의 데이터 타입이 비어 있습니다.`,
          ...where,
        });
      }
      const dom = c.domainId ? domains.get(c.domainId) : undefined;
      if (dom && dom.type !== c.type) {
        out.push({
          code: 'DOMAIN_TYPE_MISMATCH',
          severity: 'warning',
          message: `[${e.pName}.${c.pName}]의 타입이 도메인 [${dom.name}](${dom.type})과 다릅니다.`,
          ...where,
        });
      }
    }
    for (const [pName, ids] of colByPName) {
      if (ids.length < 2) continue;
      for (const id of ids) {
        out.push({
          code: 'COLUMN_PNAME_DUPLICATE',
          severity: 'error',
          message: `[${e.pName}]에 물리명 [${pName}] 컬럼이 여러 개입니다.`,
          entityId: e.id,
          columnId: id,
        });
      }
    }
  }
  for (const [pName, ids] of byPName) {
    if (ids.length < 2) continue;
    for (const id of ids) {
      out.push({
        code: 'ENTITY_PNAME_DUPLICATE',
        severity: 'error',
        message: `물리명 [${pName}] 엔티티가 여러 개입니다.`,
        entityId: id,
      });
    }
  }

  const columns = new Map(data.entities.map((e) => [e.id, new Set(e.columns.map((c) => c.id))]));
  for (const r of data.relations) {
    const p = columns.get(r.parentId);
    const c = columns.get(r.childId);
    const ok =
      p &&
      c &&
      r.mappings.length > 0 &&
      r.mappings.every((m) => p.has(m.parentColumnId) && c.has(m.childColumnId));
    if (!ok) {
      out.push({
        code: 'RELATION_DANGLING',
        severity: 'error',
        message: '연결이 끊긴 관계가 있습니다.',
        relationId: r.id,
      });
    }
  }
  return out;
}
