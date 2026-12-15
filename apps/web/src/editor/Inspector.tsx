import {
  assignDomainByName,
  CARDINALITIES,
  deleteColumn,
  moveColumn,
  setColumnPk,
  updateColumn,
  updateEntity,
  updateConnector,
  updateMemo,
  updateRelation,
  ARROW_STYLES,
  FRAGMENT_KINDS,
  LIFELINE_KINDS,
  shapeSpec,
  type ArrowStyle,
  type Cardinality,
  type ColumnData,
  type EntityData,
} from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowUp,
  Trash2,
  X,
} from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { attempt, run, setTypeOrDefault } from './actions';
import { useSession, useSnapshot } from './context';
import { DB_TYPES } from './db-types';
import { ENTITY_COLORS, MEMO_COLORS, SHAPE_PALETTE } from './palette';
import { colorPatch } from './shape-geom';
import {
  alignBoxes,
  applyMoves,
  deleteSelection,
  type AlignMode,
  type Box,
} from './selection-actions';
import { CARDINALITY_LABEL } from './cardinality';
import { CardinalityIcon } from './tools';
import { useReadOnly } from './diagram-context';
import { savePref, useUi } from './ui';

export function Inspector() {
  const snap = useSnapshot();
  const selection = useUi((s) => s.selection);
  const selectedColumn = useUi((s) => s.selectedColumn);
  const set = useUi((s) => s.set);
  const readOnly = useReadOnly() !== null;
  const total =
    selection.entityIds.length +
    selection.memoIds.length +
    selection.relationIds.length +
    selection.connectorIds.length;

  let body: ReactNode;
  if (total === 0) {
    body = <p className="insp-empty">엔티티·관계·메모·도형을 선택하면 속성을 볼 수 있습니다.</p>;
  } else if (total > 1) {
    body = <MultiPanel />;
  } else if (selection.entityIds[0]) {
    const e = snap.entities.get(selection.entityIds[0]);
    const col =
      e && selectedColumn?.entityId === e.id
        ? e.columns.find((c) => c.id === selectedColumn.columnId)
        : undefined;
    body =
      e &&
      (col ? (
        <ColumnPanel key={col.id} entity={e} column={col} />
      ) : (
        <EntityPanel key={e.id} entity={e} />
      ));
  } else if (selection.relationIds[0]) {
    body = <RelationPanel id={selection.relationIds[0]} />;
  } else if (selection.memoIds[0]) {
    body =
      snap.memos.get(selection.memoIds[0])?.shape === 'memo' ? (
        <MemoPanel id={selection.memoIds[0]} />
      ) : (
        <ShapePanel key={selection.memoIds[0]} id={selection.memoIds[0]} />
      );
  } else if (selection.connectorIds[0]) {
    body = <ConnectorPanel key={selection.connectorIds[0]} id={selection.connectorIds[0]} />;
  }

  return (
    <aside className="inspector" aria-label="속성">
      <div className="insp-head">
        <h2>속성</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="속성 패널 닫기"
          onClick={() => {
            savePref('inspector', false);
            set({ showInspector: false });
          }}
        >
          <X size={16} />
        </button>
      </div>
      {/* 읽기 전용이면 입력·버튼을 모두 막는다(보기만) */}
      <fieldset className="insp-body" disabled={readOnly}>
        {body}
      </fieldset>
    </aside>
  );
}

// ───────── 공용 입력 ─────────

/** Enter·포커스 이동 시 저장하는 텍스트 칸. 실패하면 원래 값으로 되돌린다 */
function TextField({
  label,
  value,
  onCommit,
  multiline,
  list,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit(v: string): unknown;
  multiline?: boolean;
  list?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const v = draft ?? value;
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commit();
    }
    if (e.key === 'Escape') setDraft(null);
  };
  return (
    <label className="field">
      <span className="label">{label}</span>
      {multiline ? (
        <textarea
          className="textarea"
          rows={3}
          value={v}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
      ) : (
        <input
          className="input"
          value={v}
          list={list}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
          spellCheck={false}
        />
      )}
    </label>
  );
}

