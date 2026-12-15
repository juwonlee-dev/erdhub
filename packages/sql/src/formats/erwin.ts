import type { Cardinality, DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import { build, ENTITY_W, entityHeight, type RawEntity, type RawRelation } from './common.js';
import { escapeXml, findAll, localName, parseXml, type XmlElement } from './xml.js';

/*
 * erwin Data Modeler XML(모델을 XML로 저장한 파일, 루트 <ERwin4>). 네이티브 .erwin은 비공개 바이너리라 읽지 못한다.
 * 쓰는 속성: Entity(Physical_Name·Name·Definition), Attribute(Physical_Data_Type·Null_Option_Type·Type,
 * Parent_Relationship_Ref·Parent_Attribute_Ref로 FK 대응), Relationship(Parent/Child_Entity_Ref·Relationship_Type·Cardinality),
 * 위치는 Drawing_Object_Entity(DO_Reference_Object_Ref·DO_Location)
 */

/** erwin Relationship_Type: 2 식별, 7 비식별 */
const IDENTIFYING = 2;
const NON_IDENTIFYING = 7;
/** erwin Cardinality: -1 0..N, -2 1..N, -3 0..1, 1 정확히 하나 */
export const CARD_CODE: Record<Cardinality, number> = {
  ZERO_OR_ONE_OR_MANY: -1,
  ZERO_OR_MANY: -1,
  ONE_OR_MANY: -2,
  ZERO_OR_ONE: -3,
  ONLY_ONE: 1,
  ONE: 1,
  MANY: -2,
};
export const CODE_CARD: Record<string, Cardinality> = {
  '-1': 'ZERO_OR_MANY',
  '-2': 'ONE_OR_MANY',
  '-3': 'ZERO_OR_ONE',
  '1': 'ONLY_ONE',
};

const ref = (id: string) => `{${id}}+00000000`;

export function exportErwin(data: DiagramData): string {
  const fkOf = new Map<string, { rel: string; parentCol: string }>();
  for (const r of data.relations) {
    for (const m of r.mappings)
      fkOf.set(m.childColumnId, { rel: r.id, parentCol: m.parentColumnId });
  }
  const t = (tag: string, v: string | number) => `<${tag}>${escapeXml(String(v))}</${tag}>`;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ERwin4 xmlns="http://www.ca.com/erwin/data" Format="ERwin4" FormatVersion="1.0">',
    `  <Model id="${ref('model')}" name="ERDHub" ModelType="1072">`,
    '    <Entity_Groups>',
  ];
  for (const e of data.entities) {
    out.push(
      `      <Entity id="${ref(e.id)}" name="${escapeXml(e.name || e.pName)}">`,
      '        <EntityProps>',
      `          ${t('Name', e.name || e.pName)}`,
      `          ${t('Physical_Name', e.pName)}`,
      ...(e.comment ? [`          ${t('Definition', e.comment)}`] : []),
      '        </EntityProps>',
      '        <Attribute_Groups>',
    );
    for (const c of e.columns) {
      const fk = fkOf.get(c.id);
      out.push(
        `          <Attribute id="${ref(c.id)}" name="${escapeXml(c.name || c.pName)}">`,
        '            <AttributeProps>',
        `              ${t('Name', c.name || c.pName)}`,
        `              ${t('Physical_Name', c.pName)}`,
        `              ${t('Physical_Data_Type', c.type)}`,
        `              ${t('Null_Option_Type', c.nullable ? 0 : 1)}`,
        `              ${t('Type', c.pk ? 100 : 0)}`,
        ...(c.comment ? [`              ${t('Definition', c.comment)}`] : []),
        ...(c.default ? [`              ${t('Default_Value', c.default)}`] : []),
        ...(fk
          ? [
              `              ${t('Parent_Relationship_Ref', ref(fk.rel))}`,
              `              ${t('Parent_Attribute_Ref', ref(fk.parentCol))}`,
            ]
          : []),
        '            </AttributeProps>',
        '          </Attribute>',
      );
    }
    out.push('        </Attribute_Groups>', '      </Entity>');
  }
  out.push('    </Entity_Groups>', '    <Relationship_Groups>');
  data.relations.forEach((r, i) => {
    out.push(
      `      <Relationship id="${ref(r.id)}" name="R/${i + 1}">`,
      '        <RelationshipProps>',
      `          ${t('Relationship_Type', r.identifying ? IDENTIFYING : NON_IDENTIFYING)}`,
      `          ${t('Parent_Entity_Ref', ref(r.parentId))}`,
      `          ${t('Child_Entity_Ref', ref(r.childId))}`,
      `          ${t('Cardinality', CARD_CODE[r.cardinality])}`,
      '        </RelationshipProps>',
      '      </Relationship>',
    );
  });
  out.push(
    '    </Relationship_Groups>',
    '    <Subject_Area_Groups>',
    `      <Subject_Area id="${ref('subject')}" name="&lt;Main Subject Area&gt;">`,
    '        <Stored_Display_Groups>',
    `          <Stored_Display id="${ref('display')}" name="Display1">`,
    '            <Drawing_Object_Entity_Groups>',
    ...data.entities.map((e) => {
      const { x, y } = e.position;
      return `              <Drawing_Object_Entity id="${ref(`do-${e.id}`)}"><Drawing_Object_EntityProps>${t('DO_Reference_Object_Ref', ref(e.id))}${t('DO_Location', `(${x},${y},${x + ENTITY_W},${y + entityHeight(e)})`)}</Drawing_Object_EntityProps></Drawing_Object_Entity>`;
    }),
    '            </Drawing_Object_Entity_Groups>',
    '          </Stored_Display>',
    '        </Stored_Display_Groups>',
    '      </Subject_Area>',
    '    </Subject_Area_Groups>',
    '  </Model>',
    '</ERwin4>',
    '',
  );
  return out.join('\n');
}

