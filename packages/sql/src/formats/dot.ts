import type { Cardinality, DiagramData, RelationData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import {
  build,
  columnLine,
  ENTITY_W,
  entityHeight,
  fkColumnIds,
  parseColumnLine,
  type RawColumn,
  type RawEntity,
  type RawRelation,
} from './common.js';
import { parseXml, textOf, type XmlElement } from './xml.js';

const CHILD_ARROW: Record<Cardinality, string> = {
  ZERO_OR_ONE_OR_MANY: 'crowodot',
  ZERO_OR_MANY: 'crowodot',
  ZERO_OR_ONE: 'teeodot',
  ONE_OR_MANY: 'crowtee',
  ONLY_ONE: 'teetee',
  MANY: 'crow',
  ONE: 'tee',
};

const quote = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const html = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * Graphviz DOT. 엔티티는 HTML 표 라벨, 관계는 부모 → 자식(자식 쪽 화살표가 카디널리티).
 * positioned면 지금 화면 배치를 pos로 고정한다(neato로 그리면 같은 배치)
 */
export function exportDot(data: DiagramData, positioned = false): string {
  const fks = fkColumnIds(data);
  const out = ['digraph ERD {'];
  out.push(
    positioned
      ? '  graph [layout=neato, inputscale=72, splines=true, overlap=true];'
      : '  graph [rankdir=LR, splines=true, nodesep=0.6, ranksep=1.2];',
  );
  out.push('  node [shape=plain, fontname="Helvetica", fontsize=11];');
  out.push('  edge [dir=both, arrowtail=teetee, fontname="Helvetica"];', '');
  for (const e of data.entities) {
    const title =
      e.name && e.name !== e.pName
        ? `<b>${html(e.pName)}</b><br/>${html(e.name)}`
        : `<b>${html(e.pName)}</b>`;
    const rows = e.columns.map((c) => {
      const [main, note] = columnLine(c, fks.has(c.id)).split(' -- ');
      const tail = note ? ` -- ${html(note)}` : '';
      return `      <tr><td port=${quote(c.pName)} align="left">${html(main!)}${tail}</td></tr>`;
    });
    const pos = positioned
      ? `, pos="${Math.round(e.position.x + ENTITY_W / 2)},${-Math.round(e.position.y + entityHeight(e) / 2)}!"`
      : '';
    out.push(
      `  ${quote(e.pName)} [label=<`,
      '    <table border="0" cellborder="1" cellspacing="0" cellpadding="4">',
      `      <tr><td bgcolor="#eef0fb">${title}</td></tr>`,
      ...rows,
      `    </table>>${pos}];`,
    );
  }
  out.push('');
  const byId = new Map(data.entities.map((e) => [e.id, e]));
  for (const r of data.relations) out.push(`  ${edge(r, byId)}`);
  out.push('}', '');
  return out.join('\n');
}

function edge(r: RelationData, byId: Map<string, DiagramData['entities'][number]>): string {
  const p = byId.get(r.parentId)!;
  const c = byId.get(r.childId)!;
  const m = r.mappings.length === 1 ? r.mappings[0]! : null;
  const port = (e: typeof p, id: string | undefined) => {
    const col = id && e.columns.find((x) => x.id === id);
    return col ? `:${quote(col.pName)}` : '';
  };
  return `${quote(p.pName)}${port(p, m?.parentColumnId)} -> ${quote(c.pName)}${port(c, m?.childColumnId)} [arrowhead=${CHILD_ARROW[r.cardinality]}, style=${r.identifying ? 'solid' : 'dashed'}];`;
}

// ───────── 가져오기 ─────────

type Tok = { kind: 'id' | 'html' | 'punct'; value: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) i++;
    else if (src.startsWith('//', i) || (ch === '#' && (i === 0 || src[i - 1] === '\n'))) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl;
    } else if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
    } else if (ch === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && src[i + 1] === '"') {
          s += '"';
          i += 2;
        } else if (src[i] === '\\' && src[i + 1] === '\n') i += 2;
        else s += src[i++];
      }
      i++;
      out.push({ kind: 'id', value: s });
    } else if (ch === '<') {
      let depth = 0;
      const start = i;
      for (; i < src.length; i++) {
        if (src[i] === '<') depth++;
        else if (src[i] === '>' && --depth === 0) break;
      }
      out.push({ kind: 'html', value: src.slice(start + 1, i) });
      i++;
    } else if (src.startsWith('->', i) || src.startsWith('--', i)) {
      out.push({ kind: 'punct', value: src.slice(i, i + 2) });
      i += 2;
    } else if ('{}[];,=:'.includes(ch)) {
      out.push({ kind: 'punct', value: ch });
      i++;
    } else {
      const m = /^[^\s{}[\];,=:"<>]+/.exec(src.slice(i))!;
      // "a->b"처럼 붙은 경우
      const v = m[0].split(/(?=->|--)/)[0]!;
      out.push({ kind: 'id', value: v });
      i += v.length;
    }
  }
  return out;
}

