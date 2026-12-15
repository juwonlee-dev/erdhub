import { MessageSquare } from 'lucide-react';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { useComments, useOpenThreadCount } from './comments-store';
import { useSession } from './context';
import { useDiagram } from './diagram-context';
import { useUi } from './ui';

/** 노드 위의 열린 댓글 수. 누르면 그 대상의 댓글만 보여 준다 */
export function CommentBadge({ kind, id }: { kind: 'entity' | 'memo'; id: string }) {
  const count = useOpenThreadCount(kind, id);
  const set = useUi((s) => s.set);
  if (!count) return null;
  return (
    <button
      type="button"
      className="comment-badge nodrag"
      aria-label={`댓글 ${count}개`}
      onClick={(e) => {
        e.stopPropagation();
        set({
          panel: 'comments',
          // 엔티티 배지는 컬럼 댓글도 세지만, 누르면 엔티티 전체 기준으로 보여 준다
          commentFocus: { targetType: kind, targetId: id },
        });
      }}
    >
      <MessageSquare size={12} />
      {count}
    </button>
  );
}

/** 서버 ERD의 댓글을 불러 두고, 방 신호가 오면 다시 불러온다. 알림 링크(?thread=)도 처리 */
export function DiscussionSync() {
  const state = useDiagram();
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const id = state && !state.diagram.pending ? state.diagram.id : null;
  const thread = params.get('thread');

  useEffect(() => {
    if (!id) return;
    const { load, reset } = useComments.getState();
    reset();
    void load(id);
    const off = session.onSignal((type) => {
      if (type === 'comments' || type === 'connected') void load(id);
    });
    return () => {
      off();
      useComments.getState().reset();
    };
  }, [id, session]);

  useEffect(() => {
    if (!thread) return;
    useUi.getState().set({ panel: 'comments', commentFocus: { threadId: thread } });
    setParams(
      (p) => {
        p.delete('thread');
        return p;
      },
      { replace: true },
    );
  }, [thread, setParams]);

  return null;
}
