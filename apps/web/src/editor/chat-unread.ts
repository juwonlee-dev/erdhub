import { useEffect, useState } from 'react';
import { useAuth } from '../auth-context';
import { useSession } from './context';
import { chatUnread, markChatRead } from './discussion';

/**
 * 읽지 않은 채팅 수. 읽은 시각은 서버에 사람마다 저장되어(여럿이 대화해도 각자) 기기가 달라도 같다.
 * 채팅이 열려 있으면 오는 대로 읽음으로 처리한다.
 */
export function useChatUnread(diagramId: string | null, open: boolean): number {
  const session = useSession();
  const { me } = useAuth();
  const [unread, setUnread] = useState(0);
  const myId = me?.id;

  useEffect(() => {
    if (!diagramId || !myId) return;
    let alive = true;
    const check = () => {
      if (open) {
        void markChatRead(diagramId)
          .then(() => alive && setUnread(0))
          .catch(() => undefined);
        return;
      }
      chatUnread(diagramId)
        .then((r) => alive && setUnread(r.unread))
        .catch(() => undefined);
    };
    check();
    const off = session.onSignal((type, data) => {
      if (type === 'chat' || type === 'connected') check();
      // 내 다른 기기에서 읽었으면 여기 배지도 끈다(열려 있을 때는 무시: 읽음 → 신호 → 읽음 반복 방지)
      if (type === 'chat-read' && data.userId === myId && !open) check();
    });
    return () => {
      alive = false;
      off();
    };
  }, [diagramId, open, session, myId]);

  return open || !myId ? 0 : unread;
}