interface DotNode {
  id: string;
  attrs: Record<string, Tok>;
}
interface DotEdge {
  from: { id: string; port?: string };
  to: { id: string; port?: string };
  attrs: Record<string, Tok>;
}

function parseDot(src: string) {
  const t = tokenize(src);
  let i = 0;
  const nodes = new Map<string, DotNode>();
  const edges: DotEdge[] = [];
  const peek = (v: string) => t[i]?.kind === 'punct' && t[i]!.value === v;
  const attrList = () => {
    const attrs: Record<string, Tok> = {};
    while (peek('[')) {
      i++;
      while (i < t.length && !peek(']')) {
        const k = t[i++]!;
        if (peek('=')) {
          i++;
          attrs[k.value] = t[i++]!;
        }
        if (peek(',') || peek(';')) i++;
      }
      i++;
    }
    return attrs;
  };
  const nodeOf = (id: string) => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { id, attrs: {} }));
    return n;
  };
  const endpoint = () => {
    const id = t[i++]!.value;
    let port: string | undefined;
    if (peek(':')) {
      i++;
      port = t[i++]!.value;
      if (peek(':')) i += 2; // 방향(n·s·e·w)
    }
    return { id, ...(port !== undefined ? { port } : {}) };
  };
  const statements = () => {
    while (i < t.length && !peek('}')) {
      const tok = t[i]!;
      if (tok.kind === 'punct') {
        if (tok.value === '{') {
          i++;
          statements();
          i++;
        } else i++;
        continue;
      }
      const word = tok.value.toLowerCase();
      if ((word === 'graph' || word === 'node' || word === 'edge') && t[i + 1]?.value === '[') {
        i++;
        attrList();
        continue;
      }
      if (word === 'subgraph') {
        i++;
        if (t[i]?.kind !== 'punct') i++;
        continue;
      }
      if (t[i + 1]?.kind === 'punct' && t[i + 1]!.value === '=') {
        i += 3;
        continue;
      }
      const chain = [endpoint()];
      while (peek('->') || peek('--')) {
        i++;
        if (peek('{')) {
          // a -> {b c}: 묶음 대상은 건너뛴다
          while (i < t.length && !peek('}')) i++;
          i++;
          chain.length = 0;
          break;
        }
        chain.push(endpoint());
      }
      const attrs = attrList();
      if (chain.length === 1) Object.assign(nodeOf(chain[0]!.id).attrs, attrs);
      for (let k = 1; k < chain.length; k++) {
        nodeOf(chain[k - 1]!.id);
        nodeOf(chain[k]!.id);
        edges.push({ from: chain[k - 1]!, to: chain[k]!, attrs });
      }
    }
  };
  while (i < t.length && !peek('{')) i++;
  if (i >= t.length) throw new Error('graph { … } 를 찾지 못했습니다.');
  i++;
  statements();
  return { nodes: [...nodes.values()], edges };
}

/** HTML 표 라벨 → 제목 줄들, 컬럼 줄들(포트 포함) */
function fromHtml(label: string): { title: string[]; rows: { text: string; port?: string }[] } {
  const xml = `<x>${label.replace(/<br\s*\/?>/gi, '<br/>').replace(/&nbsp;/g, ' ')}</x>`;
  let root: XmlElement;
  try {
    root = parseXml(xml);
  } catch {
    return { title: [label.replace(/<[^>]+>/g, ' ').trim()], rows: [] };
  }
  const lines = (el: XmlElement): string[] => {
    const out = [''];
    const walk = (e: XmlElement) => {
      for (const p of e.parts) {
        if (typeof p === 'string') out[out.length - 1] += p;
        else if (p.name.toLowerCase() === 'br') out.push('');
        else walk(p);
      }
    };
    walk(el);
    return out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  };
  const trs: XmlElement[] = [];
  const collect = (e: XmlElement) => {
    for (const c of e.children) {
      if (c.name.toLowerCase() === 'tr') trs.push(c);
      else collect(c);
    }
  };
  collect(root);
  if (!trs.length) return { title: lines(root), rows: [] };
  const [head, ...body] = trs;
  return {
    title: lines(head!),
    rows: body.flatMap((tr) => {
      const tds = tr.children.filter((c) => c.name.toLowerCase() === 'td');
      const port = tds.map((td) => td.attrs.port ?? td.attrs.PORT).find(Boolean);
      const text = tds.map(textOf).join(' ').replace(/\s+/g, ' ').trim();
      // 한 칸에 <br/>로 여러 컬럼을 적은 경우
      const inCell = tds.length === 1 ? lines(tds[0]!) : [text];
      return inCell.map((s, k) => ({ text: s, ...(port && k === 0 ? { port } : {}) }));
    }),
  };
}

