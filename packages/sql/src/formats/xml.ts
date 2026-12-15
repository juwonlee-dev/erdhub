/** 다이어그램 파일(yEd·draw.io·IDEA)을 읽는 작은 XML 파서. DTD·처리 명령은 건너뛴다 */
export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** 요소 안의 글자(자식 요소 사이 글자를 모두 이은 것) */
  text: string;
  /** 글자와 자식 요소를 문서 순서대로(HTML 라벨처럼 섞인 내용용) */
  parts: (string | XmlElement)[];
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\n', '&#10;');
}

export class XmlError extends Error {}

export function parseXml(src: string): XmlElement {
  const root: XmlElement = { name: '#root', attrs: {}, children: [], text: '', parts: [] };
  const addText = (s: string) => {
    if (!s) return;
    top().text += s;
    top().parts.push(s);
  };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1]!;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      addText(decodeXml(src.slice(i)));
      break;
    }
    if (lt > i) addText(decodeXml(src.slice(i, lt)));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt);
      i = end === -1 ? src.length : end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt);
      if (end === -1) throw new XmlError('CDATA가 닫히지 않았습니다.');
      addText(src.slice(lt + 9, end));
      i = end + 3;
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt);
      i = end === -1 ? src.length : end + 1;
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      const name = src.slice(lt + 2, end).trim();
      if (top().name !== name) throw new XmlError(`닫는 태그가 맞지 않습니다: </${name}>`);
      stack.pop();
      i = end + 1;
    } else {
      // 여는 태그: 속성값 안의 '>'를 건너뛰며 끝을 찾는다
      let j = lt + 1;
      let quote = '';
      while (j < src.length && (quote || src[j] !== '>')) {
        if (quote) {
          if (src[j] === quote) quote = '';
        } else if (src[j] === '"' || src[j] === "'") quote = src[j]!;
        j++;
      }
      if (j >= src.length) throw new XmlError('태그가 닫히지 않았습니다.');
      let body = src.slice(lt + 1, j);
      const selfClose = body.endsWith('/');
      if (selfClose) body = body.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) throw new XmlError('태그 이름이 없습니다.');
      const el: XmlElement = { name: m[1]!, attrs: {}, children: [], text: '', parts: [] };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      const rest = body.slice(m[1]!.length);
      for (let a = re.exec(rest); a; a = re.exec(rest)) {
        el.attrs[a[1]!] = decodeXml(a[3] ?? a[4] ?? '');
      }
      top().children.push(el);
      top().parts.push(el);
      if (!selfClose) stack.push(el);
      i = j + 1;
    }
  }
  if (stack.length > 1) throw new XmlError(`<${top().name}> 태그가 닫히지 않았습니다.`);
  const doc = root.children[0];
  if (!doc) throw new XmlError('XML 내용이 없습니다.');
  return doc;
}

/** 네임스페이스 접두를 뗀 이름 */
export const localName = (el: XmlElement) => el.name.slice(el.name.indexOf(':') + 1);

/** 자손 중 이름이 맞는 것(접두 무시) */
export function findAll(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  for (const c of el.children) {
    if (localName(c) === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

export const find = (el: XmlElement, name: string) => findAll(el, name)[0];

/** 요소 안의 모든 글자 */
export function textOf(el: XmlElement): string {
  return el.text + el.children.map(textOf).join('');
}
