import { updateMeta, type ViewMode } from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import {
  Columns3,
  Command,
  Grid3x3,
  Map as MapIcon,
  Maximize,
  MessageCircle,
  MessageSquare,
  PanelRight,
  Plus,
  Redo2,
  Search,
  StickyNote,
  Table2,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSession, useSnapshot } from './context';
import { useDiagram, useReadOnly } from './diagram-context';
import { addEntityAt, jumpToEntity } from './navigate';
import { PANELS, togglePanel } from './panel-list';
import { savePref, useUi } from './ui';

interface Item {
  id: string;
  group: '명령' | '테이블' | '컬럼';
  label: string;
  /** 이름 외에 검색에 쓰는 말 */
  keywords?: string;
  sub?: string | undefined;
  keys?: string;
  icon: LucideIcon;
  run: () => void;
}

/** 이만큼만 보여 준다(큰 ERD에서 목록이 너무 길어지지 않게) */
const LIMIT = { 명령: 30, 테이블: 50, 컬럼: 30 } as const;

const VIEW_LABEL: Record<ViewMode, string> = { LP: '논리·물리', L: '논리', P: '물리' };
const VIEW_KEY: Record<ViewMode, string> = { LP: 'Q', L: 'W', P: 'E' };

/** Ctrl+K: 명령과 테이블을 한곳에서 찾아 실행한다. Ctrl+F는 테이블·컬럼만 찾는다 */
export function CommandPalette() {
  const mode = useUi((s) => s.palette);
  if (!mode) return null;
  return <PaletteDialog key={mode} mode={mode} />;
}

