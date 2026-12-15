import type { Cardinality, DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import {
  build,
  columnLine,
  ENTITY_W,
  fkColumnIds,
  parseColumnLine,
  ROW_H,
  type RawEntity,
  type RawRelation,
} from './common.js';
import { decodeXml, escapeXml, findAll, localName, parseXml, type XmlElement } from './xml.js';

const CHILD_ARROW: Record<Cardinality, string> = {
  ZERO_OR_ONE_OR_MANY: 'ERzeroToMany',
  ZERO_OR_MANY: 'ERzeroToMany',
  ZERO_OR_ONE: 'ERzeroToOne',
  ONE_OR_MANY: 'ERoneToMany',
  ONLY_ONE: 'ERmandOne',
  MANY: 'ERmany',
  ONE: 'ERone',
};

const TABLE_STYLE =
  'swimlane;fontStyle=1;childLayout=stackLayout;horizontal=1;startSize=26;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;collapsible=1;marginBottom=0;align=center;fontSize=12;fillColor=#eef0fb;';
const ROW_STYLE =
  'text;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;spacingLeft=4;spacingRight=4;overflow=hidden;rotatable=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontSize=12;';

/** 표시 제목: 논리명이 다르면 "member (회원)" */
const titleOf = (e: DiagramData['entities'][number]) =>
  e.name && e.name !== e.pName ? `${e.pName} (${e.name})` : e.pName;

/** draw.io(diagrams.net): 엔티티는 스윔레인 표, 컬럼은 줄, 관계는 ER 화살표(부모 → 자식 컬럼) */
export function exportDrawio(data: DiagramData): string {
  const fks = fkColumnIds(data);
  const out = [
    '<mxfile host="ERDHub" type="device">',
    '  <diagram id="erd" name="ERD">',
    '    <mxGraphModel grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0">',
    '      <root>',
    '        <mxCell id="0"/>',
    '        <mxCell id="1" parent="0"/>',
  ];
  const cellOf = new Map<string, string>();
  data.entities.forEach((e, i) => {
    const id = `t${i}`;
    const h = ROW_H * (e.columns.length + 1);
    out.push(
      `        <mxCell id="${id}" value="${escapeXml(titleOf(e))}" style="${TABLE_STYLE}" vertex="1" parent="1">`,
      `          <mxGeometry x="${e.position.x}" y="${e.position.y}" width="${ENTITY_W}" height="${h}" as="geometry"/>`,
      '        </mxCell>',
    );
    e.columns.forEach((c, k) => {
      const cid = `${id}c${k}`;
      cellOf.set(c.id, cid);
      const style = c.pk ? `${ROW_STYLE}fontStyle=4;` : ROW_STYLE;
      out.push(
        `        <mxCell id="${cid}" value="${escapeXml(columnLine(c, fks.has(c.id)))}" style="${style}" vertex="1" parent="${id}">`,
        `          <mxGeometry y="${ROW_H * (k + 1)}" width="${ENTITY_W}" height="${ROW_H}" as="geometry"/>`,
        '        </mxCell>',
      );
    });
    cellOf.set(e.id, id);
  });
  data.relations.forEach((r, i) => {
    const m = r.mappings[0];
    const source = (m && cellOf.get(m.parentColumnId)) ?? cellOf.get(r.parentId);
    const target = (m && cellOf.get(m.childColumnId)) ?? cellOf.get(r.childId);
    const style = `edgeStyle=entityRelationEdgeStyle;fontSize=12;html=1;startArrow=ERmandOne;startFill=0;endArrow=${CHILD_ARROW[r.cardinality]};endFill=0;${r.identifying ? '' : 'dashed=1;'}`;
    out.push(
      `        <mxCell id="r${i}" style="${style}" edge="1" parent="1" source="${source}" target="${target}">`,
      '          <mxGeometry relative="1" as="geometry"/>',
      '        </mxCell>',
    );
  });
  out.push('      </root>', '    </mxGraphModel>', '  </diagram>', '</mxfile>', '');
  return out.join('\n');
}

interface Cell {
  id: string;
  value: string;
  style: Record<string, string>;
  vertex: boolean;
  edge: boolean;
  parent: string;
  source?: string;
  target?: string;
  x: number;
  y: number;
}

const styleOf = (s: string) =>
  Object.fromEntries(
    s
      .split(';')
      .filter(Boolean)
      .map((kv) => {
        const i = kv.indexOf('=');
        return i === -1 ? [kv, '1'] : [kv.slice(0, i), kv.slice(i + 1)];
      }),
  );

/** html=1 값: 태그를 벗기고 <br>·<div>는 줄바꿈으로 */
const plain = (v: string, html: boolean) =>
  html
    ? decodeXml(
        v
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(div|p|li|tr)>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/g, ' '),
      )
    : v;