/** 직접 자식의 *Props 안에서 이름이 맞는 속성 값 */
function prop(el: XmlElement, name: string): string | undefined {
  const props = el.children.find((c) => localName(c).endsWith('Props'));
  const hit = props?.children.find((c) => localName(c) === name);
  return hit?.text.trim() || undefined;
}

export function importErwin(text: string): ImportResult {
  const root = parseXml(text);
  if (!/^ERwin/i.test(localName(root)))
    throw new Error('erwin XML 파일이 아닙니다(루트가 ERwin4가 아님).');
  const warnings: string[] = [];
  const childFk = new Map<string, { child: string; parentAttr: string; col: string }[]>();
  const pkOrder = new Map<string, string[]>(); // 엔티티 id → PK 속성 id 순서
  const raws: RawEntity[] = findAll(root, 'Entity').map((e) => {
    const id = e.attrs.id ?? '';
    const pName = prop(e, 'Physical_Name') ?? e.attrs.name ?? id;
    const name = prop(e, 'Name') ?? e.attrs.name;
    const comment = prop(e, 'Definition') ?? prop(e, 'Comment');
    const columns = findAll(e, 'Attribute').map((a) => {
      const col = prop(a, 'Physical_Name') ?? a.attrs.name ?? '';
      const pk = prop(a, 'Type') === '100';
      if (pk) pkOrder.set(id, [...(pkOrder.get(id) ?? []), a.attrs.id ?? '']);
      const rel = prop(a, 'Parent_Relationship_Ref');
      const parentAttr = prop(a, 'Parent_Attribute_Ref');
      if (rel && parentAttr) {
        childFk.set(rel, [...(childFk.get(rel) ?? []), { child: id, parentAttr, col }]);
      }
      const logical = prop(a, 'Name') ?? a.attrs.name;
      const def = prop(a, 'Default_Value');
      const note = prop(a, 'Definition') ?? prop(a, 'Comment');
      return {
        pName: col,
        ...(logical ? { name: logical } : {}),
        type: prop(a, 'Physical_Data_Type') ?? prop(a, 'Logical_Data_Type') ?? '',
        pk,
        nullable: prop(a, 'Null_Option_Type') !== '1',
        fk: !!rel,
        ...(def ? { default: def } : {}),
        ...(note ? { comment: note } : {}),
      };
    });
    return {
      key: id,
      pName,
      ...(name ? { name } : {}),
      ...(comment ? { comment } : {}),
      columns,
    };
  });

  // 위치: 첫 번째 저장된 화면의 도형
  const byKey = new Map(raws.map((r) => [r.key, r]));
  for (const d of findAll(root, 'Drawing_Object_Entity')) {
    const target = byKey.get(prop(d, 'DO_Reference_Object_Ref') ?? '');
    const nums = (prop(d, 'DO_Location') ?? '').match(/-?\d+(?:\.\d+)?/g)?.map(Number);
    if (target && !target.position && nums && nums.length >= 2) {
      target.position = { x: nums[0]!, y: nums[1]! };
    }
  }

  const rels: RawRelation[] = [];
  for (const r of findAll(root, 'Relationship')) {
    const parent = prop(r, 'Parent_Entity_Ref');
    const child = prop(r, 'Child_Entity_Ref');
    if (!parent || !child) continue;
    const type = Number(prop(r, 'Relationship_Type') ?? prop(r, 'Type'));
    if (type === 4) {
      warnings.push(`[${r.attrs.name ?? r.attrs.id}] 다대다 관계는 가져오지 않았습니다.`);
      continue;
    }
    // FK 속성을 부모 PK 순서대로
    const fks = (childFk.get(r.attrs.id ?? '') ?? []).filter((f) => f.child === child);
    const order = pkOrder.get(parent) ?? [];
    const cols = order.map((pkId) => fks.find((f) => f.parentAttr === pkId)?.col);
    const card = CODE_CARD[prop(r, 'Cardinality') ?? ''];
    rels.push({
      parent,
      child,
      ...(type === IDENTIFYING ? { identifying: true } : type ? { identifying: false } : {}),
      ...(card ? { cardinality: card } : {}),
      ...(cols.length && cols.every(Boolean) ? { childColumns: cols as string[] } : {}),
    });
  }
  if (!raws.length) throw new Error('엔티티를 찾지 못했습니다.');
  return build(raws, rels, warnings);
}