function Check({
  label,
  checked,
  disabled,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(v: boolean): void;
  hint?: string | undefined;
}) {
  return (
    <label className={`check${disabled ? ' disabled' : ''}`} title={hint}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

// ───────── 엔티티 ─────────

function EntityPanel({ entity: e }: { entity: EntityData }) {
  const session = useSession();
  const set = useUi((s) => s.set);
  const upd = (patch: Parameters<typeof updateEntity>[2]) =>
    run(() => updateEntity(session.doc, e.id, patch));
  return (
    <div className="insp-section">
      <h3>엔티티</h3>
      <TextField label="논리명" value={e.name} onCommit={(name) => upd({ name })} />
      <TextField label="물리명" value={e.pName} onCommit={(pName) => upd({ pName })} />
      <TextField
        label="코멘트"
        value={e.comment}
        onCommit={(comment) => upd({ comment })}
        multiline
        placeholder="테이블 설명 (DDL COMMENT)"
      />
      <div className="field">
        <span className="label">색상</span>
        <div className="swatch-row">
          {Object.entries(ENTITY_COLORS).map(([name, rgb]) => (
            <button
              key={name}
              type="button"
              title={name}
              aria-label={`색상 ${name}`}
              className={`swatch${e.color === name ? ' on' : ''}`}
              style={{ background: rgb ? `rgb(${rgb})` : 'var(--entity-head)' }}
              onClick={() => upd({ color: name })}
            />
          ))}
        </div>
      </div>
      <div className="field">
        <span className="label">컬럼 {e.columns.length}개</span>
        <ul className="col-list">
          {e.columns.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => set({ selectedColumn: { entityId: e.id, columnId: c.id } })}
              >
                {c.pk && <span className="pk-badge">PK</span>}
                <span className="col-name">{c.pName}</span>
                <span className="col-type">{c.type}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 엔티티 삭제
      </button>
    </div>
  );
}

// ───────── 컬럼 ─────────

function ColumnPanel({ entity: e, column: c }: { entity: EntityData; column: ColumnData }) {
  const session = useSession();
  const snap = useSnapshot();
  const set = useUi((s) => s.set);
  const doc = session.doc;
  const fk = snap.relations.find(
    (r) => r.childId === e.id && r.mappings.some((m) => m.childColumnId === c.id),
  );
  const upd = (patch: Parameters<typeof updateColumn>[3]) =>
    run(() => updateColumn(doc, e.id, c.id, patch));
  const dom = c.domainId ? snap.domains.find((d) => d.id === c.domainId) : undefined;
  const domain = dom?.name ?? '';
  const block = e.columns.filter((x) => x.pk === c.pk);
  const idx = block.findIndex((x) => x.id === c.id);

  return (
    <div className="insp-section">
      <button type="button" className="insp-back" onClick={() => set({ selectedColumn: null })}>
        ← {e.name || e.pName}
      </button>
      <h3>컬럼</h3>
      <TextField label="논리명" value={c.name} onCommit={(name) => upd({ name })} />
      <TextField label="물리명" value={c.pName} onCommit={(pName) => upd({ pName })} />
      <datalist id="insp-domains">
        {snap.domains.map((d) => (
          <option key={d.id} value={d.name} />
        ))}
      </datalist>
      <TextField
        label="도메인"
        value={domain}
        list="insp-domains"
        placeholder="없음"
        onCommit={(name) => run(() => assignDomainByName(doc, e.id, c.id, name))}
      />
      <datalist id="insp-types">
        {(DB_TYPES[snap.meta.dialect] ?? []).map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <TextField
        label="타입"
        value={c.type}
        list="insp-types"
        onCommit={(v) => setTypeOrDefault(doc, e.id, c, 'type', v, dom)}
      />
      <TextField
        label="기본값"
        value={c.default}
        onCommit={(v) => setTypeOrDefault(doc, e.id, c, 'default', v, dom)}
      />
      <TextField
        label="코멘트"
        value={c.comment}
        onCommit={(comment) => upd({ comment })}
        multiline
      />
      <div className="check-grid">
        <Check
          label="PK"
          checked={c.pk}
          disabled={!!fk}
          hint={fk ? 'FK 컬럼의 PK 여부는 관계의 식별/비식별로 정합니다.' : undefined}
          onChange={(v) => run(() => setColumnPk(doc, e.id, c.id, v))}
        />
        <Check
          label="NULL 허용"
          checked={c.nullable}
          disabled={c.pk}
          onChange={(nullable) => upd({ nullable })}
        />
        <Check label="UNIQUE" checked={c.unique} onChange={(unique) => upd({ unique })} />
        <Check
          label="AUTO INCREMENT"
          checked={c.autoIncrement}
          onChange={(autoIncrement) => upd({ autoIncrement })}
        />
      </div>
      {fk && (
        <p className="hint">
          FK · {snap.entities.get(fk.parentId)?.pName} 참조 ({fk.identifying ? '식별' : '비식별'})
        </p>
      )}
      <div className="row-btns">
        <button
          type="button"
          className="btn"
          disabled={idx <= 0}
          onClick={() => run(() => moveColumn(doc, e.id, c.id, idx - 1))}
          title="위로 (Alt+↑)"
        >
          <ArrowUp size={15} />
        </button>
        <button
          type="button"
          className="btn"
          disabled={idx >= block.length - 1}
          onClick={() => run(() => moveColumn(doc, e.id, c.id, idx + 1))}
          title="아래로 (Alt+↓)"
        >
          <ArrowDown size={15} />
        </button>
        <button
          type="button"
          className="btn btn-danger-outline"
          onClick={() => {
            if (attempt(() => deleteColumn(doc, e.id, c.id))) set({ selectedColumn: null });
          }}
        >
          <Trash2 size={15} /> 컬럼 삭제
        </button>
      </div>
    </div>
  );
}

// ───────── 관계 ─────────

function RelationPanel({ id }: { id: string }) {
  const session = useSession();
  const snap = useSnapshot();
  const r = snap.relations.find((x) => x.id === id);
  if (!r) return null;
  const parent = snap.entities.get(r.parentId);
  const child = snap.entities.get(r.childId);
  const self = r.parentId === r.childId;
  return (
    <div className="insp-section">
      <h3>관계</h3>
      <p className="rel-ends">
        <b>{parent?.name || parent?.pName}</b> → <b>{child?.name || child?.pName}</b>
      </p>
      <div className="field">
        <span className="label">종류</span>
        <div className="segmented" role="radiogroup" aria-label="관계 종류">
          {[true, false].map((v) => (
            <label
              key={String(v)}
              title={self && v ? '자기참조는 비식별만 가능합니다.' : undefined}
            >
              <input
                type="radio"
                name="identifying"
                checked={r.identifying === v}
                disabled={self && v}
                onChange={() => run(() => updateRelation(session.doc, id, { identifying: v }))}
              />
              {v ? '식별' : '비식별'}
            </label>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="label">카디널리티 (자식 쪽)</span>
        <div className="card-list" role="radiogroup" aria-label="카디널리티">
          {CARDINALITIES.map((c: Cardinality) => (
            <label key={c} className={r.cardinality === c ? 'on' : ''}>
              <input
                type="radio"
                name="cardinality"
                checked={r.cardinality === c}
                onChange={() => run(() => updateRelation(session.doc, id, { cardinality: c }))}
              />
              <CardinalityIcon card={c} />
              {CARDINALITY_LABEL[c]}
            </label>
          ))}
        </div>
      </div>
      <p className="hint">
        FK 컬럼:{' '}
        {r.mappings
          .map((m) => child?.columns.find((c) => c.id === m.childColumnId)?.pName)
          .join(', ')}
      </p>
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 관계 삭제
      </button>
    </div>
  );
}

// ───────── 메모 ─────────

function MemoPanel({ id }: { id: string }) {
  const session = useSession();
  const snap = useSnapshot();
  const m = snap.memos.get(id);
  if (!m) return null;
  return (
    <div className="insp-section">
      <h3>메모</h3>
      <div className="field">
        <span className="label">색상</span>
        <div className="swatch-row">
          {Object.entries(MEMO_COLORS).map(([name, c]) => (
            <button
              key={name}
              type="button"
              aria-label={`색상 ${name}`}
              className={`swatch${m.color === name ? ' on' : ''}`}
              style={{ background: c }}
              onClick={() => run(() => updateMemo(session.doc, id, { color: name }))}
            />
          ))}
        </div>
      </div>
      <p className="hint">캔버스에서 더블클릭하면 내용을 고칠 수 있습니다.</p>
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 메모 삭제
      </button>
    </div>
  );
}

// ───────── 도형 ─────────

const KIND_LABEL: Record<string, string> = {
  participant: '참여자',
  actor: '액터',
  database: '데이터베이스',
  boundary: '경계',
  control: '제어',
  entity: '엔티티',
};

function ShapePanel({ id }: { id: string }) {
  const session = useSession();
  const snap = useSnapshot();
  const m = snap.memos.get(id);
  if (!m) return null;
  const spec = shapeSpec(m.shape);
  const patch = (p: Parameters<typeof updateMemo>[2]) => run(() => updateMemo(session.doc, id, p));
  const variants =
    m.shape === 'lifeline'
      ? LIFELINE_KINDS
      : m.shape === 'fragment' || m.shape === 'frame'
        ? FRAGMENT_KINDS
        : null;
  return (
    <div className="insp-section">
      <h3>{spec.label}</h3>
      {m.shape !== 'activation' && (
        <TextField
          label="글자"
          value={m.content}
          multiline
          onCommit={(content) => patch({ content })}
        />
      )}
      {variants && (
        <label className="field">
          <span className="label">{m.shape === 'lifeline' ? '머리 모양' : '프래그먼트'}</span>
          <select
            className="input"
            value={
              m.variant ||
              (m.shape === 'lifeline' ? 'participant' : m.shape === 'fragment' ? 'alt' : '')
            }
            onChange={(e) => patch({ variant: e.target.value })}
          >
            {m.shape === 'frame' && <option value="">없음</option>}
            {variants.map((v) => (
              <option key={v} value={v}>
                {m.shape === 'lifeline' ? KIND_LABEL[v] : v}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="field">
        <span className="label">색</span>
        <div className="swatch-grid flat" role="listbox" aria-label="도형 색">
          {SHAPE_PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`색 ${c}`}
              className="swatch"
              style={{ background: c }}
              onClick={() => patch(colorPatch(m, c))}
            />
          ))}
        </div>
      </div>
      <div className="field-row">
        <label className="field">
          <span className="label">글자 크기</span>
          <input
            className="input"
            type="number"
            min={6}
            max={200}
            value={m.fontSize}
            onChange={(e) => e.target.value && patch({ fontSize: Number(e.target.value) })}
          />
        </label>
        {spec.rotatable && (
          <label className="field">
            <span className="label">회전(°)</span>
            <input
              className="input"
              type="number"
              step={15}
              value={m.rotation}
              onChange={(e) => e.target.value && patch({ rotation: Number(e.target.value) })}
            />
          </label>
        )}
      </div>
      {m.textColor && (
        <button type="button" className="btn btn-sm" onClick={() => patch({ textColor: '' })}>
          글자색 자동으로
        </button>
      )}
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 도형 삭제
      </button>
    </div>
  );
}

const ARROW_LABEL: Record<ArrowStyle, string> = {
  none: '없음',
  filled: '채운 화살표',
  open: '열린 화살표',
  triangle: '빈 삼각형',
  diamond: '빈 마름모',
  diamondFilled: '채운 마름모',
  x: 'X',
};

function ConnectorPanel({ id }: { id: string }) {
  const session = useSession();
  const snap = useSnapshot();
  const c = snap.connectors.get(id);
  if (!c) return null;
  const patch = (p: Parameters<typeof updateConnector>[2]) =>
    run(() => updateConnector(session.doc, id, p));
  const arrowSelect = (label: string, value: ArrowStyle, key: 'start' | 'end') => (
    <label className="field">
      <span className="label">{label}</span>
      <select
        className="input"
        value={value}
        onChange={(e) => patch({ [key]: e.target.value as ArrowStyle })}
      >
        {ARROW_STYLES.map((a) => (
          <option key={a} value={a}>
            {ARROW_LABEL[a]}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="insp-section">
      <h3>{c.line === 'message' ? '메시지' : '연결선'}</h3>
      <TextField label="글자" value={c.label} onCommit={(label) => patch({ label })} />
      {c.line !== 'message' && (
        <div className="field">
          <span className="label">선 모양</span>
          <div className="segmented" role="radiogroup" aria-label="선 모양">
            {(['straight', 'elbow'] as const).map((v) => (
              <label key={v}>
                <input
                  type="radio"
                  name="line"
                  checked={c.line === v}
                  onChange={() => patch({ line: v })}
                />
                {v === 'straight' ? '직선' : '꺾은선'}
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="field-row">
        {arrowSelect('시작', c.start, 'start')}
        {arrowSelect('끝', c.end, 'end')}
      </div>
      <div className="field-row">
        <label className="field">
          <span className="label">굵기</span>
          <input
            className="input"
            type="number"
            min={1}
            max={8}
            value={c.width}
            onChange={(e) => e.target.value && patch({ width: Number(e.target.value) })}
          />
        </label>
        <div className="field">
          <span className="label">&nbsp;</span>
          <Check label="점선" checked={c.dashed} onChange={(dashed) => patch({ dashed })} />
        </div>
      </div>
      <div className="field">
        <span className="label">색</span>
        <div className="swatch-grid flat" role="listbox" aria-label="선 색">
          <button
            type="button"
            className="swatch auto"
            title="기본"
            onClick={() => patch({ color: '' })}
          >
            A
          </button>
          {SHAPE_PALETTE.map((col) => (
            <button
              key={col}
              type="button"
              aria-label={`색 ${col}`}
              className="swatch"
              style={{ background: col }}
              onClick={() => patch({ color: col })}
            />
          ))}
        </div>
      </div>
      {c.waypoints.length > 0 && (
        <button type="button" className="btn btn-sm" onClick={() => patch({ waypoints: [] })}>
          꺾은 점 모두 지우기
        </button>
      )}
      <p className="hint">선택하면 선 가운데 "+"로 꺾는 점을 더하고, 점을 더블클릭하면 지웁니다.</p>
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 연결선 삭제
      </button>
    </div>
  );
}

// ───────── 여러 개 ─────────

const ALIGN: { mode: AlignMode; label: string; icon: typeof AlignStartVertical }[] = [
  { mode: 'left', label: '왼쪽 맞춤', icon: AlignStartVertical },
  { mode: 'centerX', label: '가로 가운데', icon: AlignCenterVertical },
  { mode: 'right', label: '오른쪽 맞춤', icon: AlignEndVertical },
  { mode: 'top', label: '위쪽 맞춤', icon: AlignStartHorizontal },
  { mode: 'centerY', label: '세로 가운데', icon: AlignCenterHorizontal },
  { mode: 'bottom', label: '아래쪽 맞춤', icon: AlignEndHorizontal },
  { mode: 'distributeX', label: '가로 간격 같게', icon: AlignHorizontalSpaceAround },
  { mode: 'distributeY', label: '세로 간격 같게', icon: AlignVerticalSpaceAround },
];

function MultiPanel() {
  const session = useSession();
  const rf = useReactFlow();
  const selection = useUi((s) => s.selection);
  // 위치는 누를 때 읽는다(정렬 후 다시 눌러도 최신 위치 기준)
  const boxes = (): Box[] =>
    [
      ...selection.entityIds.map((id) => ({ id, kind: 'entity' as const })),
      ...selection.memoIds.map((id) => ({ id, kind: 'memo' as const })),
    ].flatMap(({ id, kind }) => {
      const n = rf.getInternalNode(id);
      if (!n) return [];
      return [
        {
          id,
          kind,
          x: n.position.x,
          y: n.position.y,
          w: n.measured.width ?? 0,
          h: n.measured.height ?? 0,
        },
      ];
    });
  const count =
    selection.entityIds.length +
    selection.memoIds.length +
    selection.relationIds.length +
    selection.connectorIds.length;
  const movable = selection.entityIds.length + selection.memoIds.length;
  return (
    <div className="insp-section">
      <h3>{count}개 선택</h3>
      {movable > 1 && (
        <div className="field">
          <span className="label">정렬</span>
          <div className="align-grid">
            {ALIGN.map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                className="icon-btn"
                title={label}
                aria-label={label}
                disabled={mode.startsWith('distribute') && movable < 3}
                onClick={() => applyMoves(session, alignBoxes(boxes(), mode))}
              >
                <Icon size={17} />
              </button>
            ))}
          </div>
        </div>
      )}
      <button
        type="button"
        className="btn btn-danger-outline btn-block"
        onClick={() => deleteSelection(session)}
      >
        <Trash2 size={15} /> 선택 항목 삭제
      </button>
    </div>
  );
}
