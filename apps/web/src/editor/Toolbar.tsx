import { CARDINALITIES, CONNECTOR_PRESETS, shapeSpec } from '@erdhub/domain';
import {
  ArrowRightLeft,
  Boxes,
  Hand,
  MousePointer2,
  Shapes,
  StickyNote,
  Table2,
  Workflow,
} from 'lucide-react';
import { useState } from 'react';
import { CARDINALITY_LABEL } from './cardinality';
import { ConnectorGlyph } from './ConnectorEdge';
import { ShapeArt } from './shape-art';
import { TOOL_GROUPS, type ToolItem } from './tool-catalog';
import { CardinalityIcon } from './tools';
import { useReadOnly } from './diagram-context';
import { useUi, type Tool } from './ui';

const BASIC: { tool: Tool; label: string; key: string; icon: typeof Hand }[] = [
  { tool: { kind: 'select' }, label: '선택', key: 'V', icon: MousePointer2 },
  { tool: { kind: 'hand' }, label: '화면 이동', key: 'H · Space', icon: Hand },
  { tool: { kind: 'entity' }, label: '엔티티', key: 'N', icon: Table2 },
  { tool: { kind: 'memo' }, label: '메모', key: 'M', icon: StickyNote },
];

export function Toolbar() {
  const tool = useUi((s) => s.tool);
  const relationParent = useUi((s) => s.relationParent);
  const connectorFrom = useUi((s) => s.connectorFrom);
  const setTool = useUi((s) => s.setTool);
  const [open, setOpen] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const relCard = tool.kind === 'relation' ? tool.cardinality : 'ZERO_OR_MANY';
  const readOnly = useReadOnly() !== null;

  return (
    <>
      <nav className="toolbar" aria-label="도구">
        {(readOnly ? BASIC.slice(0, 2) : BASIC).map(({ tool: t, label, key, icon: Icon }) => (
          <button
            key={t.kind}
            type="button"
            className={`tool${tool.kind === t.kind ? ' on' : ''}`}
            title={`${label} (${key})`}
            aria-label={label}
            aria-pressed={tool.kind === t.kind}
            onClick={() => setTool(t)}
          >
            <Icon size={18} />
          </button>
        ))}
        {!readOnly && <span className="tool-sep" />}
        {!readOnly && (
          <div className="tool-group">
            <button
              type="button"
              className={`tool${tool.kind === 'relation' ? ' on' : ''}`}
              title="관계 (1~7)"
              aria-label="관계"
              aria-pressed={tool.kind === 'relation'}
              aria-expanded={open === 'relation'}
              onClick={() => setOpen((o) => (o === 'relation' ? null : 'relation'))}
            >
              <CardinalityIcon card={relCard} size={24} />
            </button>
            {open === 'relation' && (
              <div className="tool-popover" role="menu" onMouseLeave={() => setOpen(null)}>
                {CARDINALITIES.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    role="menuitemradio"
                    aria-checked={relCard === c && tool.kind === 'relation'}
                    className="menu-item"
                    onClick={() => {
                      setTool({ kind: 'relation', cardinality: c });
                      setOpen(null);
                    }}
                  >
                    <CardinalityIcon card={c} />
                    <span>{CARDINALITY_LABEL[c]}</span>
                    <kbd>{i + 1}</kbd>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {!readOnly &&
          TOOL_GROUPS.map((g) => {
            const Icon = GROUP_ICON[g.key]!;
            const active = (tool.kind === 'shape' || tool.kind === 'connector') && group === g.key;
            return (
              <div className="tool-group" key={g.key}>
                <button
                  type="button"
                  className={`tool${active ? ' on' : ''}`}
                  title={g.label}
                  aria-label={g.label}
                  aria-pressed={active}
                  aria-expanded={open === g.key}
                  onClick={() => setOpen((o) => (o === g.key ? null : g.key))}
                >
                  <Icon size={18} />
                </button>
                {open === g.key && (
                  <div
                    className="tool-popover tool-grid"
                    role="menu"
                    aria-label={g.label}
                    onMouseLeave={() => setOpen(null)}
                  >
                    {g.items.map((item, i) => (
                      <button
                        key={i}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active && sameTool(tool, item)}
                        className="tool-tile"
                        title={itemLabel(item)}
                        onClick={() => {
                          setTool(
                            item.kind === 'shape'
                              ? {
                                  kind: 'shape',
                                  shape: item.shape,
                                  ...(item.variant ? { variant: item.variant } : {}),
                                }
                              : { kind: 'connector', preset: item.preset },
                          );
                          setGroup(g.key);
                          setOpen(null);
                        }}
                      >
                        <ItemGlyph item={item} />
                        <span>{itemLabel(item)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
      </nav>
      {tool.kind !== 'select' && tool.kind !== 'hand' && (
        <div className="tool-hint" role="status">
          {tool.kind === 'entity' && '엔티티를 놓을 곳을 클릭하세요.'}
          {tool.kind === 'memo' && '메모를 놓을 곳을 클릭하세요.'}
          {tool.kind === 'shape' && `${shapeSpec(tool.shape).label}을(를) 놓을 곳을 클릭하세요.`}
          {tool.kind === 'connector' &&
            (connectorFrom
              ? '이을 항목을 클릭하세요.'
              : CONNECTOR_PRESETS[tool.preset].line === 'message'
                ? '보내는 생명선의 메시지 높이를 클릭하세요.'
                : '시작할 항목을 클릭하세요.')}
          {tool.kind === 'relation' &&
            (relationParent
              ? '자식(FK를 받을) 엔티티를 클릭하세요.'
              : '부모(PK를 줄) 엔티티를 클릭하세요.')}
          <span className="hint-esc">Esc 취소</span>
        </div>
      )}
    </>
  );
}

const GROUP_ICON: Record<string, typeof Hand> = {
  shapes: Shapes,
  sequence: ArrowRightLeft,
  flow: Workflow,
  uml: Boxes,
};

const itemLabel = (item: ToolItem) =>
  item.kind === 'shape'
    ? (item.label ?? shapeSpec(item.shape).label)
    : CONNECTOR_PRESETS[item.preset].label;

const sameTool = (tool: Tool, item: ToolItem) =>
  item.kind === 'shape'
    ? tool.kind === 'shape' &&
      tool.shape === item.shape &&
      (tool.variant ?? '') === (item.variant ?? '')
    : tool.kind === 'connector' && tool.preset === item.preset;

/** 도구 칸 아이콘: 도형은 실제 그림을 작게, 연결선은 선과 화살촉 */
function ItemGlyph({ item }: { item: ToolItem }) {
  if (item.kind === 'connector') {
    const p = CONNECTOR_PRESETS[item.preset];
    return (
      <ConnectorGlyph
        end={p.end}
        {...('start' in p ? { start: p.start } : {})}
        dashed={'dashed' in p && p.dashed}
        elbowed={p.line === 'elbow'}
      />
    );
  }
  const spec = shapeSpec(item.shape);
  const tall = spec.h > spec.w * 1.6;
  const w = tall ? 12 : 26;
  const h = tall ? 20 : item.shape === 'divider' || item.shape === 'else' ? 8 : 18;
  if (item.shape === 'lifeline')
    return (
      <svg width={26} height={20} className="shape-glyph">
        <rect x={5} y={1} width={16} height={7} rx={2} fill="none" stroke="currentColor" />
        <line x1={13} x2={13} y1={8} y2={20} stroke="currentColor" strokeDasharray="2 2" />
      </svg>
    );
  return (
    <span className="shape-glyph" style={{ width: 26, height: 20 }}>
      <ShapeArt
        shape={item.shape}
        w={w}
        h={h}
        fill={spec.fill === 'transparent' || spec.frame ? 'none' : 'currentColor'}
        stroke="currentColor"
        variant={item.variant ?? ''}
      />
      {item.shape === 'text' && <b>T</b>}
    </span>
  );
}
