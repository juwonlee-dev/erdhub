import type { Cardinality, DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import {
  build,
  columnLine,
  ENTITY_W,
  entityHeight,
  fkColumnIds,
  parseColumnLine,
  type RawEntity,
  type RawRelation,
} from './common.js';
import { escapeXml, find, findAll, localName, parseXml, type XmlElement } from './xml.js';

const CHILD_ARROW: Record<Cardinality, string> = {
  ZERO_OR_ONE_OR_MANY: 'crows_foot_many_optional',
  ZERO_OR_MANY: 'crows_foot_many_optional',
  ZERO_OR_ONE: 'crows_foot_one_optional',
  ONE_OR_MANY: 'crows_foot_many_mandatory',
  ONLY_ONE: 'crows_foot_one_mandatory',
  MANY: 'crows_foot_many',
  ONE: 'crows_foot_one',
};

/** yEd GraphML: 엔티티는 yEd의 ER "big_entity" 노드(이름 라벨 + 속성 라벨), 관계는 크로우풋 화살표 */
export function exportGraphml(data: DiagramData): string {
  const fks = fkColumnIds(data);
  const ids = new Map(data.entities.map((e, i) => [e.id, `n${i}`]));
  const out = [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:y="http://www.yworks.com/xml/graphml" xmlns:yed="http://www.yworks.com/xml/yed/3">',
    '  <key for="node" id="d6" yfiles.type="nodegraphics"/>',
    '  <key for="edge" id="d10" yfiles.type="edgegraphics"/>',
    '  <graph edgedefault="directed" id="G">',
  ];
  for (const e of data.entities) {
    const title = e.name && e.name !== e.pName ? `${e.pName}\n${e.name}` : e.pName;
    const attrs = e.columns.map((c) => columnLine(c, fks.has(c.id))).join('\n');
    out.push(
      `    <node id="${ids.get(e.id)}">`,
      '      <data key="d6">',
      '        <y:GenericNode configuration="com.yworks.entityRelationship.big_entity">',
      `          <y:Geometry height="${entityHeight(e)}" width="${ENTITY_W}" x="${e.position.x}" y="${e.position.y}"/>`,
      '          <y:Fill color="#E8EEF7" color2="#B7C9E3" transparent="false"/>',
      '          <y:BorderStyle color="#000000" type="line" width="1.0"/>',
      `          <y:NodeLabel alignment="center" autoSizePolicy="content" backgroundColor="#B7C9E3" configuration="com.yworks.entityRelationship.label.name" fontFamily="Dialog" fontSize="12" fontStyle="bold" hasLineColor="false" modelName="internal" modelPosition="t" textColor="#000000" visible="true">${escapeXml(title)}</y:NodeLabel>`,
      `          <y:NodeLabel alignment="left" autoSizePolicy="content" configuration="com.yworks.entityRelationship.label.attributes" fontFamily="Dialog" fontSize="12" fontStyle="plain" hasBackgroundColor="false" hasLineColor="false" modelName="custom" textColor="#000000" visible="true">${escapeXml(attrs)}<y:LabelModel><y:ErdAttributesNodeLabelModel/></y:LabelModel><y:ModelParameter><y:ErdAttributesNodeLabelModelParameter/></y:ModelParameter></y:NodeLabel>`,
      '        </y:GenericNode>',
      '      </data>',
      '    </node>',
    );
  }
  data.relations.forEach((r, i) => {
    out.push(
      `    <edge id="e${i}" source="${ids.get(r.parentId)}" target="${ids.get(r.childId)}">`,
      '      <data key="d10">',
      '        <y:PolyLineEdge>',
      `          <y:LineStyle color="#000000" type="${r.identifying ? 'line' : 'dashed'}" width="1.0"/>`,
      `          <y:Arrows source="crows_foot_one_mandatory" target="${CHILD_ARROW[r.cardinality]}"/>`,
      '          <y:BendStyle smoothed="false"/>',
      '        </y:PolyLineEdge>',
      '      </data>',
      '    </edge>',
    );
  });
  out.push('  </graph>', '</graphml>', '');
  return out.join('\n');
}

export function arrowOf(name: string | undefined): { many: boolean; c?: Cardinality } | null {
  if (!name || name === 'none') return null;
  const s = name.toLowerCase();
  if (!s.includes('crows_foot')) return null;
  const opt = s.includes('optional');
  const mand = s.includes('mandatory');
  if (s.includes('many')) {
    return { many: true, c: opt ? 'ZERO_OR_MANY' : mand ? 'ONE_OR_MANY' : 'MANY' };
  }
  return { many: false, c: opt ? 'ZERO_OR_ONE' : mand ? 'ONLY_ONE' : 'ONE' };
}

export function importGraphml(text: string): ImportResult {
  const warnings: string[] = [];
  const root = parseXml(text);
  if (localName(root) !== 'graphml') throw new Error('GraphML 파일이 아닙니다.');
  const raws: RawEntity[] = [];
  for (const node of findAll(root, 'node')) {
    // 그룹 노드(안에 graph가 있음)는 건너뛴다
    if (node.children.some((c) => localName(c) === 'graph')) continue;
    const id = node.attrs.id ?? `n${raws.length}`;
    const labels = findAll(node, 'NodeLabel');
    const ownText = (el: XmlElement) => el.text.replace(/\r/g, '');
    const attrLabel = labels.find((l) => (l.attrs.configuration ?? '').includes('attributes'));
    const nameLabel =
      labels.find((l) => (l.attrs.configuration ?? '').includes('label.name')) ??
      labels.find((l) => l !== attrLabel);
    const nameLines = (nameLabel ? ownText(nameLabel) : id)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    // 속성 라벨이 없으면 이름 라벨의 둘째 줄부터를 컬럼으로 본다
    const [title = id, ...rest] = nameLines;
    const colLines = attrLabel ? ownText(attrLabel).split('\n') : rest;
    const second = attrLabel ? rest[0] : undefined;
    const geo = find(node, 'Geometry');
    const columns = colLines.map(parseColumnLine).filter((c) => c !== null);
    raws.push({
      key: id,
      pName: title,
      ...(second ? { name: second } : {}),
      columns,
      ...(geo ? { position: { x: Number(geo.attrs.x) || 0, y: Number(geo.attrs.y) || 0 } } : {}),
    });
  }
  const rels: RawRelation[] = [];
  for (const edge of findAll(root, 'edge')) {
    const s = edge.attrs.source;
    const t = edge.attrs.target;
    if (!s || !t) continue;
    const arrows = find(edge, 'Arrows');
    const src = arrowOf(arrows?.attrs.source);
    const tgt = arrowOf(arrows?.attrs.target);
    const targetIsChild = tgt?.many || (!src?.many && tgt !== null);
    const end = targetIsChild ? tgt : src;
    const line = find(edge, 'LineStyle')?.attrs.type;
    rels.push({
      parent: targetIsChild ? s : t,
      child: targetIsChild ? t : s,
      ...(line && line !== 'line' ? { identifying: false } : {}),
      ...(end?.c ? { cardinality: end.c } : {}),
    });
  }
  if (!raws.length) throw new Error('노드를 찾지 못했습니다.');
  return build(raws, rels, warnings);
}
