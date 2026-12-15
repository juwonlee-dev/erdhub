import { Avatar } from '../components/Avatar';
import { usePeers } from './context';
import type { Peer } from './presence';
import { useUi } from './ui';

const MAX = 4;

/** 접속 중인 사람(사람마다 고유 색). 누르면 그 사람 화면을 따라간다(다시 누르면 해제) */
export function Participants() {
  const peers = usePeers();
  const following = useUi((s) => s.following);
  const set = useUi((s) => s.set);
  // 같은 사람이 여러 탭으로 들어오면 한 번만
  const people = new Map<string, Peer>();
  for (const p of peers) people.set(p.user.id ?? `c${p.clientId}`, p);
  const list = [...people.values()];
  if (!list.length) return null;

  return (
    <div className="participants" aria-label={`접속 중 ${list.length}명`}>
      {list.slice(0, MAX).map((p) => (
        <button
          key={p.clientId}
          type="button"
          className={following === p.clientId ? 'participant following' : 'participant'}
          style={{
            borderColor: p.user.color,
            // 따라가는 사람은 그 사람 색 고리로 표시
            ...(following === p.clientId && {
              boxShadow: `0 0 0 2px var(--surface), 0 0 0 4px ${p.user.color}`,
            }),
          }}
          aria-pressed={following === p.clientId}
          aria-label={`${p.user.name} 따라가기`}
          title={
            following === p.clientId
              ? `${p.user.name} — 눌러서 따라가기 멈춤`
              : `${p.user.name} — 눌러서 이 사람 화면 따라가기`
          }
          onClick={() => {
            if (following === p.clientId) return set({ following: null });
            // 이동은 Follow가 부드럽게 따라간다
            set({ following: p.clientId });
          }}
        >
          <Avatar url={p.user.avatarUrl} name={p.user.name} size={26} />
        </button>
      ))}
      {list.length > MAX && <span className="participant more">+{list.length - MAX}</span>}
    </div>
  );
}