/** 레코드 라벨 "{member|id : int\l|name : text\l}" */
function fromRecord(label: string): { title: string[]; rows: { text: string; port?: string }[] } {
  const fields = label
    .replace(/^\s*\{|\}\s*$/g, '')
    .split(/(?<!\\)\|/)
    .map((f) => f.trim());
  const [title = '', ...rest] = fields;
  const rows = rest.flatMap((f) => {
    const port = /^<([^>]*)>/.exec(f)?.[1];
    return f
      .replace(/^<[^>]*>/, '')
      .split(/\\[lnr]/)
      .map((s) => s.replace(/\\(.)/g, '$1').trim())
      .filter(Boolean)
      .map((text, k) => ({ text, ...(port && k === 0 ? { port } : {}) }));
  });
  return { title: [title.replace(/\\(.)/g, '$1')], rows };
}

function arrowCardinality(a: string | undefined): { many: boolean; c?: Cardinality } | null {
  if (!a) return null;
  const s = a.toLowerCase();
  if (s.includes('crow') || s.includes('inv')) {
    return {
      many: true,
      c: s.includes('odot') ? 'ZERO_OR_MANY' : s.includes('tee') ? 'ONE_OR_MANY' : 'MANY',
    };
  }
  if (s.includes('tee')) return { many: false, c: s.includes('odot') ? 'ZERO_OR_ONE' : 'ONLY_ONE' };
  if (s.includes('odot')) return { many: false, c: 'ZERO_OR_ONE' };
  return null;
}

export function importDot(text: string): ImportResult {
  const warnings: string[] = [];
  const { nodes, edges } = parseDot(text);
  const ports = new Map<string, Map<string, string>>();
  const sized: { e: RawEntity; x: number; y: number; w: number; h: number }[] = [];
  const raws = nodes.map((n): RawEntity => {
    const label = n.attrs.label;
    const parsed =
      label?.kind === 'html'
        ? fromHtml(label.value)
        : label && (n.attrs.shape?.value.includes('record') || /[|{]/.test(label.value))
          ? fromRecord(label.value)
          : { title: [label?.value.replace(/\\[lnr]/g, ' ').trim() || n.id], rows: [] };
    const columns: RawColumn[] = [];
    const portMap = new Map<string, string>();
    for (const row of parsed.rows) {
      const c = parseColumnLine(row.text);
      if (!c) continue;
      columns.push(c);
      if (row.port) portMap.set(row.port, c.pName);
    }
    ports.set(n.id, portMap);
    const [first = n.id, second] = parsed.title;
    const e: RawEntity = {
      key: n.id,
      pName: first,
      ...(second ? { name: second } : {}),
      columns,
    };
    const pos = n.attrs.pos?.value.replace('!', '').split(',').map(Number);
    if (pos && pos.length >= 2 && pos.every(Number.isFinite)) {
      const w = n.attrs.width ? Number(n.attrs.width.value) * 72 : ENTITY_W;
      const h = n.attrs.height ? Number(n.attrs.height.value) * 72 : 26 * (columns.length + 1);
      sized.push({ e, x: pos[0]!, y: pos[1]!, w, h });
    }
    return e;
  });
  // pos는 가운데 좌표·위쪽이 +y(포인트). 왼쪽 위·아래쪽 +y로 바꾼다
  if (sized.length) {
    const top = Math.max(...sized.map((s) => s.y + s.h / 2));
    const left = Math.min(...sized.map((s) => s.x - s.w / 2));
    for (const s of sized)
      s.e.position = { x: s.x - s.w / 2 - left + 40, y: top - (s.y + s.h / 2) + 40 };
    if (sized.length < raws.length) warnings.push('위치(pos)가 없는 노드는 따로 배치했습니다.');
  }

  const rels: RawRelation[] = [];
  for (const ed of edges) {
    const dir = ed.attrs.dir?.value;
    const head = arrowCardinality(ed.attrs.arrowhead?.value);
    const tail =
      dir === 'both' || dir === 'back' ? arrowCardinality(ed.attrs.arrowtail?.value) : null;
    // 많은 쪽이 자식. 둘 다 하나면 ER 표시가 있는 head 쪽이 자식, 표시가 없으면 tail(FK 가진 쪽)이 자식
    const toIsChild = head?.many || (!tail?.many && head !== null);
    const [child, parent, childEnd] = toIsChild ? [ed.to, ed.from, head] : [ed.from, ed.to, tail];
    const style = ed.attrs.style?.value;
    const col = child.port ? ports.get(child.id)?.get(child.port) : undefined;
    rels.push({
      parent: parent.id,
      child: child.id,
      ...(style?.includes('dashed') || style?.includes('dotted')
        ? { identifying: false }
        : style?.includes('solid')
          ? { identifying: true }
          : {}),
      ...(childEnd?.c ? { cardinality: childEnd.c } : {}),
      ...(col ? { childColumns: [col] } : {}),
    });
  }
  if (!raws.length) throw new Error('노드를 찾지 못했습니다.');
  return build(raws, rels, warnings);
}
