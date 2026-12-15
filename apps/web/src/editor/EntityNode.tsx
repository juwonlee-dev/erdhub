import {
  addColumn,
  assignDomainByName,
  deleteColumn,
  setColumnPk,
  updateColumn,
  updateEntity,
  type ColumnData,
  type EntityData,
} from '@erdhub/domain';
import {
  Handle,
  NodeToolbar,
  Position,
  useViewportStore,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { KeyRound, Link2, Palette, Plus, Trash2, X } from 'lucide-react';
import {
  memo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { attempt, run, setTypeOrDefault } from './actions';
import { useFocusSoon } from './focus';
import { useLiveText } from './live-text';
import { usePeerMarks, type PeerMark } from './peer-context';
import { useSession } from './context';
import { suggestTypes } from './db-types';
import { nextCell, useMeta, type Move } from './meta-context';
import { ENTITY_COLORS, entityHeadStyle } from './palette';
import { deleteSelection } from './selection-actions';
import { useUi, type CellField } from './ui';
import { CommentBadge } from './CommentBadge';

export interface FkInfo {
  relationId: string;
  identifying: boolean;
}

export type EntityFlowNode = Node<{ entity: EntityData; fk: Record<string, FkInfo> }, 'entity'>;

const PLACEHOLDER: Record<CellField, string> = {
  name: '논리명',
  pName: '물리명',
  domain: '도메인',
  type: '타입',
  nullable: 'NULL',
  default: '기본값',
  comment: '코멘트',
};

/** 줌을 이만큼 줄이면 표 대신 큰 제목만 그린다(대형 ERD 성능) */
const BIG_TITLE_ZOOM = 0.45;

export const EntityNode = memo(function EntityNode({
  id,
  data,
  selected,
}: NodeProps<EntityFlowNode>) {
  const { entity, fk } = data;
  const { meta, fields, domainById, readOnly } = useMeta();
  const zoomedOut = useViewportStore((s) => s.transform[2] < BIG_TITLE_ZOOM);
  // 자동 정렬·이미지 내보내기 중에는 실제 크기(표 전체)로 그린다
  const far = useUi((s) => zoomedOut && !s.exporting);
  const editing = useUi((s) =>
    s.editing && 'entityId' in s.editing && s.editing.entityId === id ? s.editing : null,
  );
  const selectedColumnId = useUi((s) =>
    s.selectedColumn?.entityId === id ? s.selectedColumn.columnId : null,
  );
  // 선택이 바뀔 때 상관없는 엔티티는 다시 그리지 않게, 이 엔티티에 해당할 때만 값을 갖게 고른다
  const selectedRelation = useUi((s) => {
    const r = s.selection.relationIds.length === 1 ? s.selection.relationIds[0] : null;
    return r && Object.values(fk).some((i) => i.relationId === r) ? r : null;
  });
  const single = useUi(
    (s) => selected && s.selection.entityIds.length + s.selection.memoIds.length === 1,
  );
  // 버전 기록에서 보고 있는 버전의 바뀐 곳
  const vm = useUi((s) => s.versionMarks);
  const mark = vm?.entities[id];
  const set = useUi((s) => s.set);
  const session = useSession();
  const marks = usePeerMarks();
  const peer = marks.entities.get(id);
  const peerStyle = (m: PeerMark | undefined) =>
    m ? ({ '--peer': m.color } as CSSProperties) : undefined;

  const title = meta.viewMode === 'P' ? entity.pName : entity.name || entity.pName;

  if (far) {
    return (
      <div className={`entity far${selected ? ' selected' : ''}`}>
        <Handles />
        <div className="entity-head" style={entityHeadStyle(entity.color)}>
          <span className="big-title">{title}</span>
        </div>
      </div>
    );
  }

  const startEdit = (columnId: string, field: CellField) => {
    if (readOnly) return;
    set({
      editing: { kind: 'cell', entityId: id, columnId, field },
      selectedColumn: { entityId: id, columnId },
    });
  };

  const add = (pk: boolean) => {
    const columnId = run(() => addColumn(session.doc, id, { pk }));
    if (columnId) startEdit(columnId, fields[0] ?? 'pName');
  };

  return (
    <div
      className={`entity${selected ? ' selected' : ''}${peer ? ' peer' : ''}${mark ? ` vm-${mark}` : ''}`}
      style={peerStyle(peer)}
      data-testid={`entity-${entity.pName}`}
    >
      <Handles />
      <CommentBadge kind="entity" id={id} />
      {peer && (
        <span className="peer-tag" style={{ background: peer.color }}>
          {peer.name}
        </span>
      )}
      {!readOnly && (
        <NodeToolbar
          isVisible={selected && single && !editing}
          position={Position.Top}
          align="start"
          offset={6}
        >
          <div className="node-toolbar">
            <button type="button" title="PK 추가" aria-label="PK 추가" onClick={() => add(true)}>
              <KeyRound size={14} /> PK
            </button>
            <button
              type="button"
              title="컬럼 추가"
              aria-label="컬럼 추가"
              onClick={() => add(false)}
            >
              <Plus size={14} /> 컬럼
            </button>
            <ColorButton
              current={entity.color}
              onPick={(color) => run(() => updateEntity(session.doc, id, { color }))}
            />
            <button
              type="button"
              title="삭제 (Delete)"
              aria-label="엔티티 삭제"
              className="danger"
              onClick={() => deleteSelection(session)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </NodeToolbar>
      )}

      <div className="entity-head" style={entityHeadStyle(entity.color)}>
        {(['name', 'pName'] as const)
          .filter((f) =>
            meta.viewMode === 'LP' ? true : meta.viewMode === 'L' ? f === 'name' : f === 'pName',
          )
          .map((f) =>
            editing?.kind === 'title' && editing.field === f ? (
              <TitleEditor key={f} entity={entity} field={f} />
            ) : (
              <span
                key={f}
                className={`${f === 'pName' && meta.viewMode === 'LP' ? 'title-p' : 'title'}${marks.cells.has(`${id}:title:${f}`) ? ' peer-cell' : ''}`}
                style={peerStyle(marks.cells.get(`${id}:title:${f}`))}
                onDoubleClick={() =>
                  !readOnly && set({ editing: { kind: 'title', entityId: id, field: f } })
                }
              >
                {f === 'name' ? entity.name || entity.pName : entity.pName}
              </span>
            ),
          )}
      </div>

      <table className="entity-table">
        <tbody>
          {entity.columns.map((c) => {
            const info = fk[c.id];
            const rowClass = [
              'row',
              c.id === selectedColumnId ? 'row-selected' : '',
              info && info.relationId === selectedRelation ? 'row-rel' : '',
              vm?.columns[`${id}:${c.id}`] ? `vm-${vm.columns[`${id}:${c.id}`]}` : '',
            ].join(' ');
            return (
              <tr
                key={c.id}
                className={rowClass}
                onClick={() => set({ selectedColumn: { entityId: id, columnId: c.id } })}
              >
                <td className="key-cell">
                  <KeyIcon
                    column={c}
                    fk={info}
                    onToggle={() => run(() => setColumnPk(session.doc, id, c.id, !c.pk))}
                    readOnly={readOnly}
                  />
                </td>
                {fields.map((f) =>
                  editing?.kind === 'cell' && editing.columnId === c.id && editing.field === f ? (
                    <td key={f} className="cell editing">
                      <CellEditor entity={entity} column={c} field={f} />
                    </td>
                  ) : (
                    <td
                      key={f}
                      className={`cell cell-${f}${marks.cells.has(`${id}:${c.id}:${f}`) ? ' peer-cell' : ''}`}
                      style={peerStyle(marks.cells.get(`${id}:${c.id}:${f}`))}
                      onDoubleClick={() => startEdit(c.id, f)}
                      data-mismatch={f === 'type' && typeMismatch(c, domainById) ? '' : undefined}
                    >
                      <CellText
                        column={c}
                        field={f}
                        domainName={c.domainId ? domainById.get(c.domainId)?.name : undefined}
                      />
                    </td>
                  ),
                )}
                {!readOnly && selected && (
                  <td className="row-actions">
                    <button
                      type="button"
                      title="컬럼 삭제"
                      onClick={(e) => {
                        e.stopPropagation();
                        run(() => deleteColumn(session.doc, id, c.id));
                      }}
                    >
                      <X size={12} />
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {entity.columns.length === 0 && !readOnly && (
        <button type="button" className="entity-empty" onClick={() => add(false)}>
          <Plus size={12} /> 컬럼 추가
        </button>
      )}
    </div>
  );
});

/** 관계선이 붙을 자리. 연결은 관계 도구로만 하므로 보이지 않게 둔다 */
export function Handles() {
  return (
    <>
      <Handle
        type="target"
        position={Position.Left}
        className="hidden-handle"
        isConnectable={false}
      />
      <Handle
        type="source"
        position={Position.Right}
        className="hidden-handle"
        isConnectable={false}
      />
    </>
  );
}

function typeMismatch(c: ColumnData, domains: Map<string, { type: string }>) {
  if (!c.domainId) return false;
  const d = domains.get(c.domainId);
  return !!d && d.type !== c.type;
}

function KeyIcon({
  column,
  fk,
  onToggle,
  readOnly,
}: {
  column: ColumnData;
  fk: FkInfo | undefined;
  onToggle(): void;
  readOnly: boolean;
}) {
  const kind = column.pk ? (fk ? 'pfk' : 'pk') : fk ? 'fk' : 'none';
  const label = { pk: 'PK', pfk: 'PK·FK (식별 관계)', fk: 'FK', none: '' }[kind];
  const Icon = kind === 'fk' ? Link2 : KeyRound;
  return (
    <button
      type="button"
      className={`key key-${kind}`}
      title={fk ? label : column.pk ? 'PK 해제' : 'PK로 지정'}
      aria-label={label || 'PK로 지정'}
      disabled={readOnly || !!fk}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {kind !== 'none' && <Icon size={12} />}
    </button>
  );
}

function CellText({
  column,
  field,
  domainName,
}: {
  column: ColumnData;
  field: CellField;
  domainName: string | undefined;
}) {
  let text: string;
  switch (field) {
    case 'nullable':
      text = column.nullable ? 'NULL' : 'NOT NULL';
      break;
    case 'domain':
      text = domainName ?? '';
      break;
    case 'comment':
      text = column.comment.replace(/\s*\n\s*/g, ' ');
      break;
    default:
      text = column[field];
  }
  return text ? <>{text}</> : <span className="placeholder">{PLACEHOLDER[field]}</span>;
}

function ColorButton({ current, onPick }: { current: string; onPick(c: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="color-btn">
      <button type="button" title="색상" aria-label="색상" onClick={() => setOpen((o) => !o)}>
        <Palette size={14} />
      </button>
      {open && (
        <span className="swatches" onMouseLeave={() => setOpen(false)}>
          {Object.entries(ENTITY_COLORS).map(([name, rgb]) => (
            <button
              key={name}
              type="button"
              title={name}
              className={`swatch${name === current ? ' on' : ''}`}
              style={{ background: rgb ? `rgb(${rgb})` : 'var(--entity-head)' }}
              onClick={() => {
                onPick(name);
                setOpen(false);
              }}
            />
          ))}
        </span>
      )}
    </span>
  );
}

// ───────── 제목 편집 ─────────

function TitleEditor({ entity, field }: { entity: EntityData; field: 'name' | 'pName' }) {
  const set = useUi((s) => s.set);
  const { meta, fields } = useMeta();
  const {
    ref,
    value,
    change,
    finish: complete,
    revert,
  } = useLiveText<HTMLInputElement>({ kind: 'entity', entityId: entity.id, field }, entity[field]);
  const done = useRef(false);
  useFocusSoon(ref);

  const finish = () => {
    done.current = true;
    set({ editing: null });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      revert();
      return finish();
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      if (!complete()) return;
      done.current = true;
      if (e.key === 'Tab' && !e.shiftKey) {
        if (field === 'name' && meta.viewMode === 'LP') {
          set({ editing: { kind: 'title', entityId: entity.id, field: 'pName' } });
          return;
        }
        const first = entity.columns[0];
        if (first && fields[0]) {
          set({
            editing: { kind: 'cell', entityId: entity.id, columnId: first.id, field: fields[0] },
          });
          return;
        }
      }
      finish();
    }
  };

  return (
    <input
      ref={ref}
      className="title-input nodrag nopan"
      value={value}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => change(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (done.current) return;
        if (!complete()) revert();
        set({ editing: null });
      }}
      aria-label={field === 'name' ? '엔티티 논리명' : '엔티티 물리명'}
      placeholder={field === 'name' ? '논리명' : '물리명'}
      size={Math.max(6, value.length + 1)}
    />
  );
}

// ───────── 셀 편집 ─────────

/** 셀 편집기가 쓰는 값 다루기(실시간 텍스트 칸과 확정형 칸이 같은 모양) */
interface CellValue {
  value: string;
  change(v: string): void;
  /** 저장. 검증에 실패하면 false(편집을 계속) */
  commit(v: string): boolean;
  cancel(): void;
}

interface CellProps {
  entity: EntityData;
  column: ColumnData;
  field: CellField;
}

/** 글자마다 문서에 쓰는 칸(상대에게 실시간으로 보인다) */
const LIVE_FIELDS = new Set<CellField>(['name', 'pName', 'comment']);

function CellEditor(props: CellProps) {
  return LIVE_FIELDS.has(props.field) ? <LiveCell {...props} /> : <PlainCell {...props} />;
}

function LiveCell(props: CellProps) {
  const { entity, column } = props;
  const field = props.field as 'name' | 'pName' | 'comment';
  const { ref, value, change, finish, revert } = useLiveText<HTMLInputElement>(
    { kind: 'column', entityId: entity.id, columnId: column.id, field },
    column[field],
  );
  return (
    <CellView
      {...props}
      inputRef={ref}
      text={{ value, change, commit: () => finish(), cancel: revert }}
    />
  );
}

/** 도메인·타입·기본값·NULL: 자동완성과 도메인 연동이 있어 마칠 때 한 번에 저장 */
function PlainCell(props: CellProps) {
  const { entity, column, field } = props;
  const session = useSession();
  const { domainById } = useMeta();
  const domainName = column.domainId ? domainById.get(column.domainId)?.name : undefined;
  const [value, setValue] = useState(() =>
    field === 'domain' ? (domainName ?? '') : field === 'nullable' ? '' : column[field],
  );
  const ref = useRef<HTMLInputElement>(null);

  const commit = (v: string): boolean => {
    const doc = session.doc;
    switch (field) {
      case 'domain':
        if (v.trim() === (domainName ?? '')) return true;
        return attempt(() => assignDomainByName(doc, entity.id, column.id, v));
      case 'type':
      case 'default':
        if (v === column[field]) return true;
        return setTypeOrDefault(
          doc,
          entity.id,
          column,
          field,
          v,
          column.domainId ? domainById.get(column.domainId) : undefined,
        );
      default:
        return true;
    }
  };

  return (
    <CellView
      {...props}
      inputRef={ref}
      text={{ value, change: setValue, commit, cancel: () => {} }}
    />
  );
}

function CellView({
  entity,
  column,
  field,
  text,
  inputRef,
}: CellProps & { text: CellValue; inputRef: RefObject<HTMLInputElement | null> }) {
  const session = useSession();
  const set = useUi((s) => s.set);
  const { fields, domains, meta } = useMeta();
  const { value } = text;
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const done = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useFocusSoon(field === 'nullable' ? toggle : inputRef);

  const suggestions =
    !typed || (field !== 'domain' && field !== 'type')
      ? []
      : field === 'type'
        ? suggestTypes(meta.dialect, value).slice(0, 8)
        : domains
            .filter(
              (d) => d.name.toLowerCase().includes(value.trim().toLowerCase()) && d.name !== value,
            )
            .map((d) => d.name)
            .slice(0, 8);

  const go = (move: Move) => {
    const cols = entity.columns;
    const row = cols.findIndex((c) => c.id === column.id);
    const target = nextCell(cols.length, fields.length, row, fields.indexOf(field), move);
    done.current = true;
    if (target === null) return set({ editing: null });
    if (target === 'new') {
      const id = run(() => addColumn(session.doc, entity.id, {}));
      if (!id) return set({ editing: null });
      const f = move === 'down' ? field : fields[0]!;
      return set({
        editing: { kind: 'cell', entityId: entity.id, columnId: id, field: f },
        selectedColumn: { entityId: entity.id, columnId: id },
      });
    }
    const next = cols[target.row]!;
    set({
      editing: { kind: 'cell', entityId: entity.id, columnId: next.id, field: fields[target.col]! },
      selectedColumn: { entityId: entity.id, columnId: next.id },
    });
  };

  const commitAndGo = (move: Move, v = value) => {
    if (text.commit(v)) go(move);
  };

  const toggleNull = () => {
    if (column.pk) {
      useUi.getState().toast('PK 컬럼은 NULL을 허용할 수 없습니다.', { tone: 'error' });
      return;
    }
    run(() => updateColumn(session.doc, entity.id, column.id, { nullable: !column.nullable }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const el = inputRef.current;
    const atStart = !el || (el.selectionStart === 0 && el.selectionEnd === 0);
    const atEnd =
      !el || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        text.cancel();
        done.current = true;
        set({ editing: null });
        return;
      case 'Enter':
        e.preventDefault();
        if (active >= 0 && suggestions[active]) {
          text.change(suggestions[active]);
          commitAndGo('right', suggestions[active]);
        } else commitAndGo('right');
        return;
      case 'Tab':
        e.preventDefault();
        commitAndGo(e.shiftKey ? 'left' : 'right');
        return;
      case 'ArrowDown':
        e.preventDefault();
        if (suggestions.length) setActive((a) => Math.min(a + 1, suggestions.length - 1));
        else commitAndGo('down');
        return;
      case 'ArrowUp':
        e.preventDefault();
        if (suggestions.length && active >= 0) setActive((a) => a - 1);
        else commitAndGo('up');
        return;
      case 'ArrowLeft':
        if (atStart) {
          e.preventDefault();
          commitAndGo('left');
        }
        return;
      case 'ArrowRight':
        if (atEnd) {
          e.preventDefault();
          commitAndGo('right');
        }
        return;
      case ' ':
        if (field === 'nullable') {
          e.preventDefault();
          toggleNull();
        }
        return;
    }
  };

  const onBlur = () => {
    if (done.current) return;
    if (!text.commit(value)) text.cancel();
    set({ editing: null });
  };

  if (field === 'nullable') {
    return (
      <button
        type="button"
        ref={toggle}
        className="null-toggle nodrag"
        autoFocus
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onClick={toggleNull}
        aria-label="NULL 허용 전환 (Space)"
      >
        {column.nullable ? 'NULL' : 'NOT NULL'}
      </button>
    );
  }

  return (
    <span className="cell-editor">
      <input
        ref={inputRef}
        className="cell-input nodrag nopan"
        value={value}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          text.change(e.target.value);
          setTyped(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        placeholder={PLACEHOLDER[field]}
        aria-label={PLACEHOLDER[field]}
        size={Math.max(4, value.length + 1)}
        spellCheck={false}
        autoComplete="off"
      />
      {suggestions.length > 0 && (
        <ul className="suggest nowheel" role="listbox">
          {suggestions.map((s, i) => (
            <li
              key={s}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                text.change(s);
                commitAndGo('right', s);
              }}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