function PaletteDialog({ mode }: { mode: 'all' | 'tables' }) {
  const session = useSession();
  const { entities, meta } = useSnapshot();
  const rf = useReactFlow();
  const ro = useReadOnly();
  const diagram = useDiagram();
  const set = useUi((s) => s.set);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const close = () => set({ palette: null });

  const commands = useMemo<Item[]>(() => {
    if (mode === 'tables') return [];
    const ui = () => useUi.getState();
    const canWrite = ro === null;
    const versions =
      !!diagram && (diagram.diagram.role === 'EDITOR' || diagram.diagram.role === 'OWNER');
    const center = () => {
      const el = document.querySelector('.react-flow');
      const r = el?.getBoundingClientRect();
      return rf.screenToFlowPosition({
        x: (r?.left ?? 0) + (r?.width ?? 0) / 2,
        y: (r?.top ?? 0) + (r?.height ?? 0) / 2,
      });
    };
    const list: (Item | false)[] = [
      canWrite && {
        id: 'add-entity',
        group: '명령',
        label: '테이블 추가',
        keywords: '엔티티 새 만들기 table',
        keys: 'T',
        icon: Plus,
        run: () => addEntityAt(session, center(), meta.viewMode),
      },
      canWrite && {
        id: 'add-memo',
        group: '명령',
        label: '메모 추가',
        keywords: 'memo note',
        keys: 'M',
        icon: StickyNote,
        run: () => ui().setTool({ kind: 'memo' }),
      },
      ...PANELS.filter((p) => !p.server || diagram).map((p): Item => ({
        id: `panel-${p.key}`,
        group: '명령',
        label: p.key === 'history' && versions ? '버전 기록' : p.label,
        keywords: `패널 열기 ${p.key}`,
        icon: p.icon,
        run: () => togglePanel(p.key, versions),
      })),
      !!diagram && {
        id: 'panel-comments',
        group: '명령',
        label: '댓글',
        keywords: 'comment',
        icon: MessageSquare,
        run: () => togglePanel('comments', versions),
      },
      !!diagram && {
        id: 'panel-chat',
        group: '명령',
        label: '채팅',
        keywords: 'chat',
        icon: MessageCircle,
        run: () => togglePanel('chat', versions),
      },
      ...(ro === 'role'
        ? []
        : (['LP', 'L', 'P'] as const).map((m): Item => ({
            id: `view-${m}`,
            group: '명령',
            label: `보기: ${VIEW_LABEL[m]}`,
            keywords: '보기 모드 논리명 물리명 view',
            keys: VIEW_KEY[m],
            icon: Columns3,
            run: () => updateMeta(session.doc, { viewMode: m }),
          }))),
      {
        id: 'fit',
        group: '명령',
        label: '화면에 맞추기',
        keywords: '전체 보기 줌 fit',
        keys: 'Shift+1',
        icon: Maximize,
        run: () => void rf.fitView({ padding: '7%', maxZoom: 1, duration: 200 }),
      },
      {
        id: 'zoom-100',
        group: '명령',
        label: '100%로 보기',
        keywords: '줌 확대 원래 크기',
        keys: 'Shift+0',
        icon: Maximize,
        run: () => void rf.zoomTo(1, { duration: 200 }),
      },
      {
        id: 'grid',
        group: '명령',
        label: '그리드 켜기/끄기',
        keywords: '격자 grid',
        icon: Grid3x3,
        run: () => {
          savePref('grid', !ui().showGrid);
          set({ showGrid: !ui().showGrid });
        },
      },
      {
        id: 'minimap',
        group: '명령',
        label: '미니맵 켜기/끄기',
        keywords: 'minimap',
        icon: MapIcon,
        run: () => {
          savePref('minimap', !ui().showMinimap);
          set({ showMinimap: !ui().showMinimap });
        },
      },
      {
        id: 'inspector',
        group: '명령',
        label: '속성 패널 열기/닫기',
        keywords: 'inspector',
        icon: PanelRight,
        run: () => {
          const on = ui().panel ? true : !ui().showInspector;
          savePref('inspector', on);
          set({ showInspector: on, panel: null });
        },
      },
      canWrite && {
        id: 'undo',
        group: '명령',
        label: '실행 취소',
        keywords: 'undo 되돌리기',
        keys: 'Ctrl+Z',
        icon: Undo2,
        run: () => session.undo.undo(),
      },
      canWrite && {
        id: 'redo',
        group: '명령',
        label: '다시 실행',
        keywords: 'redo',
        keys: 'Ctrl+Shift+Z',
        icon: Redo2,
        run: () => session.undo.redo(),
      },
      {
        id: 'help',
        group: '명령',
        label: '단축키 보기',
        keywords: '도움말 help shortcut',
        keys: '?',
        icon: Command,
        run: () => set({ showHelp: true }),
      },
    ];
    return list.filter((x): x is Item => !!x);
  }, [mode, ro, diagram, rf, session, meta.viewMode, set]);

  const key = q.trim().toLowerCase();
  const { items, tableCount } = useMemo(() => {
    const hit = (...parts: (string | undefined)[]) =>
      !key || parts.some((p) => p?.toLowerCase().includes(key));
    const cmd = commands.filter((c) => hit(c.label, c.keywords)).slice(0, LIMIT.명령);
    const all = [...entities.values()];
    const tables = all.filter((e) => hit(e.name, e.pName, e.comment));
    const tableItems = tables.slice(0, LIMIT.테이블).map((e): Item => ({
      id: `t-${e.id}`,
      group: '테이블',
      label: e.name || e.pName,
      sub: e.name ? e.pName : undefined,
      icon: Table2,
      run: () => jumpToEntity(rf, e.id),
    }));
    // 컬럼은 두 글자 이상 입력했을 때만(목록이 너무 길어진다)
    const colItems: Item[] = [];
    if (key.length >= 2) {
      for (const e of all) {
        for (const c of e.columns) {
          if (colItems.length >= LIMIT.컬럼) break;
          if (hit(c.name, c.pName, c.comment))
            colItems.push({
              id: `c-${e.id}-${c.id}`,
              group: '컬럼',
              label: c.name || c.pName,
              sub: `${e.name || e.pName} · ${c.pName}`,
              icon: Columns3,
              run: () => jumpToEntity(rf, e.id, c.id),
            });
        }
      }
    }
    return { items: [...cmd, ...tableItems, ...colItems], tableCount: tables.length };
  }, [commands, entities, key, rf]);

  const current = Math.min(active, Math.max(items.length - 1, 0));
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${current}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const pick = (item: Item | undefined) => {
    if (!item) return;
    close();
    item.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') return void (e.preventDefault(), close());
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((current + 1) % Math.max(items.length, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((current - 1 + items.length) % Math.max(items.length, 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[current]);
    }
  };

  return (
    <div className="palette-backdrop" onMouseDown={close}>
      <div
        className="palette"
        role="dialog"
        aria-label={mode === 'tables' ? '테이블 찾기' : '명령 팔레트'}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <label className="palette-input">
          <Search size={16} />
          <input
            autoFocus
            value={q}
            placeholder={
              mode === 'tables'
                ? '테이블·컬럼 이름으로 찾기'
                : '명령 또는 테이블·컬럼 이름 (예: 내보내기, member)'
            }
            aria-label="찾을 말"
            aria-controls="palette-list"
            aria-activedescendant={items[current] ? `palette-${items[current].id}` : undefined}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <span className="palette-count" aria-live="polite">
            테이블 {tableCount} / {entities.size}
          </span>
        </label>
        {items.length === 0 ? (
          <p className="palette-empty">찾는 항목이 없습니다.</p>
        ) : (
          <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
            {items.map((it, i) => {
              const head = it.group !== items[i - 1]?.group ? it.group : null;
              return (
                <li key={it.id} role="presentation">
                  {head && <div className="palette-group">{head}</div>}
                  <div
                    id={`palette-${it.id}`}
                    role="option"
                    aria-selected={i === current}
                    data-index={i}
                    className={`palette-item${i === current ? ' on' : ''}`}
                    onMouseMove={() => i !== current && setActive(i)}
                    onClick={() => pick(it)}
                  >
                    <it.icon size={15} />
                    <span className="palette-label">{it.label}</span>
                    {it.sub && <span className="palette-sub">{it.sub}</span>}
                    {it.keys && <kbd className="kbd-right">{it.keys}</kbd>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> 이동
          </span>
          <span>
            <kbd>Enter</kbd> 실행
          </span>
          <span>
            <kbd>Esc</kbd> 닫기
          </span>
        </div>
      </div>
    </div>
  );
}
