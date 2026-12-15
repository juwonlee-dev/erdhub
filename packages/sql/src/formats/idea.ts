import type { DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import { build, type RawEntity, type RawRelation } from './common.js';
import { escapeXml, findAll, localName, parseXml } from './xml.js';

/** IDEA 노드 이름: 데이터 소스.스키마.테이블. 데이터 소스가 없으니 erdhub를 쓴다 */
const nodeName = (pName: string) => `erdhub.public.${pName}`;

/**
 * IntelliJ IDEA 데이터베이스 다이어그램(.uml). 이 형식은 테이블 위치와 관계(FK)만 담고
 * 컬럼은 IDE의 데이터 소스에서 읽는다
 */
export function exportIdeaUml(data: DiagramData): string {
  const byId = new Map(data.entities.map((e) => [e.id, e]));
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Diagram>',
    '  <ID>DatabaseTables</ID>',
    '  <OriginalElement />',
    '  <nodes>',
    ...data.entities.map(
      (e) =>
        `    <node x="${e.position.x.toFixed(1)}" y="${e.position.y.toFixed(1)}">${escapeXml(nodeName(e.pName))}</node>`,
    ),
    '  </nodes>',
    '  <notes />',
    '  <edges>',
  ];
  for (const r of data.relations) {
    const p = byId.get(r.parentId)!;
    const c = byId.get(r.childId)!;
    out.push(
      `    <edge source="${escapeXml(nodeName(c.pName))}" target="${escapeXml(nodeName(p.pName))}" relationship="REFERENCES">`,
      '      <point x="0.0" y="0.0" />',
      '      <point x="0.0" y="0.0" />',
      '    </edge>',
    );
  }
  out.push(
    '  </edges>',
    '  <settings layout="Hierarchic" zoom="1.0" showDependencies="false" x="0.0" y="0.0" />',
    '  <SelectedNodes />',
    '  <Categories>',
    '    <Category>Columns</Category>',
    '    <Category>Comments</Category>',
    '    <Category>Key columns</Category>',
    '    <Category>Virtual foreign keys</Category>',
    '  </Categories>',
    '</Diagram>',
    '',
  );
  return out.join('\n');
}

/** 마지막 이름: "uuid.public.member" → member, "com.x.Member" → Member */
const lastPart = (s: string) => s.trim().split('.').pop() || s.trim();

export function importIdeaUml(text: string): ImportResult {
  const root = parseXml(text);
  if (localName(root) !== 'Diagram') throw new Error('IDEA 다이어그램(.uml) 파일이 아닙니다.');
  const warnings = [
    'IDEA .uml에는 컬럼 정보가 없어 테이블 이름·위치만 가져옵니다(같은 이름의 엔티티는 위치만 맞춥니다).',
  ];
  const raws: RawEntity[] = findAll(root, 'node').map((n) => ({
    key: n.text.trim(),
    pName: lastPart(n.text),
    position: { x: Number(n.attrs.x) || 0, y: Number(n.attrs.y) || 0 },
    columns: [],
  }));
  const keys = new Set(raws.map((r) => r.key));
  // 컬럼을 가리키는 끝(…table.column)은 테이블로 올린다
  const tableOf = (s: string) => (keys.has(s) ? s : s.slice(0, s.lastIndexOf('.')));
  const rels: RawRelation[] = findAll(root, 'edge')
    .filter(
      (e) => keys.has(tableOf(e.attrs.source ?? '')) && keys.has(tableOf(e.attrs.target ?? '')),
    )
    .map((e) => ({ parent: tableOf(e.attrs.target!), child: tableOf(e.attrs.source!) }));
  if (!raws.length) throw new Error('노드를 찾지 못했습니다.');
  // 컬럼이 없어 관계는 만들 수 없다(경고만 한 번)
  if (rels.length) warnings.push(`관계 ${rels.length}개는 컬럼 정보가 없어 가져오지 않았습니다.`);
  return build(raws, [], warnings);
}
