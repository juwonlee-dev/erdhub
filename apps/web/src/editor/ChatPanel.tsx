import { Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import { useSession } from './context';
import { useDiagram } from './diagram-context';
import { deleteChat, listChat, sendChat, type ChatMessage } from './discussion';
import { SidePanel } from './SidePanel';
import { useUi } from './ui';

const CHAT_ROLES = new Set(['OWNER', 'EDITOR', 'COMMENTER']);
const dayFmt = new Intl.DateTimeFormat('ko', { dateStyle: 'medium' });
const timeFmt = new Intl.DateTimeFormat('ko', { timeStyle: 'short' });

/** ERD 채팅(가벼운 대화). 새 메시지는 방 신호로 바로 반영 */
export function ChatPanel() {
  const state = useDiagram();
  const session = useSession();
  const { me } = useAuth();
  const toast = useUi((s) => s.toast);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  /** 보내는 중인 내 메시지(서버 응답 전에 바로 보여 준다). id는 저장된 뒤 받는다 */
  const [pending, setPending] = useState<{ key: number; body: string; id?: string }[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  /** 새 메시지가 오면 맨 아래로(위의 이전 메시지를 읽는 중이면 그대로) */
  const stick = useRef(true);
  const id = state && !state.diagram.pending ? state.diagram.id : null;

  const loadLatest = useCallback(() => {
    if (!id) return Promise.resolve();
    return listChat(id)
      .then((r) => {
        setMessages((old) => {
          // 이미 불러온 이전 메시지는 두고, 최근 30개로 갈아 끼운다
          const first = r.messages[0]?.createdAt;
          // 전부 받았으면(더 없음) 통째로 바꾼다: 맨 앞 메시지를 지운 경우도 반영
          const older = first && r.hasMore ? old.filter((m) => m.createdAt < first) : [];
          return [...older, ...r.messages];
        });
        setHasMore((h) => h || r.hasMore);
        setError('');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  useEffect(() => {
    void loadLatest();
    return session.onSignal((type, data) => {
      // 지운 메시지는 바로 뺀다(불러온 최근 범위보다 앞에 있던 메시지도)
      if (type === 'chat' && typeof data.deleted === 'string') {
        const gone = data.deleted;
        setMessages((old) => old.filter((m) => m.id !== gone));
      }
      if (type === 'chat' || type === 'connected') void loadLatest();
    });
  }, [session, loadLatest]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  if (!state) return null;
  const { diagram } = state;
  const canSend = !!me && CHAT_ROLES.has(diagram.role) && !!id;

  const loadOlder = () => {
    if (!id || !messages[0]) return;
    const el = listRef.current;
    const from = el ? el.scrollHeight - el.scrollTop : 0;
    stick.current = false;
    void listChat(id, messages[0].createdAt).then((r) => {
      setMessages((m) => [...r.messages, ...m]);
      setHasMore(r.hasMore);
      // 보던 위치 유지
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - from;
      });
    });
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || !id) return;
    setText('');
    stick.current = true;
    const key = Date.now() + Math.random();
    setPending((p) => [...p, { key, body }]);
    const drop = () => setPending((p) => p.filter((x) => x.key !== key));
    sendChat(id, body)
      .then((r) => {
        setPending((p) => p.map((x) => (x.key === key ? { ...x, id: r.message.id } : x)));
        return loadLatest();
      })
      .then(drop)
      .catch((err: unknown) => {
        drop();
        setText((t) => t || body);
        toast(err instanceof Error ? err.message : String(err), { tone: 'error' });
      });
  };

  return (
    <SidePanel title="채팅">
      {diagram.pending ? (
        <p className="insp-empty">서버에 저장된 뒤에 쓸 수 있습니다.</p>
      ) : (
        <div className="chat">
          <ol
            className="chat-list"
            ref={listRef}
            aria-label="채팅 메시지"
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {hasMore && (
              <li className="chat-more">
                <button type="button" className="btn btn-sm" onClick={loadOlder}>
                  이전 메시지
                </button>
              </li>
            )}
            {messages.length === 0 && !pending.length && (
              <li className="insp-empty">아직 대화가 없습니다.</li>
            )}
            {messages.map((m, i) => {
              const day = dayFmt.format(new Date(m.createdAt));
              const prev = messages[i - 1];
              const newDay = !prev || dayFmt.format(new Date(prev.createdAt)) !== day;
              const mine = m.user.id === me?.id;
              return (
                <li key={m.id} className={mine ? 'chat-item mine' : 'chat-item'}>
                  {newDay && <div className="chat-day">{day}</div>}
                  <div className="chat-row">
                    {!mine && <Avatar url={m.user.avatarUrl} name={m.user.name} size={26} />}
                    <div className="chat-bubble-wrap">
                      {!mine && <span className="chat-name">{m.user.name}</span>}
                      <div className="chat-bubble">{m.body}</div>
                      <span className="chat-time">
                        {timeFmt.format(new Date(m.createdAt))}
                        {mine && canSend && (
                          <button
                            type="button"
                            className="icon-btn xs"
                            aria-label="메시지 삭제"
                            onClick={() =>
                              void deleteChat(diagram.id, m.id)
                                .then(() =>
                                  setMessages((list) => list.filter((x) => x.id !== m.id)),
                                )
                                .catch(() => toast('지우지 못했습니다.', { tone: 'error' }))
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
            {pending
              .filter((p) => !p.id || !messages.some((m) => m.id === p.id))
              .map((p) => (
                <li key={p.key} className="chat-item mine sending">
                  <div className="chat-row">
                    <div className="chat-bubble-wrap">
                      <div className="chat-bubble">{p.body}</div>
                      <span className="chat-time">보내는 중…</span>
                    </div>
                  </div>
                </li>
              ))}
          </ol>
          {error && <p className="alert alert-error">{error}</p>}
          {canSend ? (
            <form className="chat-form" onSubmit={send}>
              <input
                className="input"
                aria-label="메시지"
                placeholder="메시지를 입력하세요"
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-primary"
                aria-label="보내기"
                disabled={!text.trim()}
              >
                <Send size={16} />
              </button>
            </form>
          ) : (
            <p className="hint">
              {me
                ? '댓글 작성자 이상만 메시지를 보낼 수 있습니다.'
                : '로그인하면 대화에 참여할 수 있습니다.'}
            </p>
          )}
        </div>
      )}
    </SidePanel>
  );
}
