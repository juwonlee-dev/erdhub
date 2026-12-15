import { shapeSpec } from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import { Check, MessageSquarePlus, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import { useComments } from './comments-store';
import { useSnapshot } from './context';
import { useDiagram } from './diagram-context';
import {
  createThread,
  deleteComment,
  editComment,
  reply,
  resolveThread,
  type CommentTarget,
  type Person,
  type Thread,
} from './discussion';
import { SidePanel } from './SidePanel';
import { timeAgo } from './time';
import { EMPTY_SELECTION, useUi } from './ui';

type Filter = 'open' | 'resolved' | 'all';
interface Target {
  type: CommentTarget;
  id: string;
}

const COMMENT_ROLES = new Set(['OWNER', 'EDITOR', 'COMMENTER']);

/** 대상 이름(지워졌으면 exists=false) */
function useTargetLabel() {
  const { entities, memos, relations, connectors } = useSnapshot();
  return (t: Target): { label: string; exists: boolean } => {
    const entityName = (id: string) => {
      const e = entities.get(id);
      return e ? e.name || e.pName : null;
    };
    switch (t.type) {
      case 'diagram':
        return { label: 'ERD 전체', exists: true };
      case 'entity': {
        const n = entityName(t.id);
        return { label: n ? `엔티티 ${n}` : '삭제된 엔티티', exists: !!n };
      }
      case 'column': {
        const [eid = '', cid] = t.id.split(':');
        const e = entities.get(eid);
        const c = e?.columns.find((x) => x.id === cid);
        return c && e
          ? { label: `컬럼 ${e.name || e.pName}.${c.name || c.pName}`, exists: true }
          : { label: '삭제된 컬럼', exists: false };
      }
      case 'memo': {
        const m = memos.get(t.id);
        if (!m) return { label: '삭제된 항목', exists: false };
        const kind = m.shape === 'memo' ? '메모' : shapeSpec(m.shape).label;
        const text = m.content.split('\n')[0]!.slice(0, 20);
        return { label: text ? `${kind} "${text}"` : kind, exists: true };
      }
      case 'relation': {
        const r = relations.find((x) => x.id === t.id);
        return r
          ? { label: `관계 ${entityName(r.parentId)} → ${entityName(r.childId)}`, exists: true }
          : { label: '삭제된 관계', exists: false };
      }
      case 'connector':
        return connectors.has(t.id)
          ? { label: '연결선', exists: true }
          : { label: '삭제된 연결선', exists: false };
    }
  };
}

/** 지금 선택한 것(없으면 ERD 전체) */
function useSelectionTarget(): Target {
  // 객체를 고르면 매번 새 값이라 다시 그리게 되므로 "종류|id" 문자열로 고른다
  const key = useUi((s) => {
    const sel = s.selection;
    if (s.selectedColumn && sel.entityIds.includes(s.selectedColumn.entityId))
      return `column|${s.selectedColumn.entityId}:${s.selectedColumn.columnId}`;
    if (sel.entityIds[0]) return `entity|${sel.entityIds[0]}`;
    if (sel.memoIds[0]) return `memo|${sel.memoIds[0]}`;
    if (sel.relationIds[0]) return `relation|${sel.relationIds[0]}`;
    if (sel.connectorIds[0]) return `connector|${sel.connectorIds[0]}`;
    return 'diagram|';
  });
  const [type, id = ''] = key.split('|') as [CommentTarget, string];
  return { type, id };
}

const sameTarget = (a: Target, b: Target) => a.type === b.type && a.id === b.id;

/** 댓글 패널(§2.4): 대상별 스레드, 답글, @멘션, 해결 */
export function CommentsPanel() {
  const state = useDiagram();
  const { me } = useAuth();
  const { threads, people, loaded, error, diagramId } = useComments();
  const focus = useUi((s) => s.commentFocus);
  const set = useUi((s) => s.set);
  const [filter, setFilter] = useState<Filter>('open');
  const labelOf = useTargetLabel();
  const go = useGoToTarget();
  const selected = useSelectionTarget();
  const listRef = useRef<HTMLUListElement>(null);

  const focusThread = focus && 'threadId' in focus ? focus.threadId : null;
  const focusTarget: Target | null =
    focus && 'targetType' in focus
      ? { type: focus.targetType as CommentTarget, id: focus.targetId }
      : null;

  // 알림에서 열면 그 스레드로 이동해 대상도 보여 준다
  const focused = threads.find((t) => t.id === focusThread);
  useEffect(() => {
    if (!focused) return;
    go({ type: focused.targetType, id: focused.targetId });
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-thread="${focused.id}"]`)
        ?.scrollIntoView({ block: 'nearest' }),
    );
    // 대상 이동은 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused?.id]);

  if (!state) return null;
  const { diagram } = state;
  const canComment = !!me && COMMENT_ROLES.has(diagram.role) && !diagram.pending;
  const canModerate = diagram.role === 'OWNER' || diagram.role === 'EDITOR';
  const id = diagram.id;

  const visible = threads
    .filter((t) => {
      if (focusThread) return true;
      if (focusTarget && !sameTarget({ type: t.targetType, id: t.targetId }, focusTarget))
        return false;
      return filter === 'all' || (filter === 'resolved') === t.resolved;
    })
    // 최근에 대화가 오간 스레드가 위로
    .sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
  const composeTarget = focusTarget ?? selected;
  const reload = () => void useComments.getState().load(id);

  return (
    <SidePanel title="댓글" wide>
      {diagram.pending ? (
        <p className="insp-empty">서버에 저장된 뒤에 쓸 수 있습니다.</p>
      ) : (
        <>
          {canComment && (
            <Composer
              people={people}
              target={composeTarget}
              targetLabel={labelOf(composeTarget).label}
              onSubmit={async (text, target) => {
                const tid = await createThread(id, target.type, target.id, text);
                set({ commentFocus: null });
                setFilter('open');
                await useComments.getState().load(id);
                return tid;
              }}
            />
          )}
          {!me && <p className="hint">로그인하면 댓글을 달 수 있습니다.</p>}
          {me && !canComment && !diagram.pending && (
            <p className="hint">댓글 작성자 이상만 댓글을 달 수 있습니다.</p>
          )}

          {focusThread || focusTarget ? (
            <div className="comment-filter-note">
              <span className="grow">
                {focusTarget ? labelOf(focusTarget).label : '알림에서 연 댓글'}만 보는 중
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => set({ commentFocus: null })}
              >
                모두 보기
              </button>
            </div>
          ) : (
            <div className="segmented small panel-tabs" role="tablist" aria-label="댓글 보기">
              {(
                [
                  ['open', '열린 댓글'],
                  ['resolved', '해결됨'],
                  ['all', '전체'],
                ] as const
              ).map(([k, label]) => (
                <label key={k}>
                  <input
                    type="radio"
                    name="comment-filter"
                    checked={filter === k}
                    onChange={() => setFilter(k)}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}

          {error && <p className="alert alert-error">{error}</p>}
          {loaded && diagramId === id && visible.length === 0 && (
            <p className="insp-empty">
              {filter === 'resolved' ? '해결된 댓글이 없습니다.' : '댓글이 없습니다.'}
            </p>
          )}
          <ul className="thread-list" ref={listRef}>
            {visible.map((t) => (
              <ThreadItem
                key={t.id}
                diagramId={id}
                thread={t}
                people={people}
                meId={me?.id ?? null}
                canComment={canComment}
                canResolve={canComment && (canModerate || t.createdBy === me?.id)}
                highlighted={t.id === focusThread}
                target={labelOf({ type: t.targetType, id: t.targetId })}
                onGo={() => go({ type: t.targetType, id: t.targetId })}
                onChanged={reload}
              />
            ))}
          </ul>
        </>
      )}
    </SidePanel>
  );
}

const lastAt = (t: Thread) => t.comments.at(-1)?.createdAt ?? t.createdAt;

/** 대상을 선택하고 화면 가운데로 */
function useGoToTarget() {
  const rf = useReactFlow();
  const set = useUi((s) => s.set);
  return (t: Target) => {
    const sel = { ...EMPTY_SELECTION };
    let nodeId: string | null = null;
    if (t.type === 'entity' || t.type === 'column') {
      nodeId = t.id.split(':')[0]!;
      sel.entityIds = [nodeId];
    } else if (t.type === 'memo') {
      nodeId = t.id;
      sel.memoIds = [t.id];
    } else if (t.type === 'relation') sel.relationIds = [t.id];
    else if (t.type === 'connector') sel.connectorIds = [t.id];
    else return;
    const n = nodeId ? rf.getNode(nodeId) : null;
    if (nodeId && !n) return;
    set({
      selection: sel,
      selectedColumn:
        t.type === 'column'
          ? { entityId: t.id.split(':')[0]!, columnId: t.id.split(':')[1] ?? '' }
          : null,
    });
    if (n) {
      const w = n.measured?.width ?? 200;
      const h = n.measured?.height ?? 100;
      void rf.setCenter(n.position.x + w / 2, n.position.y + h / 2, {
        zoom: Math.max(rf.getZoom(), 0.8),
        duration: 300,
      });
    }
  };
}

function Composer({
  people,
  target,
  targetLabel,
  onSubmit,
}: {
  people: Person[];
  target: Target;
  targetLabel: string;
  onSubmit: (text: string, target: Target) => Promise<string>;
}) {
  const [text, setText] = useState('');
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toDiagram = whole || target.type === 'diagram';
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(text.trim(), toDiagram ? { type: 'diagram', id: '' } : target);
      setText('');
      setWhole(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="comment-composer">
      <div className="comment-target">
        <MessageSquarePlus size={15} />
        <span className="grow">{toDiagram ? 'ERD 전체' : targetLabel}에 새 댓글</span>
        {target.type !== 'diagram' && (
          <label className="check">
            <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
            ERD 전체에
          </label>
        )}
      </div>
      <MentionInput
        value={text}
        onChange={setText}
        people={people}
        placeholder="댓글을 입력하세요. @로 사람을 언급합니다. (Ctrl+Enter로 등록)"
        label="새 댓글"
        onSubmit={() => void submit()}
      />
      {error && <p className="field-error">{error}</p>}
      <div className="panel-actions">
        <span className="grow" />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!text.trim() || busy}
          onClick={() => void submit()}
        >
          댓글 달기
        </button>
      </div>
    </div>
  );
}

function ThreadItem({
  diagramId,
  thread,
  people,
  meId,
  canComment,
  canResolve,
  highlighted,
  target,
  onGo,
  onChanged,
}: {
  diagramId: string;
  thread: Thread;
  people: Person[];
  meId: string | null;
  canComment: boolean;
  canResolve: boolean;
  highlighted: boolean;
  target: { label: string; exists: boolean };
  onGo: () => void;
  onChanged: () => void;
}) {
  const [answer, setAnswer] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const run = (p: Promise<unknown>, after?: () => void) =>
    void p
      .then(() => {
        setError('');
        after?.();
        onChanged();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  return (
    <li
      className={`thread${thread.resolved ? ' resolved' : ''}${highlighted ? ' highlighted' : ''}`}
      data-thread={thread.id}
    >
      <div className="thread-head">
        <button
          type="button"
          className={`thread-target${target.exists ? '' : ' gone'}`}
          disabled={!target.exists || thread.targetType === 'diagram'}
          onClick={onGo}
        >
          {target.label}
        </button>
        {canResolve && (
          <button
            type="button"
            className="icon-btn sm"
            aria-label={thread.resolved ? '다시 열기' : '해결'}
            title={thread.resolved ? '다시 열기' : '해결'}
            onClick={() => run(resolveThread(diagramId, thread.id, !thread.resolved))}
          >
            {thread.resolved ? <RotateCcw size={15} /> : <Check size={15} />}
          </button>
        )}
      </div>
      {thread.resolved && thread.resolvedBy && (
        <p className="thread-resolved">{thread.resolvedBy}님이 해결함</p>
      )}
      <ol className="comment-list">
        {thread.comments.map((c) => (
          <li key={c.id} className="comment">
            <Avatar url={c.author.avatarUrl} name={c.author.name} size={24} />
            <div className="comment-main">
              <div className="comment-meta">
                <strong>{c.author.name}</strong>
                <span className="hint">
                  {timeAgo(Date.parse(c.createdAt))}
                  {c.editedAt && ' · 수정됨'}
                </span>
                {c.author.id === meId && canComment && !editing && (
                  <span className="comment-actions">
                    <button
                      type="button"
                      className="icon-btn xs"
                      aria-label="댓글 수정"
                      onClick={() => setEditing({ id: c.id, text: c.body })}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn xs"
                      aria-label="댓글 삭제"
                      onClick={() =>
                        confirm('댓글을 삭제할까요?') &&
                        run(deleteComment(diagramId, thread.id, c.id))
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </span>
                )}
              </div>
              {editing?.id === c.id ? (
                <div className="comment-edit">
                  <MentionInput
                    value={editing.text}
                    onChange={(text) => setEditing({ id: c.id, text })}
                    people={people}
                    label="댓글 수정"
                    onSubmit={() =>
                      editing.text.trim() &&
                      run(editComment(diagramId, thread.id, c.id, editing.text.trim()), () =>
                        setEditing(null),
                      )
                    }
                  />
                  <div className="panel-actions">
                    <span className="grow" />
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(null)}>
                      취소
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!editing.text.trim()}
                      onClick={() =>
                        run(editComment(diagramId, thread.id, c.id, editing.text.trim()), () =>
                          setEditing(null),
                        )
                      }
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <p className="comment-body">
                  <WithMentions text={c.body} people={people} />
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {canComment && (
        <div className="reply-box">
          <MentionInput
            value={answer}
            onChange={setAnswer}
            people={people}
            placeholder="답글"
            label="답글"
            rows={1}
            onSubmit={() =>
              answer.trim() && run(reply(diagramId, thread.id, answer.trim()), () => setAnswer(''))
            }
          />
          {answer.trim() && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => run(reply(diagramId, thread.id, answer.trim()), () => setAnswer(''))}
            >
              답글 달기
            </button>
          )}
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </li>
  );
}

/** 본문의 @공개ID를 강조 */
function WithMentions({ text, people }: { text: string; people: Person[] }) {
  const parts: ReactNode[] = [];
  const re = /@([a-z0-9][a-z0-9_-]{2,29})/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const p = people.find((x) => x.publicId === m[1]!.toLowerCase());
    if (!p) continue;
    parts.push(text.slice(last, m.index));
    parts.push(
      <span key={m.index} className="mention" title={`@${p.publicId}`}>
        @{p.name}
      </span>,
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** @를 치면 ERD에 접근할 수 있는 사람을 골라 넣는 입력칸 */
function MentionInput({
  value,
  onChange,
  people,
  placeholder,
  label,
  rows = 3,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  people: Person[];
  placeholder?: string;
  label: string;
  rows?: number;
  onSubmit: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const matches =
    query === null
      ? []
      : people
          .filter(
            (p) =>
              p.publicId.startsWith(query) || p.name.toLowerCase().includes(query.toLowerCase()),
          )
          .slice(0, 6);

  const update = (v: string, caret: number) => {
    onChange(v);
    const m = /(?:^|\s)@([a-z0-9_-]*)$/i.exec(v.slice(0, caret));
    setQuery(m ? m[1]!.toLowerCase() : null);
    setActive(0);
  };

  const pick = (p: Person) => {
    const el = ref.current!;
    const caret = el.selectionStart;
    const before = value.slice(0, caret).replace(/@([a-z0-9_-]*)$/i, `@${p.publicId} `);
    const next = before + value.slice(caret);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setActive((a) => (a + d + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(matches[active]!);
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || rows === 1) && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="mention-input">
      <textarea
        ref={ref}
        className="input"
        aria-label={label}
        placeholder={placeholder}
        rows={rows}
        maxLength={2000}
        value={value}
        onChange={(e) => update(e.target.value, e.target.selectionStart)}
        onKeyDown={onKey}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
      {matches.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="언급할 사람">
          {matches.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
              >
                <Avatar url={p.avatarUrl} name={p.name} size={20} />
                {p.name} <span className="hint">@{p.publicId}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
