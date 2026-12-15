import { updateMemo, type MemoData } from '@erdhub/domain';
import { NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { memo, useRef, type CSSProperties } from 'react';
import { run } from './actions';
import { Handles } from './EntityNode';
import { useFocusSoon } from './focus';
import { useLiveText } from './live-text';
import { usePeerMarks } from './peer-context';
import { useSession } from './context';
import { useMeta } from './meta-context';
import { MEMO_COLORS, memoColor } from './palette';
import { deleteSelection } from './selection-actions';
import { useUi } from './ui';
import { CommentBadge } from './CommentBadge';

export type MemoFlowNode = Node<{ memo: MemoData }, 'memo'>;

export const MemoNode = memo(function MemoNode({ id, data, selected }: NodeProps<MemoFlowNode>) {
  const { memo: m } = data;
  const session = useSession();
  const { readOnly } = useMeta();
  const editing = useUi((s) => s.editing?.kind === 'memo' && s.editing.memoId === id);
  const single = useUi((s) => s.selection.entityIds.length + s.selection.memoIds.length === 1);
  const set = useUi((s) => s.set);
  const peer = usePeerMarks().memos.get(id);
  const mark = useUi((s) => s.versionMarks?.memos[id]);

  return (
    <div
      className={`memo${selected ? ' selected' : ''}${peer ? ' peer' : ''}${mark ? ` vm-${mark}` : ''}`}
      style={
        {
          background: memoColor(m.color),
          ...(peer ? { '--peer': peer.color } : {}),
        } as CSSProperties
      }
      onDoubleClick={() => !readOnly && set({ editing: { kind: 'memo', memoId: id } })}
      data-testid="memo"
    >
      <Handles />
      <CommentBadge kind="memo" id={id} />
      {peer && (
        <span className="peer-tag" style={{ background: peer.color }}>
          {peer.name}
        </span>
      )}
      {!readOnly && (
        <>
          <NodeResizer
            isVisible={selected && !editing}
            minWidth={100}
            minHeight={100}
            onResizeEnd={(_, p) =>
              run(() =>
                updateMemo(session.doc, id, {
                  width: p.width,
                  height: p.height,
                  position: { x: Math.round(p.x), y: Math.round(p.y) },
                }),
              )
            }
          />
          <NodeToolbar
            isVisible={selected && single && !editing}
            position={Position.Top}
            align="start"
            offset={6}
          >
            <div className="node-toolbar">
              {Object.entries(MEMO_COLORS).map(([name, c]) => (
                <button
                  key={name}
                  type="button"
                  title={name}
                  className={`swatch${name === m.color ? ' on' : ''}`}
                  style={{ background: c }}
                  onClick={() => run(() => updateMemo(session.doc, id, { color: name }))}
                />
              ))}
              <button
                type="button"
                title="삭제 (Delete)"
                aria-label="메모 삭제"
                className="danger"
                onClick={() => deleteSelection(session)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </NodeToolbar>
        </>
      )}
      {editing ? (
        <MemoEditor memo={m} />
      ) : (
        <div className="memo-text">
          {m.content || <span className="placeholder">더블클릭해서 입력</span>}
        </div>
      )}
    </div>
  );
});

function MemoEditor({ memo: m }: { memo: MemoData }) {
  const set = useUi((s) => s.set);
  const { ref, value, change, finish } = useLiveText<HTMLTextAreaElement>(
    { kind: 'memo', memoId: m.id },
    m.content,
  );
  const done = useRef(false);
  useFocusSoon(ref, false);
  const close = () => {
    finish();
    done.current = true;
    set({ editing: null });
  };
  return (
    <textarea
      ref={ref}
      className="memo-input nodrag nopan nowheel"
      value={value}
      autoFocus
      onChange={(e) => change(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        // 메모는 Esc로도 입력을 마친다(여러 줄 입력이라 Enter는 줄바꿈)
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          close();
        }
      }}
      onBlur={() => !done.current && close()}
      aria-label="메모 내용"
    />
  );
}
