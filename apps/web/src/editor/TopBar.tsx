import { updateMeta, VIEW_MODES, type DisplayOptions, type ViewMode } from '@erdhub/domain';
import { DIALECT_LABELS, DIALECTS } from '@erdhub/sql';
import {
  Check,
  MessageCircle,
  MessageSquare,
  Wrench,
  CircleHelp,
  Columns3,
  Flag,
  Lock,
  LockOpen,
  PanelRight,
  Redo2,
  Search,
  Settings,
  Undo2,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '../auth-context';
import { LogoMark } from '../components/Logo';
import { useChatUnread } from './chat-unread';
import { useComments } from './comments-store';
import { ReportDialog } from './ReportDialog';
import { Menu } from '../components/Menu';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { useSession, useSnapshot } from './context';
import { useDiagram, useReadOnly } from './diagram-context';
import { DiagramSettings } from './DiagramSettings';
import { ShareDialog } from './ShareDialog';
import { Participants } from './Participants';
import { SaveStatus } from './SaveStatus';
import { PANELS, togglePanel } from './panel-list';
import { savePref, useUi, type Panel } from './ui';

const VIEW_LABEL: Record<ViewMode, string> = { LP: '논리·물리', L: '논리', P: '물리' };
const VIEW_KEY: Record<ViewMode, string> = { LP: 'Q', L: 'W', P: 'E' };
const DISPLAY_LABEL: Record<keyof DisplayOptions, string> = {
  domain: '도메인',
  type: '타입',
  nullable: 'NULL 여부',
  default: '기본값',
  comment: '코멘트',
};

export function TopBar({ title }: { title: string }) {
  const session = useSession();
  const { meta, canUndo, canRedo } = useSnapshot();
  const { me } = useAuth();
  const [reporting, setReporting] = useState(false);
  const showInspector = useUi((s) => s.showInspector);
  const set = useUi((s) => s.set);
  const location = useLocation();
  const diagram = useDiagram();
  const ro = useReadOnly();
  // 서버 ERD 편집자는 히스토리 대신 버전 기록 화면
  const versions =
    !!diagram && (diagram.diagram.role === 'EDITOR' || diagram.diagram.role === 'OWNER');
  /** 문서를 고칠 수 없음(권한) — 잠금은 잠금 해제 버튼만 쓸 수 있다 */
  const noWrite = ro === 'role';
  const [settings, setSettings] = useState(false);
  const [sharing, setSharing] = useState(false);
  const panel = useUi((s) => s.panel);
  const openComments = useComments((s) => s.threads.filter((t) => !t.resolved).length);
  const unreadChat = useChatUnread(
    diagram && !diagram.diagram.pending ? diagram.diagram.id : null,
    panel === 'chat',
  );
  const toggle = (p: Panel) => set({ panel: panel === p ? null : p, commentFocus: null });

  return (
    <header className="editor-top">
      <Link to="/" className="logo" title="홈으로">
        <LogoMark size={26} />
      </Link>
      <div className="doc-title">
        {diagram ? (
          <button
            type="button"
            className="name name-btn"
            title="ERD 설정"
            onClick={() => setSettings(true)}
          >
            {title}
          </button>
        ) : (
          <span className="name">{title}</span>
        )}
        <SaveStatus />
      </div>

      {ro === null && (
        <div className="top-group">
          <button
            type="button"
            className="icon-btn"
            title="실행 취소 (Ctrl+Z)"
            aria-label="실행 취소"
            disabled={!canUndo}
            onClick={() => session.undo.undo()}
          >
            <Undo2 size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="다시 실행 (Ctrl+Shift+Z)"
            aria-label="다시 실행"
            disabled={!canRedo}
            onClick={() => session.undo.redo()}
          >
            <Redo2 size={18} />
          </button>
        </div>
      )}

      <div className="segmented small hide-narrow" role="radiogroup" aria-label="보기 모드">
        {VIEW_MODES.map((m) => (
          <label key={m} title={`${VIEW_LABEL[m]} (${VIEW_KEY[m]})`}>
            <input
              type="radio"
              name="viewMode"
              checked={meta.viewMode === m}
              disabled={noWrite}
              onChange={() => updateMeta(session.doc, { viewMode: m })}
            />
            {VIEW_LABEL[m]}
          </label>
        ))}
      </div>

      {!noWrite && (
        <Menu
          label="표시 항목"
          triggerClass="icon-btn hide-mobile"
          trigger={<Columns3 size={18} />}
        >
          <div className="menu-header">
            <div className="name">보기 모드</div>
          </div>
          {VIEW_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="menuitemradio"
              aria-checked={meta.viewMode === m}
              className="menu-item"
              onClick={() => updateMeta(session.doc, { viewMode: m })}
            >
              {VIEW_LABEL[m]}
              <kbd className="kbd-right">{VIEW_KEY[m]}</kbd>
              {meta.viewMode === m && <Check size={16} className="check" />}
            </button>
          ))}
          <div className="menu-sep" />
          <div className="menu-header">
            <div className="name">컬럼 표시</div>
          </div>
          {(Object.keys(DISPLAY_LABEL) as (keyof DisplayOptions)[]).map((k) => (
            <button
              key={k}
              type="button"
              role="menuitemcheckbox"
              aria-checked={meta.display[k]}
              className="menu-item"
              onClick={(e) => {
                e.stopPropagation();
                updateMeta(session.doc, { display: { ...meta.display, [k]: !meta.display[k] } });
              }}
            >
              {DISPLAY_LABEL[k]}
              {meta.display[k] && <Check size={16} className="check" />}
            </button>
          ))}
          <div className="menu-sep" />
          <div className="menu-header">
            <div className="name">대상 DB</div>
          </div>
          {DIALECTS.map((d) => (
            <button
              key={d}
              type="button"
              role="menuitemradio"
              aria-checked={meta.dialect === d}
              className="menu-item"
              onClick={() => updateMeta(session.doc, { dialect: d })}
            >
              {DIALECT_LABELS[d]}
              {meta.dialect === d && <Check size={16} className="check" />}
            </button>
          ))}
        </Menu>
      )}
      {diagram && (
        <>
          <button
            type="button"
            className={`icon-btn count-btn${panel === 'comments' ? ' on' : ''}`}
            title="댓글"
            aria-label={openComments ? `댓글 (열린 댓글 ${openComments}개)` : '댓글'}
            aria-pressed={panel === 'comments'}
            onClick={() => toggle('comments')}
          >
            <MessageSquare size={18} />
            {openComments > 0 && <span className="btn-count">{openComments}</span>}
          </button>
          <button
            type="button"
            className={`icon-btn count-btn${panel === 'chat' ? ' on' : ''}`}
            title="채팅"
            aria-label={unreadChat ? `채팅 (읽지 않은 메시지 ${unreadChat}개)` : '채팅'}
            aria-pressed={panel === 'chat'}
            onClick={() => toggle('chat')}
          >
            <MessageCircle size={18} />
            {unreadChat > 0 && (
              <span className="btn-count unread">{unreadChat > 9 ? '9+' : unreadChat}</span>
            )}
          </button>
        </>
      )}
      <Menu label="도구" triggerClass="icon-btn" trigger={<Wrench size={18} />}>
        {PANELS.filter((p) => !p.server || diagram).map((p) => (
          <button
            key={p.key}
            type="button"
            role="menuitemradio"
            aria-checked={panel === p.key}
            className="menu-item"
            onClick={() => togglePanel(p.key, versions)}
          >
            <p.icon size={16} />
            {p.key === 'history' && versions ? '버전 기록' : p.label}
            {panel === p.key && <Check size={16} className="check" />}
          </button>
        ))}
        {diagram && me && diagram.diagram.owner.id !== me.id && (
          <>
            <div className="menu-sep" />
            <button
              type="button"
              role="menuitem"
              className="menu-item danger"
              onClick={() => setReporting(true)}
            >
              <Flag size={16} />이 ERD 신고
            </button>
          </>
        )}
      </Menu>
      {diagram && reporting && (
        <ReportDialog id={diagram.diagram.id} open onClose={() => setReporting(false)} />
      )}
      {!noWrite && (
        <button
          type="button"
          className={`icon-btn${meta.locked ? ' on' : ' hide-mobile'}`}
          title={meta.locked ? '잠금 해제' : '잠금 — 실수로 고치지 않게 편집을 막습니다'}
          aria-label={meta.locked ? '잠금 해제' : '잠금'}
          aria-pressed={meta.locked}
          onClick={() => updateMeta(session.doc, { locked: !meta.locked })}
        >
          {meta.locked ? <Lock size={18} /> : <LockOpen size={18} />}
        </button>
      )}

      <span className="top-spacer" />
      <Participants />

      <button
        type="button"
        className="icon-btn hide-mobile"
        title="명령·테이블 찾기 (Ctrl+K)"
        aria-label="명령·테이블 찾기"
        onClick={() => set({ palette: 'all' })}
      >
        <Search size={18} />
      </button>
      <button
        type="button"
        className="icon-btn hide-narrow"
        title="단축키 (?)"
        aria-label="단축키"
        onClick={() => set({ showHelp: true })}
      >
        <CircleHelp size={18} />
      </button>
      <button
        type="button"
        className={`icon-btn${showInspector ? ' on' : ''}`}
        title="속성 패널"
        aria-label="속성 패널"
        aria-pressed={showInspector && !panel}
        onClick={() => {
          // 도구 패널이 열려 있으면 속성 패널로 바꾼다
          const on = panel ? true : !showInspector;
          savePref('inspector', on);
          set({ showInspector: on, panel: null });
        }}
      >
        <PanelRight size={18} />
      </button>
      {diagram && (
        <button
          type="button"
          className="icon-btn hide-mobile"
          title="ERD 설정"
          aria-label="ERD 설정"
          onClick={() => setSettings(true)}
        >
          <Settings size={18} />
        </button>
      )}
      {diagram && !diagram.diagram.pending && me && (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setSharing(true)}>
          공유
        </button>
      )}
      {me && (
        <span className="hide-mobile">
          <NotificationBell />
        </span>
      )}
      {me ? (
        <span className="hide-mobile">
          <UserMenu me={me} />
        </span>
      ) : (
        <Link
          to={`/login?returnTo=${encodeURIComponent(location.pathname)}`}
          className="btn btn-primary btn-sm"
        >
          로그인
        </Link>
      )}
      <DiagramSettings open={settings} onClose={() => setSettings(false)} />
      <ShareDialog open={sharing} onClose={() => setSharing(false)} />
    </header>
  );
}
