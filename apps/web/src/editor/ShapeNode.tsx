import {
  FRAGMENT_KINDS,
  LIFELINE_KINDS,
  shapeSpec,
  updateMemo,
  type MemoData,
} from '@erdhub/domain';
import { NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { Palette, RotateCw, Shapes, Trash2, Type } from 'lucide-react';
import { memo, useRef, useState, type CSSProperties } from 'react';
import { run } from './actions';
import { useSession } from './context';
import { Handles } from './EntityNode';
import { useFocusSoon } from './focus';
import { useLiveText } from './live-text';
import { useMeta } from './meta-context';
import { SHAPE_PALETTE } from './palette';
import { usePeerMarks } from './peer-context';
import { deleteSelection } from './selection-actions';
import { ShapeArt } from './shape-art';
import { autoTextColor, colorPatch, tagText, TAG, textBox } from './shape-geom';
import { useUi } from './ui';
import { CommentBadge } from './CommentBadge';

export type ShapeFlowNode = Node<{ memo: MemoData }, 'shape'>;

const KIND_LABEL: Record<string, string> = {
  participant: '참여자',
  actor: '액터',
  database: 'DB',
  boundary: '경계',
  control: '제어',
  entity: '엔티티',
};

export const ShapeNode = memo(function ShapeNode({
  id,
  data,
  selected,
  width,
  height,
}: NodeProps<ShapeFlowNode>) {
  const { memo: m } = data;
  const session = useSession();
  const { readOnly } = useMeta();
  const editing = useUi((s) => s.editing?.kind === 'memo' && s.editing.memoId === id);
  const single = useUi(
    (s) =>
      s.selection.entityIds.length +
        s.selection.memoIds.length +
        s.selection.connectorIds.length ===
      1,
  );
  const set = useUi((s) => s.set);
  const peer = usePeerMarks().memos.get(id);
  const mark = useUi((s) => s.versionMarks?.memos[id]);
  const [palette, setPalette] = useState<null | 'fill' | 'text'>(null);
  const spec = shapeSpec(m.shape);
  const w = width ?? m.width;
  const h = height ?? m.height;
  const box = textBox(m.shape, w, h, m.variant);
  const tag = tagText(m.shape, m.variant);
  // 머리 아래에 이름을 쓰는 생명선은 캔버스 위 글자
  const outside = m.shape === 'lifeline' && !!m.variant && m.variant !== 'participant';
  const textColor =
    m.textColor ||
    (outside
      ? 'var(--text)'
      : spec.frame || m.shape === 'else'
        ? m.stroke
        : autoTextColor(m.color));
  const variants =
    m.shape === 'lifeline'
      ? LIFELINE_KINDS
      : m.shape === 'fragment' || m.shape === 'frame'
        ? FRAGMENT_KINDS
        : null;
  const patch = (p: Parameters<typeof updateMemo>[2]) => run(() => updateMemo(session.doc, id, p));

  return (
    <div
      className={`shape shape-${m.shape}${selected ? ' selected' : ''}${peer ? ' peer' : ''}${mark ? ` vm-${mark}` : ''}`}
      style={(peer ? { '--peer': peer.color } : {}) as CSSProperties}
      onDoubleClick={() =>
        !readOnly && m.shape !== 'activation' && set({ editing: { kind: 'memo', memoId: id } })
      }
      data-testid={`shape-${m.shape}`}
    >
      <Handles />
      <CommentBadge kind="memo" id={id} />
      {peer && (
        <span className="peer-tag" style={{ background: peer.color }}>
          {peer.name}
        </span>
      )}
      <div
        className="shape-inner"
        style={m.rotation ? { transform: `rotate(${m.rotation}deg)` } : undefined}
      >
        <ShapeArt
          shape={m.shape}
          w={w}
          h={h}
          fill={m.color}
          stroke={m.stroke}
          variant={m.variant}
        />
        {tag && (
          <span className="shape-tag" style={{ width: TAG.w - 8, height: TAG.h, color: m.stroke }}>
            {tag}
          </span>
        )}
        <div
          className={`shape-text align-${box.align}`}
          style={{
            left: box.x,
            top: box.y,
            width: box.w,
            height: box.h,
            color: textColor,
            fontSize: m.fontSize,
          }}
        >
          {editing ? (
            <ShapeEditor memo={m} />
          ) : m.shape === 'umlClass' || m.shape === 'umlInterface' ? (
            <Compartments text={m.content} color={m.stroke} />
          ) : m.shape === 'fragment' || m.shape === 'frame' ? (
            m.content && <span>[{m.content}]</span>
          ) : m.shape === 'else' ? (
            <span>[{m.content}]</span>
          ) : (
            m.content
          )}
        </div>
      </div>
      {!readOnly && (
        <>
          <NodeResizer
            isVisible={selected && !editing}
            minWidth={spec.minW}
            minHeight={spec.minH}
            onResizeEnd={(_, p) =>
              patch({
                width: p.width,
                height: p.height,
                position: { x: Math.round(p.x), y: Math.round(p.y) },
              })
            }
          />
          <NodeToolbar
            isVisible={selected && single && !editing}
            position={Position.Top}
            align="start"
            offset={6}
          >
            <div className="node-toolbar">
              <button
                type="button"
                title="색"
                aria-label="색"
                aria-expanded={palette === 'fill'}
                onClick={() => setPalette((p) => (p === 'fill' ? null : 'fill'))}
              >
                <Palette size={14} />
              </button>
              <button
                type="button"
                title="글자색"
                aria-label="글자색"
                aria-expanded={palette === 'text'}
                onClick={() => setPalette((p) => (p === 'text' ? null : 'text'))}
              >
                <Type size={14} />
              </button>
              {variants && (
                <button
                  type="button"
                  title="종류 바꾸기"
                  aria-label="종류 바꾸기"
                  onClick={() => {
                    const list = variants as readonly string[];
                    const cur = m.variant || (m.shape === 'lifeline' ? 'participant' : 'alt');
                    patch({ variant: list[(list.indexOf(cur) + 1) % list.length]! });
                  }}
                >
                  <Shapes size={14} />
                  <span className="tb-text">
                    {m.shape === 'lifeline'
                      ? KIND_LABEL[m.variant || 'participant']
                      : m.variant || (m.shape === 'fragment' ? 'alt' : '없음')}
                  </span>
                </button>
              )}
              {spec.rotatable && (
                <button
                  type="button"
                  title="15° 회전"
                  aria-label="회전"
                  onClick={() => patch({ rotation: m.rotation + 15 })}
                >
                  <RotateCw size={14} />
                </button>
              )}
              <button
                type="button"
                title="삭제 (Delete)"
                aria-label="도형 삭제"
                className="danger"
                onClick={() => deleteSelection(session)}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {palette && (
              <div
                className="swatch-grid"
                role="listbox"
                aria-label={palette === 'fill' ? '색' : '글자색'}
              >
                {palette === 'text' && (
                  <button
                    type="button"
                    className="swatch auto"
                    title="자동"
                    onClick={() => patch({ textColor: '' })}
                  >
                    A
                  </button>
                )}
                {SHAPE_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    className="swatch"
                    style={{ background: c }}
                    onClick={() => patch(palette === 'fill' ? colorPatch(m, c) : { textColor: c })}
                  />
                ))}
              </div>
            )}
          </NodeToolbar>
        </>
      )}
    </div>
  );
});

