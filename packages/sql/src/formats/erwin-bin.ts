import type { DiagramData, EntityData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import { build, ENTITY_W, entityHeight, ROW_H, type RawColumn, type RawEntity } from './common.js';
import { CARD_CODE, CODE_CARD } from './erwin.js';
import { ERWIN_TEMPLATE } from './erwin-template.js';

/*
 * erwin Data Modeler 네이티브 .erwin(비공개 바이너리). 샘플 파일을 분석해 알아낸 구조만 쓴다.
 * 파일 = 구역 여러 개("GDM" 머리 + 객체 목록 + 꼬리). 첫 구역이 모델 객체, 둘째는 생성 옵션.
 * 토큰: ff 문자열(u32 길이), f4 1바이트, f6·f8 u32, f7 20바이트, fb u16 뒤에 값이 올 수 있다.
 * 객체: f6 클래스, f6 id, f6 부모 id, f6 속성 수, 속성마다 f6 속성 id + fb 00 00 <타입> <플래그 u16> <값>.
 * 글자는 CP949.
 */

const C = {
  model: 0x40200002,
  entity: 0x40200003,
  attribute: 0x40200005,
  domain: 0x40200007,
  keyGroup: 0x40200009,
  keyMember: 0x4020000a,
  subjectArea: 0x40200026,
  display: 0x40200027,
  relationship: 0x40200028,
  drawEntity: 0x40200064,
  drawRelationship: 0x40200065,
};
const P = {
  definition: 0x4000012d,
  name: 0x4000012e,
  guid: 0x40000130,
  type: 0x40202712,
  keyGroupType: 0x4020272c,
  keyGroupRel: 0x40202735,
  memberAttr: 0x40202739,
  memberSort: 0x4020273a,
  logicalType: 0x402027f1,
  nullOption: 0x40202766,
  parentAttr: 0x402027b0,
  parentRel: 0x402027b1,
  comment: 0x402027bc,
  cardinality: 0x402027c7,
  parentKey: 0x402027cd,
  physicalName: 0x402027d8,
  physicalType: 0x40202760,
  domain: 0x402028ec,
  saEntities: 0x402028e3,
  saRelationships: 0x402028e4,
  drawOf: 0x402029ff,
  relParent: 0x40202a23,
  relChild: 0x40202a24,
  drawings: 0x40202bcc,
  attrOrder: 0x40202bd5,
  center: 0x40202c1b,
};
/** 식별 관계 2, 비식별 7. 속성 타입 0 = PK, 100 = 일반 */
const IDENTIFYING = 2;
const NON_IDENTIFYING = 7;
/** erwin 좌표(가운데)와 ERDHub 좌표(왼쪽 위)의 배율. erwin 한 줄은 약 17px, ERDHub는 26px */
const SX = 1.2;
const SY = ROW_H / 17;

interface Obj {
  cls: number;
  id: number;
  parent: number;
  /** 속성 id와 값 바이트(fb부터 값 끝까지) */
  props: [number, Uint8Array][];
}
interface Section {
  head: Uint8Array;
  objs: Obj[];
  tail: Uint8Array;
}

const MAGIC = [0xff, 0x03, 0x00, 0x00, 0x00, 0x47, 0x44, 0x4d];
export const isErwinBinary = (b: Uint8Array) => MAGIC.every((x, i) => b[i] === x);

/** 값 타입별 크기. 2·4는 길이가 붙고, 0x40 비트가 있으면 배열 */
const SIZE: Record<number, number> = { 0: 0, 1: 4, 3: 20, 5: 16, 6: 1, 7: 8, 8: 16, 11: 4, 12: 8 };
const TAGS = new Set([0xf4, 0xf6, 0xf7, 0xf8, 0xfb, 0xff]);

interface Token {
  at: number;
  end: number;
  kind: 'S' | 'B' | 'I' | 'G' | 'V' | 'W';
  n: number;
}

function lex(d: Uint8Array): Token[] {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u32 = (i: number) => dv.getUint32(i, true);
  const elem = (t: number, q: number) => {
    const size = SIZE[t];
    if (size !== undefined) return q + size;
    if (t === 2) {
      const len = u32(q);
      return q + 4 + len + (len ? 1 : 0);
    }
    if (t === 4) return q + 4 + u32(q);
    throw new Error(`알 수 없는 값 타입 ${t} (${q})`);
  };
  const out: Token[] = [];
  let p = 0;
  while (p < d.length) {
    const b = d[p]!;
    const at = p;
    let kind: Token['kind'];
    let n = 0;
    if (b === 0xff) {
      kind = 'S';
      n = u32(p + 1);
      p += 5 + n;
    } else if (b === 0xf4) {
      kind = 'B';
      p += 2;
    } else if (b === 0xf6 || b === 0xf8) {
      kind = 'I';
      n = u32(p + 1);
      p += 5;
    } else if (b === 0xf7) {
      kind = 'G';
      p += 21;
    } else if (b === 0xfb) {
      n = dv.getUint16(p + 1, true);
      p += 3;
      if (p < d.length && !TAGS.has(d[p]!)) {
        kind = 'V';
        const t = d[p]!;
        let q = p + 3;
        if (t & 0x40) {
          const count = u32(q);
          q += 4;
          for (let k = 0; k < count; k++) q = elem(t & 0x3f, q);
        } else q = elem(t, q);
        p = q;
      } else kind = 'W';
    } else throw new Error(`해석할 수 없는 바이트 ${b} (${p})`);
    if (p > d.length) throw new Error('파일이 중간에 끊겼습니다.');
    out.push({ at, end: p, kind, n });
  }
  return out;
}

function parse(d: Uint8Array): Section[] {
  if (!isErwinBinary(d)) throw new Error('erwin(.erwin) 파일이 아닙니다.');
  const T = lex(d);
  const starts = T.flatMap((t, i) =>
    t.kind === 'S' && t.n === 3 && d[t.at + 5] === 0x47 && d[t.at + 6] === 0x44 ? [i] : [],
  );
  starts.push(T.length);
  const sections: Section[] = [];
  for (let s = 0; s + 1 < starts.length; s++) {
    const a = starts[s]!;
    const b = starts[s + 1]!;
    let k = a;
    while (k < b && !(T[k]!.kind === 'W' && T[k]!.n === 5)) k++;
    const at = (i: number) => T[i]!;
    const count = at(k + 1).n;
    let i = k + 2;
    const objs: Obj[] = [];
    for (let o = 0; o < count; o++) {
      const [cls, id, parent, n] = [at(i).n, at(i + 1).n, at(i + 2).n, at(i + 3).n];
      i += 4;
      const props: Obj['props'] = [];
      for (let q = 0; q < n; q++) {
        if (at(i).kind !== 'I' || at(i + 1).kind !== 'V') throw new Error('객체 구조가 다릅니다.');
        props.push([at(i).n, d.subarray(at(i + 1).at, at(i + 1).end)]);
        i += 2;
      }
      objs.push({ cls, id, parent, props });
    }
    const end = b < T.length ? at(b).at : d.length;
    sections.push({ head: d.subarray(at(a).at, at(k).end), objs, tail: d.subarray(at(i).at, end) });
  }
  return sections;
}

class Writer {
  buf = new Uint8Array(1 << 16);
  len = 0;
  private room(n: number) {
    if (this.len + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  bytes(b: ArrayLike<number>) {
    this.room(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  u32(v: number) {
    this.room(4);
    new DataView(this.buf.buffer).setUint32(this.len, v >>> 0, true);
    this.len += 4;
  }
  tag(v: number) {
    this.bytes([0xf6]);
    this.u32(v);
  }
  done() {
    return this.buf.slice(0, this.len);
  }
}

function serialize(sections: Section[]): Uint8Array<ArrayBuffer> {
  const w = new Writer();
  for (const s of sections) {
    w.bytes(s.head);
    w.tag(s.objs.length);
    for (const o of s.objs) {
      w.tag(o.cls);
      w.tag(o.id);
      w.tag(o.parent);
      w.tag(o.props.length);
      for (const [id, raw] of o.props) {
        w.tag(id);
        w.bytes(raw);
      }
    }
    w.bytes(s.tail);
  }
  return w.done();
}

// ---------- CP949 ----------

let decoder: TextDecoder | undefined;
const decode = (b: Uint8Array) => (decoder ??= new TextDecoder('euc-kr')).decode(b);

let encodeMap: Map<string, number> | undefined;
/** TextEncoder는 UTF-8만 되므로, CP949 2바이트 코드를 모두 풀어 거꾸로 찾는 표를 만든다 */
function cp949(s: string): Uint8Array {
  if (!encodeMap) {
    encodeMap = new Map();
    const pair = new Uint8Array(2);
    for (let lead = 0x81; lead <= 0xfe; lead++) {
      for (let trail = 0x41; trail <= 0xfe; trail++) {
        pair[0] = lead;
        pair[1] = trail;
        const ch = decode(pair);
        if (ch.length === 1 && ch !== '�' && !encodeMap.has(ch)) {
          encodeMap.set(ch, (lead << 8) | trail);
        }
      }
    }
  }
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else {
      const code = encodeMap.get(ch);
      if (code === undefined) out.push(0x3f);
      else out.push(code >> 8, code & 0xff);
    }
  }
  return Uint8Array.from(out);
}

// ---------- 값 읽기·만들기 ----------

const view = (raw: Uint8Array) => new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
const valueType = (raw: Uint8Array) => raw[3]!;
const asInt = (raw: Uint8Array) => view(raw).getInt32(6, true);
const asText = (raw: Uint8Array) => decode(raw.subarray(10, 10 + view(raw).getUint32(6, true)));
const asRefs = (raw: Uint8Array) => {
  const v = view(raw);
  return Array.from({ length: v.getUint32(6, true) }, (_, k) => v.getUint32(10 + 4 * k, true));
};
const asPoint = (raw: Uint8Array) => ({
  x: view(raw).getInt32(6, true),
  y: view(raw).getInt32(10, true),
});

function value(type: number, body: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(6 + body.length);
  out.set([0xfb, 0, 0, type, 0, 0]);
  out.set(body, 6);
  return out;
}
const le = (...nums: number[]) => {
  const b = new Uint8Array(nums.length * 4);
  const v = new DataView(b.buffer);
  nums.forEach((n, k) => v.setInt32(k * 4, n | 0, true));
  return b;
};
const V = {
  int: (n: number) => value(1, le(n)),
  byte: (n: number) => value(6, [n]),
  ref: (id: number) => value(11, le(id)),
  refs: (ids: number[]) => value(0x4b, le(ids.length, ...ids)),
  point: (x: number, y: number) => value(7, le(Math.round(x), Math.round(y))),
  text: (s: string) => {
    const b = cp949(s);
    return value(2, [...le(b.length), ...b, ...(b.length ? [0] : [])]);
  },
  guid: () => value(3, [...crypto.getRandomValues(new Uint8Array(16)), 0, 0, 0, 0]),
};

// ---------- 가져오기 ----------

export function importErwinBinary(bytes: Uint8Array): ImportResult {
  const [model] = parse(bytes);
  if (!model) throw new Error('모델을 찾지 못했습니다.');
  const objs = model.objs;
  const byId = new Map(objs.map((o) => [o.id, o]));
  const children = new Map<number, Obj[]>();
  for (const o of objs) children.set(o.parent, [...(children.get(o.parent) ?? []), o]);
  const raw = (o: Obj | undefined, p: number) => o?.props.find(([id]) => id === p)?.[1];
  const text = (o: Obj | undefined, p: number) => {
    const r = raw(o, p);
    return r && valueType(r) === 2 ? asText(r).trim() : undefined;
  };
  const int = (o: Obj | undefined, p: number) => {
    const r = raw(o, p);
    return r && valueType(r) === 1 ? asInt(r) : undefined;
  };
  const ref = (o: Obj | undefined, p: number) => {
    const r = raw(o, p);
    return r && valueType(r) === 11 ? byId.get(view(r).getUint32(6, true)) : undefined;
  };
  /** FK 컬럼은 이름·타입을 비워 두고 부모 컬럼 것을 물려받는다 */
  const inherited = (a: Obj, p: number) => {
    for (let o: Obj | undefined = a, k = 0; o && k < 30; o = ref(o, P.parentAttr), k++) {
      const v = text(o, p);
      if (v) return v;
    }
    return undefined;
  };

  // 위치는 첫 주제영역(<Main Subject Area>)의 첫 디스플레이 기준
  const areas = objs.filter((o) => o.cls === C.subjectArea);
  const display = objs.find((o) => o.cls === C.display && o.parent === areas[0]?.id);
  const centers = new Map<number, { x: number; y: number }>();
  for (const o of objs) {
    if (o.cls !== C.drawEntity) continue;
    const of = ref(o, P.drawOf);
    const at = raw(o, P.center);
    if (!of || !at || (centers.has(of.id) && o.parent !== display?.id)) continue;
    centers.set(of.id, asPoint(at));
  }

  const warnings: string[] = [];
  const entities: RawEntity[] = [];
  /** erwin은 물리명이 같은 엔티티·컬럼을 허용한다. 버리지 않고 이름 뒤에 _2, _3을 붙인다 */
  const uniqueIn = (used: Set<string>, label: string) => (name: string) => {
    if (!name) return name;
    let out = name;
    for (let k = 2; used.has(out.toLowerCase()); k++) out = `${name}_${k}`;
    used.add(out.toLowerCase());
    if (out !== name) warnings.push(`[${label}${name}] 물리명이 겹쳐 ${out}(으)로 바꿨습니다.`);
    return out;
  };
  const unique = uniqueIn(new Set(), '');
  /** 컬럼 객체 id → 가져온 물리명(관계의 FK 컬럼을 맞출 때 쓴다) */
  const colName = new Map<number, string>();
  for (const e of objs.filter((o) => o.cls === C.entity)) {
    const attrs = (children.get(e.id) ?? []).filter((o) => o.cls === C.attribute);
    const order = raw(e, P.attrOrder);
    if (order) {
      const rank = new Map(asRefs(order).map((id, k) => [id, k]));
      attrs.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    }
    const name = text(e, P.name);
    const pName = unique(text(e, P.physicalName) || name || '');
    const uniqueColumn = uniqueIn(new Set(), `${pName}.`);
    // erwin이 보여 주는 값과 같게: 비어 있으면 부모(FK 원본) 컬럼 값, 논리명이 없으면 정의
    const columns: RawColumn[] = attrs.map((a) => {
      const pk = int(a, P.type) === 0;
      // NULL 여부: 컬럼 값(1 = NOT NULL)이 없으면 FK 관계의 설정(101 = NULL 불가)을 따른다
      const own = int(a, P.nullOption);
      const viaRel = int(ref(a, P.parentRel), P.nullOption);
      const colLogical = inherited(a, P.name) || text(a, P.definition);
      const colPName = uniqueColumn(inherited(a, P.physicalName) ?? colLogical ?? '');
      colName.set(a.id, colPName);
      return {
        pName: colPName,
        ...(colLogical ? { name: colLogical } : {}),
        type: inherited(a, P.physicalType) ?? inherited(a, P.logicalType) ?? '',
        pk,
        fk: raw(a, P.parentRel) !== undefined,
        nullable: !pk && (own === undefined ? viaRel !== 101 : own !== 1),
        comment: inherited(a, P.comment) || inherited(a, P.definition) || '',
      };
    });
    const c = centers.get(e.id);
    const height = ROW_H * (columns.length + 1) + 8;
    entities.push({
      key: String(e.id),
      pName,
      ...(name ? { name } : {}),
      comment: text(e, P.comment) || text(e, P.definition) || '',
      position: c ? { x: c.x * SX - ENTITY_W / 2, y: c.y * SY - height / 2 } : null,
      columns,
    });
  }

  const pNameOf = (a: Obj) => colName.get(a.id) ?? '';
  const relations = objs
    .filter((o) => o.cls === C.relationship)
    .flatMap((r) => {
      const parent = ref(r, P.relParent);
      const child = ref(r, P.relChild);
      if (!parent || !child) return [];
      // 자식 FK 컬럼을 부모 PK 순서대로. 부모 컬럼 참조를 거슬러 올라가 부모 엔티티 컬럼을 찾는다
      const fks = (children.get(child.id) ?? []).filter((a) => ref(a, P.parentRel)?.id === r.id);
      const parentOf = (a: Obj) => {
        for (let o = ref(a, P.parentAttr), k = 0; o && k < 30; o = ref(o, P.parentAttr), k++) {
          if (o.parent === parent.id) return o;
        }
        return undefined;
      };
      const pkOrder = entities
        .find((x) => x.key === String(parent.id))
        ?.columns.filter((c) => c.pk);
      const byParent = new Map(fks.map((a) => [parentOf(a) && pNameOf(parentOf(a)!), pNameOf(a)]));
      const childColumns = pkOrder?.map((c) => byParent.get(c.pName));
      const card = CODE_CARD[String(int(r, P.cardinality))];
      return [
        {
          parent: String(parent.id),
          child: String(child.id),
          identifying: int(r, P.type) === IDENTIFYING,
          ...(card ? { cardinality: card } : {}),
          ...(childColumns?.every(Boolean) ? { childColumns: childColumns as string[] } : {}),
        },
      ];
    });
  if (areas.length > 1) {
    warnings.push(
      `주제영역 ${areas.length}개(${areas.map((a) => text(a, P.name)).join(', ')})를 하나로 합쳐 가져왔습니다. 위치는 첫 주제영역 기준입니다.`,
    );
  }
  return build(entities, relations, warnings);
}

// ---------- 내보내기 ----------

async function template(): Promise<Section[]> {
  const gz = Uint8Array.from(atob(ERWIN_TEMPLATE), (c) => c.charCodeAt(0));
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return parse(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/** 엔티티 크기(erwin 단위) 어림 */
const sizeOf = (e: EntityData) => ({ w: ENTITY_W / SX, h: entityHeight(e) / SY });
const centerOf = (e: EntityData) => ({
  x: (e.position.x + ENTITY_W / 2) / SX,
  y: (e.position.y + entityHeight(e) / 2) / SY,
});

export async function exportErwinBinary(data: DiagramData): Promise<Uint8Array<ArrayBuffer>> {
  const sections = await template();
  const model = sections[0]!;
  const find = (cls: number) => model.objs.find((o) => o.cls === cls);
  const root = find(C.model)!;
  const area = find(C.subjectArea)!;
  const display = model.objs.find((o) => o.cls === C.display && o.parent === area.id)!;
  const domains = new Map(
    model.objs
      .filter((o) => o.cls === C.domain)
      .map((o) => {
        const r = o.props.find(([p]) => p === P.name)?.[1];
        return [r ? asText(r) : '', o.id] as const;
      }),
  );
  const domainOf = (type: string) =>
    domains.get(
      /char|text|clob|string|uuid|json|enum/i.test(type)
        ? 'String'
        : /date|time|year/i.test(type)
          ? 'Datetime'
          : /int|num|dec|float|double|real|money|bit|bool|serial/i.test(type)
            ? 'Number'
            : /blob|binary|image|bytea/i.test(type)
              ? 'Blob'
              : '<default>',
    ) ?? domains.get('<default>');

  let next = Math.max(...sections.flatMap((s) => s.objs.map((o) => o.id))) + 1;
  const newId = () => next++;
  const opt = (cond: unknown, p: [number, Uint8Array]): [number, Uint8Array][] => (cond ? [p] : []);

  // id를 먼저 정한다(서로 가리키므로)
  const entityId = new Map(data.entities.map((e) => [e.id, newId()]));
  const drawId = new Map(data.entities.map((e) => [e.id, newId()]));
  const attrId = new Map(data.entities.flatMap((e) => e.columns.map((c) => [c.id, newId()])));
  const byId = new Map(data.entities.map((e) => [e.id, e]));
  const relations = data.relations.filter(
    (r) => byId.get(r.parentId)?.columns.some((c) => c.pk) && byId.has(r.childId),
  );
  const relId = new Map(relations.map((r) => [r.id, newId()]));
  const relDrawId = new Map(relations.map((r) => [r.id, newId()]));
  const fkOf = new Map<string, { rel: string; parentCol: string }>();
  for (const r of relations) {
    for (const m of r.mappings)
      fkOf.set(m.childColumnId, { rel: r.id, parentCol: m.parentColumnId });
  }
  /** 부모 PK 키 그룹과 컬럼별 멤버 id(FK 멤버가 가리킨다) */
  const pkGroup = new Map<string, number>();
  const pkMember = new Map<string, number>();
  for (const e of data.entities) {
    if (!e.columns.some((c) => c.pk)) continue;
    pkGroup.set(e.id, newId());
    for (const c of e.columns) if (c.pk) pkMember.set(c.id, newId());
  }

  for (const e of data.entities) {
    const id = entityId.get(e.id)!;
    const attrs = e.columns.map((c) => attrId.get(c.id)!);
    const asChild = relations.filter((r) => r.childId === e.id);
    const asParent = relations.filter((r) => r.parentId === e.id);
    model.objs.push({
      cls: C.entity,
      id,
      parent: root.id,
      props: [
        ...opt(e.comment, [P.definition, V.text(e.comment)]),
        [P.name, V.text(e.name || e.pName)],
        [P.guid, V.guid()],
        [P.type, V.int(asChild.some((r) => r.identifying) ? 6 : 1)],
        ...opt(e.comment, [P.comment, V.text(e.comment)]),
        [P.physicalName, V.text(e.pName)],
        [P.drawings, V.refs([drawId.get(e.id)!])],
        ...opt(asChild.length, [0x40202bd0, V.refs(asChild.map((r) => relId.get(r.id)!))]),
        ...opt(asParent.length, [0x40202bd3, V.refs(asParent.map((r) => relId.get(r.id)!))]),
        [P.attrOrder, V.refs(attrs)],
        [0x40202bd6, V.refs([...attrs].sort((a, b) => a - b))],
        [0x40202c80, V.refs(attrs)],
      ] as [number, Uint8Array][],
    });

    for (const c of e.columns) {
      const fk = fkOf.get(c.id);
      const parentCol =
        fk &&
        byId
          .get(relations.find((r) => r.id === fk.rel)!.parentId)
          ?.columns.find((x) => x.id === fk.parentCol);
      model.objs.push({
        cls: C.attribute,
        id: attrId.get(c.id)!,
        parent: id,
        props: [
          ...opt(c.comment, [P.definition, V.text(c.comment)]),
          // FK 컬럼은 이름이 부모와 다를 때만 논리명을 둔다(역할명)
          ...opt(!parentCol || (c.name || c.pName) !== (parentCol.name || parentCol.pName), [
            P.name,
            V.text(c.name || c.pName),
          ]),
          [P.guid, V.guid()],
          [P.type, V.int(c.pk ? 0 : 100)],
          ...opt(c.type, [P.logicalType, V.text(c.type)]),
          ...opt(c.pk || !c.nullable, [P.nullOption, V.int(1)]),
          ...opt(parentCol, [P.parentAttr, V.ref(attrId.get(parentCol?.id ?? '')!)]),
          ...opt(fk, [P.parentRel, V.ref(relId.get(fk?.rel ?? '')!)]),
          ...opt(c.comment, [P.comment, V.text(c.comment)]),
          [P.physicalName, V.text(c.pName)],
          ...opt(c.type, [P.physicalType, V.text(c.type)]),
          ...opt(!parentCol && domainOf(c.type), [P.domain, V.ref(domainOf(c.type) ?? 0)]),
          [0x402029be, V.byte(0)],
          [0x402029bf, V.byte(0)],
        ] as [number, Uint8Array][],
      });
    }

    // 키 그룹: PK와 관계마다 FK(IFn)
    const pks = e.columns.filter((c) => c.pk);
    if (pks.length) {
      const kg = pkGroup.get(e.id)!;
      model.objs.push({
        cls: C.keyGroup,
        id: kg,
        parent: id,
        props: [
          [P.name, V.text(`XPK${e.pName}`)],
          [P.guid, V.guid()],
          [P.keyGroupType, V.text('PK')],
          [P.physicalName, V.text(`${e.pName}_PK`)],
          [0x4020289a, V.byte(0)],
          [0x402028f3, V.byte(1)],
          [0x40202bd2, V.byte(1)],
          [0x40202bd4, V.refs(pks.map((c) => pkMember.get(c.id)!))],
          [0x40202c7f, V.refs(pks.map((c) => pkMember.get(c.id)!))],
        ],
      });
      pks.forEach((c, k) =>
        model.objs.push({
          cls: C.keyMember,
          id: pkMember.get(c.id)!,
          parent: kg,
          props: [
            [P.guid, V.guid()],
            [P.memberAttr, V.ref(attrId.get(c.id)!)],
            [P.memberSort, V.text('ASC')],
            [0x40202fca, V.int(k + 1)],
            [0x40202fcb, V.int(k + 1)],
          ],
        }),
      );
    }
    asChild.forEach((r, k) => {
      const kg = newId();
      const members = r.mappings
        .filter((m) => attrId.has(m.childColumnId) && pkMember.has(m.parentColumnId))
        .map((m) => ({ m, id: newId() }));
      model.objs.push({
        cls: C.keyGroup,
        id: kg,
        parent: id,
        props: [
          [P.guid, V.guid()],
          [P.keyGroupType, V.text(`IF${k + 1}`)],
          [P.keyGroupRel, V.ref(relId.get(r.id)!)],
          [0x402028f3, V.byte(1)],
          [0x40202bd4, V.refs(members.map((x) => x.id))],
          [0x40202c7f, V.refs(members.map((x) => x.id))],
        ],
      });
      members.forEach(({ m, id: mid }, j) =>
        model.objs.push({
          cls: C.keyMember,
          id: mid,
          parent: kg,
          props: [
            [P.guid, V.guid()],
            [P.memberAttr, V.ref(attrId.get(m.childColumnId)!)],
            [P.memberSort, V.text('ASC')],
            [0x40202c02, V.ref(pkMember.get(m.parentColumnId)!)],
            [0x40202fca, V.int(j + 1)],
            [0x40202fcb, V.int(j + 1)],
          ],
        }),
      );
    });
  }

  relations.forEach((r, k) => {
    const nullable = r.mappings.some(
      (m) => byId.get(r.childId)?.columns.find((c) => c.id === m.childColumnId)?.nullable,
    );
    model.objs.push({
      cls: C.relationship,
      id: relId.get(r.id)!,
      parent: root.id,
      props: [
        [P.name, V.text(`R/${k + 1}`)],
        [P.guid, V.guid()],
        [P.type, V.int(r.identifying ? IDENTIFYING : NON_IDENTIFYING)],
        [P.nullOption, V.int(!r.identifying && nullable ? 100 : 101)],
        [P.cardinality, V.int(CARD_CODE[r.cardinality])],
        [P.parentKey, V.ref(pkGroup.get(r.parentId)!)],
        [P.relParent, V.ref(entityId.get(r.parentId)!)],
        [P.relChild, V.ref(entityId.get(r.childId)!)],
        [P.drawings, V.refs([relDrawId.get(r.id)!])],
      ],
    });
  });

  // 그림: 엔티티 가운데 좌표, 관계선은 마주 보는 면끼리 잇는다(0 위·1 오른쪽·2 아래·3 왼쪽)
  for (const e of data.entities) {
    const c = centerOf(e);
    model.objs.push({
      cls: C.drawEntity,
      id: drawId.get(e.id)!,
      parent: display.id,
      props: [
        [P.guid, V.guid()],
        [P.drawOf, V.ref(entityId.get(e.id)!)],
        [P.center, V.point(c.x, c.y)],
      ],
    });
  }
  for (const r of relations) {
    const pe = byId.get(r.parentId)!;
    const ce = byId.get(r.childId)!;
    const [p, c, ps, cs] = [centerOf(pe), centerOf(ce), sizeOf(pe), sizeOf(ce)];
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    let line: { child: number; parent: number; at: [number, number]; dir: [number, number] };
    if (pe === ce) {
      line = { child: 1, parent: 0, at: [c.x + cs.w / 2 + 30, c.y - cs.h / 2 - 30], dir: [-10, 0] };
    } else if (Math.abs(dx) - (ps.w + cs.w) / 2 >= Math.abs(dy) - (ps.h + cs.h) / 2) {
      const s = Math.sign(dx) || 1;
      const x = (p.x + (s * ps.w) / 2 + c.x - (s * cs.w) / 2) / 2;
      line = {
        child: s > 0 ? 3 : 1,
        parent: s > 0 ? 1 : 3,
        at: [x, (p.y + c.y) / 2],
        dir: [10 * s, 0],
      };
    } else {
      const s = Math.sign(dy) || 1;
      const y = (p.y + (s * ps.h) / 2 + c.y - (s * cs.h) / 2) / 2;
      line = {
        child: s > 0 ? 0 : 2,
        parent: s > 0 ? 2 : 0,
        at: [(p.x + c.x) / 2, y],
        dir: [0, 10 * s],
      };
    }
    model.objs.push({
      cls: C.drawRelationship,
      id: relDrawId.get(r.id)!,
      parent: display.id,
      props: [
        [P.guid, V.guid()],
        [P.drawOf, V.ref(relId.get(r.id)!)],
        [0x40202a45, V.int(line.child)],
        [0x40202a46, V.int(line.parent)],
        [0x40202a4e, V.byte(1)],
        [0x40202a4f, V.int(line.child)],
        [0x40202a50, V.int(line.parent)],
        [0x40202a51, V.point(...line.at)],
        [0x40202a52, V.point(...line.dir)],
        [0x40202a53, V.point(pe === ce ? 0 : -line.dir[0], pe === ce ? 10 : -line.dir[1])],
        [0x40202c49, V.ref(drawId.get(ce.id)!)],
        [0x40202c4a, V.ref(drawId.get(pe.id)!)],
        [0x40202c83, V.int(5_000_000)],
        [0x40202c84, V.int(5_000_000)],
        [0x40202c92, V.point(0, 0)],
      ],
    });
  }

  area.props = area.props.map(([p, r]) => [
    p,
    p === P.saEntities
      ? V.refs([...entityId.values()])
      : p === P.saRelationships
        ? V.refs([...relId.values()])
        : r,
  ]);
  return serialize(sections);
}

/** 테스트용: 파일을 객체 단위로 읽고 다시 쓴다 */
export const roundTripErwin = (bytes: Uint8Array) => serialize(parse(bytes));
