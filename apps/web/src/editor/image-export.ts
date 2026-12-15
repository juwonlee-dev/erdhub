import type { EntityData } from '@erdhub/domain';
import { getViewportForBounds, type Edge, type Node, type Rect } from '@xyflow/react';
import { entityHeadStyle, minimapColor } from './palette';
import { useUi } from './ui';

/** 이미지 한 변 최대 크기(너무 크면 브라우저가 못 그린다) */
const MAX_SIDE = 8000;
const PADDING = 40;

/**
 * 다이어그램 전체를 PNG·SVG로. 화면 확대와 상관없이 실제 크기(1배)로 그리고,
 * 원격 커서·접속자 표시·도구 막대는 뺀다.
 */
export async function exportImage(
  bounds: Rect,
  format: 'png' | 'svg',
  background: string | null,
): Promise<Blob> {
  const { toBlob, toSvg } = await import('html-to-image');
  const el = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!el || !bounds.width) throw new Error('내보낼 내용이 없습니다.');
  const scale = Math.min(
    1,
    MAX_SIDE / (bounds.width + PADDING * 2),
    MAX_SIDE / (bounds.height + PADDING * 2),
  );
  const width = Math.ceil((bounds.width + PADDING * 2) * scale);
  const height = Math.ceil((bounds.height + PADDING * 2) * scale);
  const vp = getViewportForBounds(bounds, width, height, scale, scale, PADDING / width);
  const options = {
    width,
    height,
    ...(background ? { backgroundColor: background } : {}),
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
    },
    filter: (n: Node | HTMLElement) =>
      !(n instanceof HTMLElement) ||
      (!n.classList.contains('remote-cursor') && !n.classList.contains('peer-tag')),
  };
  return withFullRender(el, async () => {
    if (format === 'png') {
      const blob = await toBlob(el, { ...options, pixelRatio: 2 });
      if (!blob) throw new Error('이미지를 만들지 못했습니다.');
      return blob;
    }
    const url = await toSvg(el, options);
    return new Blob([decodeURIComponent(url.slice(url.indexOf(',') + 1))], {
      type: 'image/svg+xml',
    });
  });
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

/** 화면 밖 항목까지 그리고(평소에는 보이는 것만 그린다), 선 색을 적어 둔 채로 fn을 실행 */
async function withFullRender<T>(el: HTMLElement, fn: () => Promise<T>): Promise<T> {
  const flow = el.closest('.react-flow');
  useUi.getState().set({ exporting: true });
  flow?.classList.add('exporting');
  await nextFrame();
  await nextFrame();
  const restore = inlineSvgStyles(el);
  try {
    return await fn();
  } finally {
    restore();
    flow?.classList.remove('exporting');
    useUi.getState().set({ exporting: false });
  }
}

/** 아직 그려지지 않아 크기를 모르는 엔티티의 어림 크기(컬럼 수로) */
export const guessEntitySize = (columns: number) => ({ width: 240, height: 36 + columns * 24 });

/**
 * 목록 카드용 작은 미리보기(전체가 들어가게 줄여서). 화면을 복제해 이미지로 바꾸면 큰 ERD에서
 * 수 초씩 멈추므로, 엔티티·메모는 상자로, 관계·연결선은 직선으로 캔버스에 직접 그린다.
 */
export async function exportThumbnail(nodes: Node[], edges: Edge[]): Promise<Blob | null> {
  const flow = document.querySelector<HTMLElement>('.react-flow');
  if (!flow || !nodes.length) return null;
  const css = getComputedStyle(flow);
  const cssVar = (name: string) => css.getPropertyValue(name).trim();
  const paint = (c: string) => {
    const m = /^var\((--[\w-]+)\)$/.exec(c);
    return m ? cssVar(m[1]!) : c;
  };

  // 화면 밖이라 아직 그려진 적 없는 엔티티는 컬럼 수로 크기를 어림한다
  const boxes = new Map(
    nodes.map((n) => {
      const guess =
        n.type === 'entity'
          ? guessEntitySize((n.data as { entity: EntityData }).entity.columns.length)
          : { width: 160, height: 100 };
      const w = n.measured?.width ?? n.width ?? guess.width;
      const h = n.measured?.height ?? n.height ?? guess.height;
      return [n.id, { n, x: n.position.x, y: n.position.y, w, h }];
    }),
  );
  const all = [...boxes.values()];
  const minX = Math.min(...all.map((b) => b.x));
  const minY = Math.min(...all.map((b) => b.y));
  const bw = Math.max(...all.map((b) => b.x + b.w)) - minX;
  const bh = Math.max(...all.map((b) => b.y + b.h)) - minY;
  const width = 480;
  const height = 300;
  const zoom = Math.min(1, (width * 0.84) / bw, (height * 0.84) / bh);
  const ox = (width - bw * zoom) / 2 - minX * zoom;
  const oy = (height - bh * zoom) / 2 - minY * zoom;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = cssVar('--bg') || '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(zoom, 0, 0, zoom, ox, oy);

  ctx.strokeStyle = cssVar('--minimap-entity') || '#667085';
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1 / zoom;
  ctx.beginPath();
  for (const e of edges) {
    const a = boxes.get(e.source);
    const b = boxes.get(e.target);
    if (!a || !b) continue;
    ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
    ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  const head = 34;
  const font = cssVar('font-family') || 'sans-serif';
  for (const { n, x, y, w, h } of all) {
    const color = paint(minimapColor(n));
    if (n.type !== 'entity') {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      continue;
    }
    ctx.fillStyle = cssVar('--entity-bg') || '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, Math.min(head, h));
    ctx.strokeStyle = cssVar('--border') || '#e4e7ec';
    ctx.strokeRect(x, y, w, h);
    // 글자가 읽힐 만한 크기일 때만 이름을 쓴다
    if (14 * zoom >= 5) {
      const { entity } = n.data as { entity: EntityData };
      ctx.fillStyle = entityHeadStyle(entity.color)?.color ?? '#ffffff';
      ctx.font = `600 14px ${font}`;
      ctx.fillText(entity.name || entity.pName, x + 10, y + 22, w - 20);
    }
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

const SVG_PROPS = ['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'fill'] as const;

/**
 * 관계선(SVG)은 CSS 클래스로 색을 정하는데 이미지 변환기가 이를 옮기지 못한다.
 * 내보내는 동안만 계산된 값을 직접 적어 두었다가 되돌린다.
 */
function inlineSvgStyles(root: HTMLElement): () => void {
  const saved: [SVGElement, string | null][] = [];
  for (const node of root.querySelectorAll<SVGElement>('svg path, svg circle, svg line')) {
    saved.push([node, node.getAttribute('style')]);
    const cs = getComputedStyle(node);
    for (const p of SVG_PROPS) node.style.setProperty(p, cs.getPropertyValue(p));
  }
  return () => {
    for (const [node, style] of saved) {
      if (style === null) node.removeAttribute('style');
      else node.setAttribute('style', style);
    }
  };
}

/** PNG를 다이어그램 크기에 맞춘 한 페이지 PDF로(벡터 아님, 2배 해상도) */
export async function pngToPdf(png: Blob): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const bitmap = await createImageBitmap(png);
  // PNG는 2배로 그렸으므로 페이지는 실제 크기(pt ≒ px × 0.75)
  const w = (bitmap.width / 2) * 0.75;
  const h = (bitmap.height / 2) * 0.75;
  bitmap.close();
  const pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: w > h ? 'l' : 'p' });
  pdf.addImage(new Uint8Array(await png.arrayBuffer()), 'PNG', 0, 0, w, h);
  return pdf.output('blob');
}