/** UML 클래스: `--` 줄로 칸을 나눈다(첫 칸은 가운데 굵게) */
function Compartments({ text, color }: { text: string; color: string }) {
  const parts = text.split(/\n?^--$\n?/m);
  return (
    <div className="compartments">
      {parts.map((p, i) => (
        <div
          key={i}
          className={i === 0 ? 'head' : 'body'}
          style={i ? { borderColor: color } : undefined}
        >
          {p}
        </div>
      ))}
    </div>
  );
}

function ShapeEditor({ memo: m }: { memo: MemoData }) {
  const set = useUi((s) => s.set);
  const { ref, value, change, finish } = useLiveText<HTMLTextAreaElement>(
    { kind: 'memo', memoId: m.id },
    m.content,
  );
  const done = useRef(false);
  useFocusSoon(ref, true);
  const close = () => {
    finish();
    done.current = true;
    set({ editing: null });
  };
  return (
    <textarea
      ref={ref}
      className="shape-input nodrag nopan nowheel"
      value={value}
      autoFocus
      onChange={(e) => change(e.target.value)}
      // 기본 글자(참여자·Actor 등)를 바로 덮어쓸 수 있게 전체 선택
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Enter는 줄바꿈, Esc·Ctrl+Enter로 마친다
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          close();
        }
      }}
      onBlur={() => !done.current && close()}
      aria-label="도형 글자"
    />
  );
}