/** 압축된 다이어그램(base64 + deflate-raw + URL 인코딩) 풀기 */
async function inflate(b64: string): Promise<string> {
  const bin = Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const text = await new Response(stream).text();
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export async function importDrawio(text: string): Promise<ImportResult> {
  const root = parseXml(text);
  let model: XmlElement | undefined =
    localName(root) === 'mxGraphModel' ? root : findAll(root, 'mxGraphModel')[0];
  if (!model) {
    const diagram = findAll(root, 'diagram')[0];
    if (!diagram?.text.trim()) throw new Error('draw.io 다이어그램을 찾지 못했습니다.');
    model = parseXml(await inflate(diagram.text));
  }
  return fromModel(model);
}

function fromModel(model: XmlElement): ImportResult {
  const warnings: string[] = [];
  const cells = new Map<string, Cell>();
  const add = (el: XmlElement, wrapper?: XmlElement) => {
    const a = el.attrs;
    const id = wrapper?.attrs.id ?? a.id;
    if (!id) return;
    const style = styleOf(a.style ?? '');
    const geo = el.children.find((c) => localName(c) === 'mxGeometry');
    cells.set(id, {
      id,
      value: plain(
        wrapper?.attrs.label ?? a.value ?? '',
        style.html === '1' || /<[a-z]/i.test(a.value ?? ''),
      ),
      style,
      vertex: a.vertex === '1',
      edge: a.edge === '1',
      parent: a.parent ?? '',
      ...(a.source ? { source: a.source } : {}),
      ...(a.target ? { target: a.target } : {}),
      x: Number(geo?.attrs.x ?? 0),
      y: Number(geo?.attrs.y ?? 0),
    });
  };
  for (const el of findAll(model, 'mxCell')) {
    if (localName(el) === 'mxCell') add(el);
  }
  // UserObject·object로 감싼 셀(라벨·id가 바깥에 있다)
  for (const w of [...findAll(model, 'UserObject'), ...findAll(model, 'object')]) {
    const inner = w.children.find((c) => localName(c) === 'mxCell');
    if (inner) add(inner, w);
  }

  const children = new Map<string, Cell[]>();
  for (const c of cells.values()) {
    if (!children.has(c.parent)) children.set(c.parent, []);
    children.get(c.parent)!.push(c);
  }
  // 레이어: 부모가 루트(0)인 셀
  const layers = new Set(
    [...cells.values()]
      .filter((c) => !c.parent || !cells.has(c.parent) || !cells.get(c.parent)!.parent)
      .map((c) => c.id),
  );
  const endpoints = new Set(
    [...cells.values()].filter((c) => c.edge).flatMap((c) => [c.source, c.target]),
  );
  const entityOf = new Map<string, string>(); // 셀 id → 엔티티 셀 id
  const columnOf = new Map<string, string>(); // 셀 id → 컬럼 물리명
  const raws: RawEntity[] = [];
  for (const c of cells.values()) {
    if (!c.vertex || !layers.has(c.parent) || layers.has(c.id)) continue;
    const kids = (children.get(c.id) ?? [])
      .filter((k) => k.vertex)
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const isTable =
      'swimlane' in c.style || c.style.shape === 'table' || c.style.childLayout !== undefined;
    if (!isTable && !kids.length && !endpoints.has(c.id)) continue;
    const lines = c.value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const [titleLine = c.id, ...rest] = lines;
    const title = /^(\S+) \((.+)\)$/.exec(titleLine);
    const e: RawEntity = {
      key: c.id,
      pName: title ? title[1]! : titleLine,
      ...(title ? { name: title[2]! } : {}),
      position: { x: c.x, y: c.y },
      columns: [],
    };
    entityOf.set(c.id, c.id);
    const rows = kids.length
      ? kids.map((k) => {
          // 표(shape=table)의 줄은 칸들(PK | id int)로 이루어진다
          const cellsInRow = (children.get(k.id) ?? []).sort((a, b) => a.x - b.x);
          return {
            id: k.id,
            text: cellsInRow.length ? cellsInRow.map((x) => x.value).join(' ') : k.value,
            sub: cellsInRow,
          };
        })
      : rest.map((text, k) => ({ id: `${c.id}#${k}`, text, sub: [] as Cell[] }));
    for (const row of rows) {
      const cols = row.text
        .split('\n')
        .map(parseColumnLine)
        .filter((c) => c !== null);
      for (const col of cols) {
        e.columns.push(col);
        // 한 칸에 여러 컬럼이면 어느 컬럼에 이은 것인지 알 수 없다(이름으로 맞춘다)
        if (cols.length === 1) columnOf.set(row.id, col.pName);
        entityOf.set(row.id, c.id);
        for (const s of row.sub) {
          columnOf.set(s.id, col.pName);
          entityOf.set(s.id, c.id);
        }
      }
    }
    raws.push(e);
  }

  const rels: RawRelation[] = [];
  for (const c of cells.values()) {
    if (!c.edge || !c.source || !c.target) continue;
    const s = entityOf.get(c.source);
    const t = entityOf.get(c.target);
    if (!s || !t) continue;
    const start = arrow(c.style.startArrow);
    const end = arrow(c.style.endArrow);
    const targetIsChild = end?.many || (!start?.many && end !== null);
    const childCell = targetIsChild ? c.target : c.source;
    const col = columnOf.get(childCell);
    const childEnd = targetIsChild ? end : start;
    rels.push({
      parent: targetIsChild ? s : t,
      child: targetIsChild ? t : s,
      ...(c.style.dashed === '1' ? { identifying: false } : {}),
      ...(childEnd?.c ? { cardinality: childEnd.c } : {}),
      ...(col ? { childColumns: [col] } : {}),
    });
  }
  if (!raws.length) throw new Error('표(엔티티)를 찾지 못했습니다.');
  return build(raws, rels, warnings);
}

function arrow(name: string | undefined): { many: boolean; c?: Cardinality } | null {
  if (!name || !name.startsWith('ER')) return null;
  const n = name.slice(2).toLowerCase();
  if (n.includes('many')) {
    return {
      many: true,
      c: n.startsWith('zero') ? 'ZERO_OR_MANY' : n.startsWith('one') ? 'ONE_OR_MANY' : 'MANY',
    };
  }
  return {
    many: false,
    c: n.startsWith('zero') ? 'ZERO_OR_ONE' : n === 'mandone' ? 'ONLY_ONE' : 'ONE',
  };
}
