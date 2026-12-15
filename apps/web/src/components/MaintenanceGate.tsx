import { Wrench } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, MAINTENANCE_EVENT } from '../api';
import { useAuth } from '../auth-context';
import { MaintenanceArt } from './MaintenanceArt';

const CHECK_MS = 60_000;
/** 점검 화면을 보는 동안: 끝나거나 문구가 바뀌면 바로 반영되게 자주 확인 */
const BLOCKED_CHECK_MS = 3_000;
const DEFAULT_MESSAGE = '서비스 점검 중입니다. 잠시 뒤에 다시 접속해 주세요.';

/**
 * 점검 모드: 관리자가 아니면 로그인 화면 말고는 점검 안내만 보인다.
 * 처음과 1분마다(점검 화면에서는 3초마다), 탭으로 돌아올 때, API가 점검 응답(503)을 줄 때 상태를 확인한다.
 * 끝나면 보던 주소를 새로 불러온다(점검 중에 배포된 새 버전으로 바뀌게)
 */
export function MaintenanceGate({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [state, setState] = useState<{ on: boolean; message: string }>({ on: false, message: '' });

  const blocked = state.on && !me?.isAdmin && location.pathname !== '/login';

  useEffect(() => {
    const check = () =>
      api<{ maintenance: { on: boolean; message: string } }>('/api/settings')
        .then(({ maintenance }) => {
          if (blocked && !maintenance.on) location.reload();
          else setState(maintenance);
        })
        .catch(() => {});
    void check();
    const timer = setInterval(check, blocked ? BLOCKED_CHECK_MS : CHECK_MS);
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(MAINTENANCE_EVENT, check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(MAINTENANCE_EVENT, check);
    };
  }, [blocked]);

  if (!blocked) {
    return (
      <>
        {state.on && me?.isAdmin && (
          <div className="maintenance-bar" role="status">
            <Wrench size={14} /> 점검 모드입니다. 관리자만 접속할 수 있습니다.
          </div>
        )}
        {children}
      </>
    );
  }
  return (
    <main className="maintenance-page">
      <MaintenanceArt />
      <h1>서비스 점검 중</h1>
      <p>{state.message || DEFAULT_MESSAGE}</p>
      {!me && (
        <a className="btn btn-sm" href="/login">
          관리자 로그인
        </a>
      )}
    </main>
  );
}
