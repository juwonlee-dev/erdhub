import { Bell, Check, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { timeAgo } from '../editor/time';
import {
  listNotifications,
  markAllRead,
  markRead,
  NOTIFIED,
  type AppNotification,
} from '../notifications';
import { respondInvite } from '../teams';
import { Avatar } from './Avatar';

/** 새 알림을 확인하는 간격 */
const POLL_MS = 30_000;

/** 상단의 알림 벨: 안 읽은 개수, 목록, 팀 초대 수락·거절 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const refresh = useCallback(() => {
    listNotifications()
      .then((r) => {
        setList(r.notifications);
        setUnread(r.unread);
      })
      .catch(() => {
        // 오프라인: 다음에 다시
      });
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => !document.hidden && refresh(), POLL_MS);
    window.addEventListener('focus', refresh);
    // 새 알림(초대·공유 등)은 서버가 바로 알려 준다. 끊긴 동안 놓친 것은 다시 붙을 때 읽는다
    const live = new EventSource('/api/notifications/stream');
    live.addEventListener('open', refresh);
    live.addEventListener('notification', () => {
      refresh();
      window.dispatchEvent(new Event(NOTIFIED));
    });
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      live.close();
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    refresh();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, refresh]);

  const go = (n: AppNotification) => {
    if (!n.read) void markRead(n.id).then(refresh);
    if (n.link) {
      setOpen(false);
      void navigate(n.link);
    }
  };

  const answer = (n: AppNotification, accept: boolean) =>
    void respondInvite(n.teamId!, accept)
      .then(() => markRead(n.id))
      .then(() => {
        refresh();
        if (accept) {
          setOpen(false);
          void navigate(`/team/${n.teamId}`);
        }
      })
      .catch(refresh);

  return (
    <div className="menu notif" ref={root}>
      <button
        type="button"
        className="icon-btn notif-trigger"
        aria-label={unread ? `알림 ${unread}개` : '알림'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={18} />
        {unread > 0 && <span className="notif-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="menu-panel notif-panel" role="dialog" aria-label="알림">
          <div className="notif-head">
            <strong>알림</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!unread}
              onClick={() => void markAllRead().then(refresh)}
            >
              모두 읽음
            </button>
          </div>
          {list.length === 0 ? (
            <p className="notif-empty">받은 알림이 없습니다.</p>
          ) : (
            <ul className="notif-list">
              {list.map((n) => (
                <li key={n.id} className={n.read ? 'notif-item' : 'notif-item unread'}>
                  <button type="button" className="notif-body" onClick={() => go(n)}>
                    <Avatar
                      url={n.actor?.avatarUrl ?? null}
                      name={n.actor?.name ?? 'E'}
                      size={28}
                    />
                    <span className="notif-text">
                      <span className="notif-message">{n.message}</span>
                      <span className="notif-time">{timeAgo(Date.parse(n.createdAt))}</span>
                    </span>
                  </button>
                  {n.pendingInvite && n.teamId && (
                    <div className="notif-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => answer(n, true)}
                      >
                        <Check size={14} />
                        수락
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => answer(n, false)}>
                        <X size={14} />
                        거절
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
