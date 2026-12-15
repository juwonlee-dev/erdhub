import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, loginUrl } from '../api';
import { useAuth } from '../auth-context';
import { LogoMark } from '../components/Logo';
import { DIAGRAM_CREATED, getDiagram, isOffline, type Diagram } from '../diagrams';
import { Canvas } from './Canvas';
import { DiscussionSync } from './CommentBadge';
import { CopyBanner } from './CopyBanner';
import { SessionContext } from './context';
import { DiagramContext } from './diagram-context';
import './editor.css';
import { HelpDialog } from './HelpDialog';
import { Inspector } from './Inspector';
import { PanelView } from './Panels';
import { useMedia } from './media';
import { colorFor } from './presence';
import { DiagramSession } from './session';
import { Toasts } from './Toasts';
import { Toolbar } from './Toolbar';
import { VersionHistory } from './VersionHistory';
import { ThumbnailSaver } from './ThumbnailSaver';
import { BusyOverlay } from './BusyOverlay';
import { CommandPalette } from './CommandPalette';
import { TopBar } from './TopBar';
import { useUi } from './ui';

function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · ERDHub`;
    return () => {
      document.title = 'ERDHub';
    };
  }, [title]);
}

function Shell({ session, title }: { session: DiagramSession; title: string }) {
  // 좁은 화면에서는 속성 패널이 캔버스를 덮으므로 무언가 선택했을 때만 띄운다
  const narrow = useMedia('(max-width: 900px)');
  const hasSelection = useUi(
    (s) =>
      s.selection.entityIds.length + s.selection.memoIds.length + s.selection.relationIds.length >
      0,
  );
  const panel = useUi((s) => s.panel);
  const inspectorOn = useUi((s) => s.showInspector);
  const versions = useUi((s) => s.versions);
  const showInspector = !panel && inspectorOn && (!narrow || hasSelection);
  useTitle(title);
  return (
    <SessionContext value={session}>
      <ReactFlowProvider>
        {versions ? (
          <VersionHistory />
        ) : (
          <div className={`editor${showInspector || panel ? ' with-inspector' : ''}`}>
            <TopBar title={title} />
            <CopyBanner />
            <div className="editor-body">
              <Toolbar />
              <Canvas />
              {panel ? <PanelView key={panel} panel={panel} /> : showInspector && <Inspector />}
            </div>
          </div>
        )}
        <div className="editor-overlays">
          <Toasts />
          <HelpDialog />
          <ThumbnailSaver />
          <BusyOverlay />
          <CommandPalette />
          <DiscussionSync />
        </div>
      </ReactFlowProvider>
    </SessionContext>
  );
}

/** 로그인 없이 쓰는, 이 브라우저에만 저장되는 ERD */
export function LocalEditorPage() {
  const [session, setSession] = useState<DiagramSession | null>(null);
  useEffect(() => {
    const s = new DiagramSession({ localName: 'erdhub-local' });
    let alive = true;
    void s.ready.then(() => alive && setSession(s));
    return () => {
      alive = false;
      setSession(null);
      s.destroy();
    };
  }, []);
  if (!session) return <div className="editor-loading">불러오는 중…</div>;
  return <Shell session={session} title="로컬 ERD" />;
}

function Blocked({ children }: { children: ReactNode }) {
  return (
    <div className="editor-blocked">
      <Link to="/" className="logo" aria-label="홈으로">
        <LogoMark size={32} />
      </Link>
      {children}
    </div>
  );
}

/** 서버 ERD(/d/:id): 실시간 협업 + 오프라인 편집 */
export function DiagramEditorPage() {
  const { id = '' } = useParams();
  // ERD가 바뀌면 상태를 처음부터 다시 만든다
  return <DiagramEditor key={id} id={id} />;
}

function DiagramEditor({ id }: { id: string }) {
  const { me } = useAuth();
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [session, setSession] = useState<DiagramSession | null>(null);

  useEffect(() => {
    let alive = true;
    getDiagram(id)
      .then(({ diagram: d }) => alive && setDiagram(d))
      .catch(
        (e: unknown) =>
          alive && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e))),
      );
    return () => {
      alive = false;
    };
  }, [id, me?.id]);

  const ready = diagram !== null && me !== undefined;
  const pending = !!diagram?.pending;
  useEffect(() => {
    if (!ready) return;
    const user = me
      ? { id: me.id, name: me.name, avatarUrl: me.avatarUrl, color: colorFor(me.id) }
      : { id: null, name: '익명', avatarUrl: null, color: colorFor(String(Math.random())) };
    const s = new DiagramSession({ room: { id, user, connect: !pending } });
    let alive = true;
    void s.ready.then(() => alive && setSession(s));
    // 오프라인에서 만든 ERD가 서버에 생기면 그때 연결
    const onCreated = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) return;
      s.connect();
      setDiagram((d) => (d ? { ...d, pending: false } : d));
    };
    window.addEventListener(DIAGRAM_CREATED, onCreated);
    return () => {
      alive = false;
      window.removeEventListener(DIAGRAM_CREATED, onCreated);
      setSession(null);
      s.destroy();
    };
    // 세션은 ERD·사용자가 바뀔 때만 새로 만든다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready, me?.id]);

  if (error) {
    const needLogin = error.status === 401;
    return (
      <Blocked>
        <h1>
          {needLogin
            ? '로그인이 필요합니다'
            : error.status === 403
              ? '이 ERD를 볼 권한이 없습니다'
              : error.status === 404
                ? 'ERD를 찾을 수 없습니다'
                : isOffline(error)
                  ? '오프라인입니다'
                  : '불러오지 못했습니다'}
        </h1>
        <p>
          {needLogin
            ? '공유받은 ERD를 보려면 로그인하세요.'
            : error.status === 403
              ? '소유자에게 공유를 요청하세요.'
              : error.status === 404
                ? '삭제되었거나 주소가 잘못되었습니다.'
                : isOffline(error)
                  ? '이 브라우저에서 연 적 없는 ERD는 연결된 뒤에 열 수 있습니다.'
                  : error.message}
        </p>
        {needLogin ? (
          <a className="btn btn-primary" href={loginUrl(`/d/${id}`)}>
            로그인
          </a>
        ) : (
          <Link className="btn btn-secondary" to="/">
            내 ERD로
          </Link>
        )}
      </Blocked>
    );
  }
  if (!diagram || !session) return <div className="editor-loading">불러오는 중…</div>;
  return (
    <DiagramContext value={{ diagram, setDiagram }}>
      <Shell session={session} title={diagram.name} />
    </DiagramContext>
  );
}
