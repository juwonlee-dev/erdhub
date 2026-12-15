import {
  CARDINALITIES,
  CLASS_RELATIONS,
  DomainOrigin,
  FLOW_NODE_TYPES,
  MAX_MESSAGES,
  MAX_PARTICIPANTS,
  MAX_WAYPOINTS,
  SHAPE_TYPES,
  addColumn,
  connectorsOf,
  createClassDiagram,
  createConnector,
  createDomain,
  createEntity,
  createFlowchart,
  createMemo,
  createRelation,
  createSequenceDiagram,
  deleteColumn,
  deleteConnector,
  deleteDomain,
  deleteEntity,
  deleteMemo,
  deleteRelation,
  domainsOf,
  entitiesOf,
  findDomainByName,
  memosOf,
  mergeData,
  readConnector,
  readDomain,
  readEntity,
  readMemo,
  readMemos,
  readMeta,
  readRelation,
  relationsOf,
  setColumnPk,
  setSequenceNumbering,
  shapeSpec,
  toPlain,
  updateColumn,
  updateConnector,
  updateDomain,
  updateEntity,
  updateMemo,
  updateRelation,
  type ArrowStyle,
  type ClassDiagramInput,
  type ColumnInput,
  type FlowchartInput,
  type SequenceInput,
  type ShapeType,
} from '@erdhub/domain';
import { DIALECTS, exportDdl, importDdl, type Dialect } from '@erdhub/sql';
import type { FastifyInstance } from 'fastify';
import type * as Y from 'yjs';
import { z } from 'zod';
import type { SessionUser } from '../auth/session.js';
import { diagrams } from '../db/schema.js';
import { accessOf, atLeast, teamRoleOf, type DiagramRow, type Role } from '../diagrams/access.js';
import { createIdempotency, MAX_KEY_LENGTH } from '../idempotency.js';
import { DEFAULT_NAME, listDiagramsOf } from '../routes/diagrams.js';
import {
  MEMO_COLOR_NAMES,
  TABLE_COLOR_NAMES,
  ToolError,
  connectorView,
  memoColor,
  memoView,
  messageY,
  placeBox,
  placeTable,
  relationViews,
  shapeView,
  tableColor,
  tableView,
} from './views.js';

export interface ToolContext {
  app: FastifyInstance;
  user: SessionUser;
  /** 이 요청의 웹 주소(ERD 링크용) */
  origin: string;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: false;
  };
  call(ctx: ToolContext, args: unknown): Promise<unknown>;
}

interface Env {
  doc: Y.Doc;
  diagram: DiagramRow;
  role: Role;
  ctx: ToolContext;
  /** 받기는 했지만 지원하지 않아 무시한 옵션 등 */
  warn(message: string): void;
}

const ko = z.locales.ko().localeError;

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw ?? {}, { error: ko });
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  throw new ToolError(`잘못된 인자 '${issue.path.join('.') || '(전체)'}': ${issue.message}`);
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

/** 도구 인자에서 diagram을 뺀 나머지 */
function omitDiagram<T extends { diagram: string }>(args: T): Omit<T, 'diagram'> {
  const rest: Partial<T> = { ...args };
  delete rest.diagram;
  return rest as Omit<T, 'diagram'>;
}

/** undefined인 키를 뺀다(선택 인자를 도메인 함수의 선택 필드로 넘길 때) */
const clean = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/* ───────── 공통 인자 ───────── */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const diagramArg = z
  .string()
  .describe('The ERD to work on: its id, or the link you open it with (https://<host>/d/<id>)');
const coord = z.number().min(-100_000).max(100_000);
const position = z.object({ x: coord, y: coord });
const size = z.object({
  width: z.number().positive().max(10_000),
  height: z.number().positive().max(10_000),
});
const tableColorArg = z
  .string()
  .describe(
    `Table color: palette name (${TABLE_COLOR_NAMES.join(', ')}) or a hex code such as #2F6FED`,
  );
const columnFields = {
  pName: z.string().optional().describe('Name used in SQL. Same as name when omitted'),
  type: z.string().optional().describe('SQL type, for example bigint or varchar(100)'),
  domain: z
    .string()
    .optional()
    .describe(
      "Take type and default from this domain, given by name (it must exist: see create_domain). Pass '' to detach the column from its domain",
    ),
  defaultValue: z.string().optional(),
  notNull: z
    .boolean()
    .optional()
    .describe('Whether NULL is forbidden. Always the case for primary keys'),
  comment: z.string().optional(),
  unique: z.boolean().optional(),
  autoIncrement: z.boolean().optional(),
};
const columnArg = z.object({
  name: z.string().describe('Display (logical) name'),
  ...columnFields,
  pk: z.boolean().optional().describe('Whether the column belongs to the primary key'),
});
const columnPatch = z.object({
  name: z.string().optional(),
  ...columnFields,
  pk: z
    .boolean()
    .optional()
    .describe(
      'Set or clear primary key. Setting propagates the FK to child tables; clearing removes it from children (same as the editor)',
    ),
});
const tablePatch = {
  name: z.string().optional(),
  pName: z.string().optional(),
  comment: z.string().optional(),
  position: position.optional(),
  color: tableColorArg.optional(),
};
const ARROW_HEADS = ['filled', 'open', 'x', 'triangle', 'diamond', 'diamondFilled'] as const;
const FRAGMENT_TYPES = [
  'alt',
  'opt',
  'loop',
  'par',
  'break',
  'critical',
  'neg',
  'ignore',
  'consider',
  'assert',
  'seq',
  'strict',
  'region',
  'group',
] as const;
const LIFELINE_KINDS = [
  'participant',
  'rparticipant',
  'actor',
  'database',
  'boundary',
  'control',
  'entity',
] as const;
/** 만들 수 있는 도형(메모는 create_memo, 프래그먼트는 frame + fragmentType) */
const SHAPE_ARGS = SHAPE_TYPES.filter((t) => t !== 'memo' && t !== 'fragment') as [
  ShapeType,
  ...ShapeType[],
];
const shapeFields = {
  text: z
    .string()
    .optional()
    .describe('Label drawn on the shape, such as a frame title or lifeline name'),
  position: position.optional().describe('Top-left. Omit to place it in a free spot'),
  size: size.optional(),
  color: z.string().optional().describe('Background color as hex or rgba()'),
  strokeColor: z.string().optional().describe('Outline color as hex or rgba()'),
  textColor: z
    .string()
    .optional()
    .describe('Text color. Empty string = automatic contrast with the fill'),
  fontSize: z.number().optional().describe('Text size, 6 to 200 px'),
  rotation: z.number().optional().describe('Rotation in degrees, clockwise'),
  fragmentType: z
    .enum(FRAGMENT_TYPES)
    .optional()
    .describe(
      'Only for frame: turns it into a sequence fragment of this kind. Write the guard condition in text',
    ),
  lifelineKind: z
    .enum(LIFELINE_KINDS)
    .optional()
    .describe('Only for lifeline: how its head is drawn'),
  bottomHeader: z.boolean().optional().describe('lifeline only (not supported, ignored)'),
  destroyed: z.boolean().optional().describe('lifeline only (not supported, ignored)'),
};
const connectorFields = {
  lineStyle: z.enum(['straight', 'elbow', 'message']).optional(),
  arrowStart: z.enum(['none', 'arrow']).optional(),
  arrowEnd: z.enum(['none', 'arrow']).optional().describe('arrow unless set'),
  arrowStyle: z
    .enum(ARROW_HEADS)
    .optional()
    .describe(
      'Arrowhead where the line ends. filled is the default and suits synchronous calls; open suits async calls, associations and dependencies; x marks a lost message; triangle is for inheritance or realization; diamond and diamondFilled are for aggregation and composition',
    ),
  startStyle: z
    .enum(ARROW_HEADS)
    .optional()
    .describe('Arrowhead where the line begins, when arrowStart is "arrow"'),
  dashed: z.boolean().optional(),
  color: z.string().optional(),
  lineWidth: z.number().optional().describe('1-8'),
  label: z.string().optional().describe('Caption placed on the line'),
  y: coord.optional().describe('For messages: how far down the canvas the message sits'),
  waypoints: z
    .array(z.object({ x: coord, y: coord }))
    .max(MAX_WAYPOINTS)
    .optional()
    .describe(
      'Corners the line goes through, in order (up to 12). An empty list restores automatic routing. Messages ignore it',
    ),
  delay: z.number().optional().describe('Not supported, ignored'),
  bend: z.number().optional().describe('Not supported, ignored (use waypoints)'),
  startShift: z.number().optional().describe('Not supported, ignored'),
  endShift: z.number().optional().describe('Not supported, ignored'),
};

/* ───────── 도구 정의 도우미 ───────── */

const withDiagram = <S extends z.ZodRawShape>(shape: S) =>
  z.object({ diagram: diagramArg, ...shape });

/** ERD 하나를 읽거나 고치는 도구. 고치는 도구는 편집자 이상 + 잠기지 않은 ERD만 */
function diagramTool<T extends z.ZodType<{ diagram: string }>>(def: {
  name: string;
  description: string;
  mode: 'read' | 'write';
  destructive?: boolean;
  input: T;
  run(args: z.output<T>, env: Env): unknown;
}): Tool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: jsonSchema(def.input),
    annotations: {
      readOnlyHint: def.mode === 'read',
      ...(def.mode === 'write' ? { destructiveHint: def.destructive === true } : {}),
      openWorldHint: false,
    },
    async call(ctx, raw) {
      const args = parse(def.input, raw);
      const id = UUID.exec(args.diagram)?.[0]?.toLowerCase();
      const access = id ? await accessOf(ctx.app.deps.db, id, ctx.user.id) : null;
      if (!access?.role) throw new ToolError(`ERD를 찾을 수 없습니다: ${args.diagram}`);
      const { diagram, role } = access;
      const warnings: string[] = [];
      const env = (doc: Y.Doc): Env => ({
        doc,
        diagram,
        role,
        ctx,
        warn: (m) => void (warnings.includes(m) || warnings.push(m)),
      });
      let result: unknown;
      if (def.mode === 'read') {
        result = def.run(args, env(await ctx.app.collab.read(diagram.id)));
      } else {
        if (!atLeast(role, 'EDITOR'))
          throw new ToolError('이 ERD를 고칠 권한이 없습니다(편집자 이상 필요).');
        const { plans } = ctx.app;
        const denied = await plans.check(await plans.ofDiagram(diagram), 'aiWrite');
        if (denied) throw new ToolError(denied.message);
        result = await ctx.app.collab.edit(diagram.id, ctx.user, (doc) => {
          if (readMeta(doc).locked)
            throw new ToolError(
              '잠긴 ERD는 고칠 수 없습니다. ERD 화면에서 잠금을 푼 뒤 다시 시도하세요.',
            );
          return def.run(args, env(doc));
        });
      }
      if (warnings.length && result && typeof result === 'object' && !Array.isArray(result))
        return { ...result, warnings };
      return result;
    },
  };
}

/** ERD 밖(계정) 도구 */
function accountTool<T extends z.ZodType>(def: {
  name: string;
  description: string;
  readOnly: boolean;
  input: T;
  run(args: z.output<T>, ctx: ToolContext): Promise<unknown>;
}): Tool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: jsonSchema(def.input),
    annotations: {
      readOnlyHint: def.readOnly,
      ...(def.readOnly ? {} : { destructiveHint: false }),
      openWorldHint: false,
    },
    call: (ctx, raw) => def.run(parse(def.input, raw), ctx),
  };
}

/** 다시 부르면 같은 것이 또 생기는 도구. idempotencyKey를 받는다 */
const KEYED_TOOLS = new Set([
  'create_diagram',
  'create_relation',
  'create_memo',
  'create_shape',
  'create_connector',
  'create_sequence_diagram',
  'create_flowchart',
  'create_class_diagram',
]);
const toolResults = createIdempotency<{ value: unknown }>();

/** 같은 idempotencyKey로 다시 부르면 실행하지 않고 처음 결과를 돌려준다 */
function withIdempotencyKey(tool: Tool): Tool {
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema.properties as object),
        idempotencyKey: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_KEY_LENGTH,
          description:
            'Optional unique value for this call. If the call times out or fails without a clear result, retry with the same value (within 10 minutes) to avoid creating a duplicate',
        },
      },
    },
    async call(ctx, raw) {
      const { idempotencyKey: key, ...args } = (raw ?? {}) as Record<string, unknown>;
      if (key === undefined) return tool.call(ctx, raw);
      if (typeof key !== 'string' || !key || key.length > MAX_KEY_LENGTH)
        throw new ToolError(
          `잘못된 인자 'idempotencyKey': 1~${MAX_KEY_LENGTH}자 문자열이어야 합니다.`,
        );
      const r = await toolResults.begin(
        `${ctx.user.id}:${key}`,
        `${tool.name}\n${JSON.stringify(args)}`,
      );
      if ('mismatch' in r)
        throw new ToolError('다른 호출에 이미 쓴 idempotencyKey입니다. 새 값을 쓰세요.');
      if ('replay' in r) return r.replay.value;
      try {
        const value = await tool.call(ctx, args);
        r.finish({ value });
        return value;
      } catch (err) {
        r.finish(null);
        throw err;
      }
    },
  };
}

/* ───────── ERD 내용 도우미 ───────── */

const urlOf = (ctx: ToolContext, id: string) => `${ctx.origin}/d/${id}`;

function tableOf(doc: Y.Doc, id: string) {
  const e = entitiesOf(doc).get(id);
  if (!e) throw new ToolError(`테이블을 찾을 수 없습니다: ${id}`);
  return readEntity(e);
}

function memoOf(doc: Y.Doc, id: string, kind: 'memo' | 'shape') {
  const m = memosOf(doc).get(id);
  const data = m && readMemo(m);
  if (!data || (kind === 'memo') !== (data.shape === 'memo'))
    throw new ToolError(`${kind === 'memo' ? '메모' : '도형'}를 찾을 수 없습니다: ${id}`);
  return data;
}

/** 도메인 이름 → id. 빈 문자열은 도메인 해제(null) */
function domainIdOf(doc: Y.Doc, name: string | undefined): string | null | undefined {
  if (name === undefined) return undefined;
  if (!name.trim()) return null;
  const id = findDomainByName(doc, name);
  if (!id)
    throw new ToolError(`도메인을 찾을 수 없습니다: ${name}. create_domain으로 먼저 만드세요.`);
  return id;
}

function columnInput(doc: Y.Doc, c: z.output<typeof columnArg>): ColumnInput {
  return clean({
    name: c.name,
    pName: c.pName ?? c.name,
    type: c.type,
    domainId: domainIdOf(doc, c.domain),
    default: c.defaultValue,
    nullable: c.notNull === undefined ? undefined : !c.notNull,
    comment: c.comment,
    pk: c.pk,
    unique: c.unique,
    autoIncrement: c.autoIncrement,
  });
}

/** 컬럼 하나 고치기: PK 변경은 도메인 서비스(연쇄 처리 포함)로, 나머지는 속성 수정으로 */
function patchColumn(
  doc: Y.Doc,
  tableId: string,
  columnId: string,
  patch: z.output<typeof columnPatch>,
) {
  const table = tableOf(doc, tableId);
  const col = table.columns.find((c) => c.id === columnId);
  if (!col) throw new ToolError(`컬럼을 찾을 수 없습니다: ${columnId}`);
  const domainId = domainIdOf(doc, patch.domain);
  if (patch.pk !== undefined && patch.pk !== col.pk) setColumnPk(doc, tableId, columnId, patch.pk);
  updateColumn(
    doc,
    tableId,
    columnId,
    clean({
      name: patch.name,
      pName: patch.pName,
      type: patch.type,
      domainId,
      default: patch.defaultValue,
      nullable: patch.notNull === undefined ? undefined : !patch.notNull,
      comment: patch.comment,
      unique: patch.unique,
      autoIncrement: patch.autoIncrement,
    }),
  );
}

const shapes = (doc: Y.Doc) => readMemos(doc).filter((m) => m.shape !== 'memo');
const memos = (doc: Y.Doc) => readMemos(doc).filter((m) => m.shape === 'memo');
const connectors = (doc: Y.Doc) =>
  [...connectorsOf(doc).values()].map((c) => connectorView(doc, readConnector(c)));
const domainList = (doc: Y.Doc) =>
  [...domainsOf(doc).values()].map(readDomain).map((d) => ({
    id: d.id,
    name: d.name,
    type: d.type,
    defaultValue: d.default,
  }));

function diagramInfo(env: Env) {
  const { doc, diagram, role, ctx } = env;
  const meta = readMeta(doc);
  return {
    id: diagram.id,
    name: diagram.name,
    description: diagram.description,
    url: urlOf(ctx, diagram.id),
    role,
    locked: meta.locked,
    dialect: meta.dialect,
    viewMode: meta.viewMode,
    display: meta.display,
    counts: {
      tables: entitiesOf(doc).size,
      relations: relationsOf(doc).size,
      domains: domainsOf(doc).size,
      memos: memos(doc).length,
      shapes: shapes(doc).length,
      connectors: connectorsOf(doc).size,
    },
    updatedAt: diagram.updatedAt.toISOString(),
  };
}

/** 화살촉: arrowStart/arrowEnd(있음·없음) + 모양 */
function heads(
  a: z.output<z.ZodObject<typeof connectorFields>>,
  cur: { start: ArrowStyle; end: ArrowStyle },
) {
  const start: ArrowStyle =
    a.arrowStart === 'none'
      ? 'none'
      : a.arrowStart === 'arrow' || a.startStyle
        ? (a.startStyle ?? (cur.start !== 'none' ? cur.start : 'filled'))
        : cur.start;
  const end: ArrowStyle =
    a.arrowEnd === 'none'
      ? 'none'
      : a.arrowEnd === 'arrow' || a.arrowStyle
        ? (a.arrowStyle ?? (cur.end !== 'none' ? cur.end : 'filled'))
        : cur.end;
  return { start, end };
}

function ignored(
  a: {
    delay?: number | undefined;
    bend?: number | undefined;
    startShift?: number | undefined;
    endShift?: number | undefined;
  },
  env: Env,
) {
  for (const k of ['delay', 'bend', 'startShift', 'endShift'] as const)
    if (a[k] !== undefined) env.warn(`${k}는 지원하지 않아 무시했습니다.`);
}

/** 도형 모양 인자 → 저장할 shape·variant */
function shapeKind(
  a: { shapeType: ShapeType; fragmentType?: string | undefined; lifelineKind?: string | undefined },
  env: Env,
): { shape: ShapeType; variant?: string } {
  if (a.shapeType === 'frame' && a.fragmentType)
    return { shape: 'fragment', variant: a.fragmentType };
  if (a.shapeType === 'lifeline')
    return { shape: 'lifeline', variant: lifelineVariant(a.lifelineKind, env) };
  return { shape: a.shapeType };
}

function lifelineVariant(kind: string | undefined, env: Env) {
  if (kind === 'rparticipant') {
    env.warn('rparticipant는 participant 모양으로 그렸습니다.');
    return 'participant';
  }
  return kind ?? 'participant';
}

/* ───────── 도구 목록 ───────── */

export const TOOLS: Tool[] = [
  /* 계정 */
  accountTool({
    name: 'list_diagrams',
    description:
      "List the ERDs you can open (your own, shared with you, and your teams'), most recently updated first. Use it to find the diagram id the other tools need. query filters by name/description/tag.",
    readOnly: true,
    input: z.object({ query: z.string().max(100).optional() }),
    async run(args, ctx) {
      const list = await listDiagramsOf(ctx.app.deps.db, ctx.user, args.query?.trim() || undefined);
      return {
        diagrams: list.slice(0, 100).map((d) => ({
          id: d.id,
          name: d.name,
          url: urlOf(ctx, d.id),
          role: d.role,
          owner: d.owner.name,
          team: d.team?.name ?? null,
          tables: d.entityCount,
          updatedAt: d.updatedAt,
        })),
        ...(list.length > 100 ? { truncated: true } : {}),
      };
    },
  }),
  accountTool({
    name: 'create_diagram',
    description:
      'Create a new empty ERD owned by you (optionally in one of your teams) and return its id and url. Then fill it with import_sql or create_table.',
    readOnly: false,
    input: z.object({
      name: z.string().trim().min(1).max(100).optional(),
      teamId: z.uuid().optional().describe('Team id to create it in (you must be a member)'),
    }),
    async run(args, ctx) {
      const { db } = ctx.app.deps;
      if (args.teamId && !(await teamRoleOf(db, args.teamId, ctx.user.id)))
        throw new ToolError('그 팀의 팀원이 아닙니다.');
      const { plans } = ctx.app;
      const denied =
        (await plans.check(await plans.ofUser(ctx.user.id), 'aiWrite')) ??
        (await plans.checkNewDiagram(ctx.user.id));
      if (denied) throw new ToolError(denied.message);
      const [d] = await db
        .insert(diagrams)
        .values({
          ownerId: ctx.user.id,
          name: args.name ?? DEFAULT_NAME,
          ...(args.teamId ? { teamId: args.teamId } : {}),
        })
        .returning();
      return { id: d!.id, name: d!.name, url: urlOf(ctx, d!.id) };
    },
  }),

  /* 읽기 */
  diagramTool({
    name: 'get_diagram',
    description:
      "Get the ERD's metadata/settings (name, url, your role, lock, target DB dialect, display options, counts).",
    mode: 'read',
    input: withDiagram({}),
    run: (_, env) => diagramInfo(env),
  }),
  diagramTool({
    name: 'list_tables',
    description:
      'Return every table together with its columns and their keys, types and domains. Foreign key columns include relGroupId, which identifies the relationship they come from.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, { doc }) => ({ tables: toPlain(doc).entities.map((e) => tableView(e, doc)) }),
  }),
  diagramTool({
    name: 'get_table',
    description: 'Return a single table: columns, indexes, and the relationships that touch it.',
    mode: 'read',
    input: withDiagram({ tableId: z.string() }),
    run(a, { doc }) {
      const t = tableOf(doc, a.tableId);
      return {
        ...tableView(t, doc),
        relations: relationViews(doc).filter(
          (r) => r.parentTableId === t.id || r.childTableId === t.id,
        ),
      };
    },
  }),
  diagramTool({
    name: 'list_memos',
    description: 'Return every memo on the canvas.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, { doc }) => ({ memos: memos(doc).map(memoView) }),
  }),
  diagramTool({
    name: 'list_shapes',
    description:
      'Return every drawn shape that is not a table or memo, including flowchart, UML and sequence diagram parts.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, { doc }) => ({ shapes: shapes(doc).map(shapeView) }),
  }),
  diagramTool({
    name: 'list_connectors',
    description:
      'Return every line and arrow on the canvas. Sequence messages are included and report their y.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, { doc }) => ({ connectors: connectors(doc) }),
  }),
  diagramTool({
    name: 'list_domains',
    description: 'Return the domains, i.e. the named column types shared across this ERD.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, { doc }) => ({ domains: domainList(doc) }),
  }),
  diagramTool({
    name: 'get_snapshot',
    description:
      'Return everything in the ERD in one response: settings, tables, relationships, domains, memos, shapes and connectors. Read this first when an edit depends on the whole picture.',
    mode: 'read',
    input: withDiagram({}),
    run: (_, env) => ({
      diagram: diagramInfo(env),
      tables: toPlain(env.doc).entities.map((e) => tableView(e, env.doc)),
      relations: relationViews(env.doc),
      domains: domainList(env.doc),
      memos: memos(env.doc).map(memoView),
      shapes: shapes(env.doc).map(shapeView),
      connectors: connectors(env.doc),
    }),
  }),
  diagramTool({
    name: 'export_sql',
    description:
      'Export the ERD as SQL DDL (CREATE TABLE with primary and foreign keys). dialect defaults to the ERD setting.',
    mode: 'read',
    input: withDiagram({ dialect: z.enum(DIALECTS).optional() }),
    run(a, { doc }) {
      const setting = readMeta(doc).dialect;
      const dialect: Dialect =
        a.dialect ??
        ((DIALECTS as readonly string[]).includes(setting) ? (setting as Dialect) : 'mysql');
      return { dialect, sql: exportDdl(toPlain(doc), { dialect }) };
    },
  }),

  /* 테이블 */
  diagramTool({
    name: 'create_table',
    description:
      "Add a table, with or without columns. Relationships are separate: once both tables exist, link them with create_relation, or use import_sql to add a set of linked tables in one go. When types repeat, define them with create_domain and name them in each column's `domain`. Without a position, or if it would overlap something, a free spot is chosen.",
    mode: 'write',
    input: withDiagram({
      name: z.string().describe('Display (logical) name of the table'),
      pName: z.string().optional().describe('Table name used in SQL. Same as name when omitted'),
      comment: z.string().optional(),
      position: position.optional(),
      color: tableColorArg.optional(),
      columns: z.array(columnArg).max(200).optional(),
    }),
    run(a, { doc }) {
      const pName = a.pName ?? a.name;
      const cols = (a.columns ?? []).map((c) => columnInput(doc, c));
      const seen = new Set<string>();
      for (const c of cols) {
        const key = c.pName!.trim().toLowerCase();
        if (seen.has(key)) throw new ToolError(`[${c.pName}] 컬럼 물리명이 겹칩니다.`);
        seen.add(key);
      }
      const color = a.color === undefined ? undefined : tableColor(a.color);
      let id = '';
      doc.transact(
        () => {
          id = createEntity(
            doc,
            clean({
              name: a.name,
              pName,
              comment: a.comment,
              color,
              position: placeTable(doc, cols.length, a.position),
            }) as Parameters<typeof createEntity>[1],
          );
          for (const c of cols) addColumn(doc, id, c);
        },
        new DomainOrigin({ action: 'entity.create', entity: a.name || pName }),
      );
      return tableView(tableOf(doc, id), doc);
    },
  }),
  diagramTool({
    name: 'update_table',
    description:
      'Edit a single table: names, comment, color or position. For more than one table, update_tables does it in one call.',
    mode: 'write',
    input: withDiagram({ tableId: z.string(), ...tablePatch }),
    run(a, { doc }) {
      tableOf(doc, a.tableId);
      const { tableId, color, ...rest } = omitDiagram(a);
      updateEntity(doc, tableId, clean({ ...rest, color: color && tableColor(color) }));
      return tableView(tableOf(doc, tableId), doc);
    },
  }),
  diagramTool({
    name: 'update_tables',
    description:
      'Edit several tables in one call. Every entry names a tableId and the properties to change on it.',
    mode: 'write',
    input: withDiagram({
      tables: z
        .array(z.object({ tableId: z.string(), ...tablePatch }))
        .min(1)
        .max(500),
    }),
    run(a, { doc }) {
      const names = a.tables.map((t) => tableOf(doc, t.tableId)).map((e) => e.name || e.pName);
      const patches = a.tables.map(({ tableId, color, ...rest }) => ({
        tableId,
        patch: clean({ ...rest, color: color && tableColor(color) }),
      }));
      doc.transact(
        () => patches.forEach((p) => updateEntity(doc, p.tableId, p.patch)),
        new DomainOrigin({ action: 'entity.update', entity: summary(names) }),
      );
      return { updated: patches.map((p) => p.tableId) };
    },
  }),
  diagramTool({
    name: 'delete_table',
    description:
      'Remove a table along with its relationships. Foreign key columns that child tables received from it disappear as well.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ tableId: z.string() }),
    run(a, { doc }) {
      tableOf(doc, a.tableId);
      deleteEntity(doc, a.tableId);
      return { deleted: a.tableId };
    },
  }),
  diagramTool({
    name: 'import_sql',
    description:
      'Build tables and relationships from DDL. This is the best choice when adding more than a couple of tables. Understands CREATE TABLE and foreign keys added through ALTER TABLE, in the dialects of MySQL, MariaDB, PostgreSQL, Oracle, SQL Server and SQLite. New tables go to the right of what is already there, and a table is left out if its SQL name is taken.',
    mode: 'write',
    input: withDiagram({ sql: z.string().min(1).max(1_000_000) }),
    run(a, { doc }) {
      const { data, warnings } = importDdl(a.sql);
      if (!data.entities.length)
        throw new ToolError(['CREATE TABLE 문을 찾지 못했습니다.', ...warnings].join(' '));
      const merged = mergeData(doc, data);
      const created = merged.entityIds.map((id) => tableOf(doc, id));
      return {
        created: created.map((t) => ({ id: t.id, name: t.name, pName: t.pName })),
        skipped: merged.skipped,
        relations: relationsOf(doc).size,
        warnings,
      };
    },
  }),

  /* 컬럼 */
  diagramTool({
    name: 'add_column',
    description:
      'Append a column to a table and return its id. Adding a primary key column also gives child tables the matching foreign key. If a suitable domain exists, set `domain` rather than type.',
    mode: 'write',
    input: withDiagram({ tableId: z.string(), column: columnArg }),
    run(a, { doc }) {
      tableOf(doc, a.tableId);
      const columnId = addColumn(doc, a.tableId, columnInput(doc, a.column));
      const table = tableView(tableOf(doc, a.tableId), doc);
      return { tableId: a.tableId, columnId, column: table.columns.find((c) => c.id === columnId) };
    },
  }),
  diagramTool({
    name: 'update_column',
    description:
      'Edit a single column. A pk change carries over to child tables, just as in the editor. For a batch of columns, update_columns does it in one call.',
    mode: 'write',
    input: withDiagram({ tableId: z.string(), columnId: z.string(), patch: columnPatch }),
    run(a, { doc }) {
      patchColumn(doc, a.tableId, a.columnId, a.patch);
      return tableView(tableOf(doc, a.tableId), doc).columns.find((c) => c.id === a.columnId);
    },
  }),
  diagramTool({
    name: 'update_columns',
    description:
      'Edit several columns in one call, in the same table or in different ones. Every entry gives tableId, columnId and the patch to apply.',
    mode: 'write',
    input: withDiagram({
      columns: z
        .array(z.object({ tableId: z.string(), columnId: z.string(), patch: columnPatch }))
        .min(1)
        .max(1000),
    }),
    run(a, { doc }) {
      const tables = new Set<string>();
      const cols: string[] = [];
      for (const c of a.columns) {
        const t = tableOf(doc, c.tableId);
        const col = t.columns.find((x) => x.id === c.columnId);
        if (!col) throw new ToolError(`컬럼을 찾을 수 없습니다: ${c.columnId}`);
        tables.add(t.name || t.pName);
        cols.push(col.name || col.pName);
      }
      doc.transact(
        () => a.columns.forEach((c) => patchColumn(doc, c.tableId, c.columnId, c.patch)),
        new DomainOrigin({
          action: 'column.update',
          entity: summary([...tables]),
          column: summary(cols),
        }),
      );
      return { updated: a.columns.length };
    },
  }),
  diagramTool({
    name: 'delete_column',
    description:
      'Remove a column. For a primary key column, the foreign keys derived from it in child tables go too.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ tableId: z.string(), columnId: z.string() }),
    run(a, { doc }) {
      tableOf(doc, a.tableId);
      deleteColumn(doc, a.tableId, a.columnId);
      return { deleted: a.columnId };
    },
  }),

  /* 관계 */
  diagramTool({
    name: 'create_relation',
    description: `Link two existing tables. The child receives foreign key columns matching the parent's primary key; with identifying:true they also join the child's own primary key and continue down to its children. cardinality is one of ${CARDINALITIES.join('/')} and defaults to ZERO_OR_ONE_OR_MANY.`,
    mode: 'write',
    input: withDiagram({
      childTableId: z.string().describe('Table that receives the foreign key'),
      parentTableId: z.string().describe('Table the foreign key points to'),
      identifying: z.boolean().optional(),
      cardinality: z.enum(CARDINALITIES).optional(),
    }),
    run(a, { doc }) {
      tableOf(doc, a.childTableId);
      const parent = tableOf(doc, a.parentTableId);
      if (!parent.columns.some((c) => c.pk))
        throw new ToolError(`부모 테이블 [${parent.pName}]에 PK가 없습니다. PK를 먼저 만드세요.`);
      const id = createRelation(doc, {
        parentId: a.parentTableId,
        childId: a.childTableId,
        identifying: a.identifying ?? false,
        cardinality: a.cardinality ?? 'ZERO_OR_ONE_OR_MANY',
      });
      return relationViews(doc).find((r) => r.relGroupId === id);
    },
  }),
  diagramTool({
    name: 'update_relation',
    description:
      'Change a relationship (relGroupId) between identifying and non-identifying, or change its cardinality.',
    mode: 'write',
    input: withDiagram({
      relGroupId: z.string(),
      identifying: z.boolean().optional(),
      cardinality: z.enum(CARDINALITIES).optional(),
    }),
    run(a, { doc }) {
      relationOf(doc, a.relGroupId);
      updateRelation(
        doc,
        a.relGroupId,
        clean({ identifying: a.identifying, cardinality: a.cardinality }),
      );
      return relationViews(doc).find((r) => r.relGroupId === a.relGroupId);
    },
  }),
  diagramTool({
    name: 'delete_relation',
    description:
      'Remove a relationship, given the relGroupId that list_tables shows on its foreign key columns. Those columns are removed, and for identifying relationships the ones further down are too.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ relGroupId: z.string() }),
    run(a, { doc }) {
      relationOf(doc, a.relGroupId);
      deleteRelation(doc, a.relGroupId);
      return { deleted: a.relGroupId };
    },
  }),

  /* 도메인 */
  diagramTool({
    name: 'create_domain',
    description:
      "Define a named column type that columns can share, for example 'money' as decimal(12,2). Define the types you need before adding columns and refer to them by name. Using an existing name overwrites that domain.",
    mode: 'write',
    input: withDiagram({
      name: z.string().min(1),
      type: z.string().optional(),
      defaultValue: z.string().optional(),
    }),
    run(a, { doc }) {
      const existing = findDomainByName(doc, a.name);
      if (existing) updateDomain(doc, existing, clean({ type: a.type, default: a.defaultValue }));
      const id =
        existing ??
        createDomain(
          doc,
          clean({ name: a.name, type: a.type, default: a.defaultValue }) as { name: string },
        );
      return { ...domainList(doc).find((d) => d.id === id), updated: existing !== undefined };
    },
  }),
  diagramTool({
    name: 'update_domain',
    description: 'Edit a domain. Every column that uses it picks up the new type and default.',
    mode: 'write',
    input: withDiagram({
      domainId: z.string(),
      name: z.string().optional(),
      type: z.string().optional(),
      defaultValue: z.string().optional(),
    }),
    run(a, { doc }) {
      domainOf(doc, a.domainId);
      updateDomain(doc, a.domainId, clean({ name: a.name, type: a.type, default: a.defaultValue }));
      return domainList(doc).find((d) => d.id === a.domainId);
    },
  }),
  diagramTool({
    name: 'delete_domain',
    description:
      'Remove a domain. Its columns stay as they are, with their current type and default.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ domainId: z.string() }),
    run(a, { doc }) {
      domainOf(doc, a.domainId);
      deleteDomain(doc, a.domainId);
      return { deleted: a.domainId };
    },
  }),

  /* 메모 */
  diagramTool({
    name: 'create_memo',
    description: `Add a memo to the canvas. color is one of ${MEMO_COLOR_NAMES.join(', ')}, or a hex code. A free spot is chosen when position is omitted.`,
    mode: 'write',
    input: withDiagram({
      content: z.string().max(10_000).optional(),
      position: position.optional(),
      color: z.string().optional(),
      size: size.optional(),
    }),
    run(a, { doc }) {
      const w = a.size?.width ?? 200;
      const h = a.size?.height ?? 120;
      const id = createMemo(
        doc,
        clean({
          content: a.content,
          color: a.color === undefined ? undefined : memoColor(a.color),
          position: placeBox(doc, { w, h }, a.position),
          width: w,
          height: h,
        }) as Parameters<typeof createMemo>[1],
      );
      return memoView(memoOf(doc, id, 'memo'));
    },
  }),
  diagramTool({
    name: 'update_memo',
    description: 'Edit a memo: its text, color, size or position.',
    mode: 'write',
    input: withDiagram({
      memoId: z.string(),
      content: z.string().max(10_000).optional(),
      color: z.string().optional(),
      position: position.optional(),
      size: size.optional(),
    }),
    run(a, { doc }) {
      memoOf(doc, a.memoId, 'memo');
      updateMemo(
        doc,
        a.memoId,
        clean({
          content: a.content,
          color: a.color === undefined ? undefined : memoColor(a.color),
          position: a.position,
          width: a.size?.width,
          height: a.size?.height,
        }),
      );
      return memoView(memoOf(doc, a.memoId, 'memo'));
    },
  }),
  diagramTool({
    name: 'delete_memo',
    description: 'Remove a memo and any connectors joined to it.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ memoId: z.string() }),
    run(a, { doc }) {
      memoOf(doc, a.memoId, 'memo');
      deleteMemo(doc, a.memoId);
      return { deleted: a.memoId };
    },
  }),

  /* 도형·커넥터 */
  diagramTool({
    name: 'create_shape',
    description:
      'Draw a shape and return its id, which create_connector can use. shapeType covers basic shapes, flowchart symbols (process, decision, terminator, swimlane, cylinder, ...), UML symbols (names starting with uml) and sequence diagram parts (lifeline, activation, note, ref, divider, else). A frame groups what is inside it, and becomes a sequence fragment when fragmentType is given. In umlClass and umlInterface, put "--" on its own line between the name, the attributes and the methods.',
    mode: 'write',
    input: withDiagram({ shapeType: z.enum(SHAPE_ARGS), ...shapeFields }),
    run(a, env) {
      const { doc } = env;
      const kind = shapeKind(a, env);
      if (a.bottomHeader !== undefined || a.destroyed !== undefined)
        env.warn('bottomHeader·destroyed는 지원하지 않아 무시했습니다.');
      const spec = shapeSpec(kind.shape);
      const w = a.size?.width ?? spec.w;
      const h = a.size?.height ?? spec.h;
      const id = createMemo(
        doc,
        clean({
          shape: kind.shape,
          variant: kind.variant,
          content: a.text,
          color: a.color,
          stroke: a.strokeColor,
          textColor: a.textColor,
          fontSize: a.fontSize,
          rotation: a.rotation,
          position: placeBox(doc, { w, h }, a.position),
          width: w,
          height: h,
        }) as Parameters<typeof createMemo>[1],
      );
      return shapeView(memoOf(doc, id, 'shape'));
    },
  }),
  diagramTool({
    name: 'update_shape',
    description:
      'Edit how a shape looks or where it is. Its shapeType is fixed; create a new shape to get a different type.',
    mode: 'write',
    input: withDiagram({ shapeId: z.string(), ...shapeFields }),
    run(a, env) {
      const cur = memoOf(env.doc, a.shapeId, 'shape');
      let variant: string | undefined;
      if (a.fragmentType !== undefined) {
        if (cur.shape !== 'fragment')
          throw new ToolError(
            'fragmentType은 프래그먼트에만 쓸 수 있습니다. frame을 새로 만드세요.',
          );
        variant = a.fragmentType;
      }
      if (a.lifelineKind !== undefined) {
        if (cur.shape !== 'lifeline')
          throw new ToolError('lifelineKind는 생명선에만 쓸 수 있습니다.');
        variant = lifelineVariant(a.lifelineKind, env);
      }
      if (a.bottomHeader !== undefined || a.destroyed !== undefined)
        env.warn('bottomHeader·destroyed는 지원하지 않아 무시했습니다.');
      updateMemo(
        env.doc,
        a.shapeId,
        clean({
          content: a.text,
          color: a.color,
          stroke: a.strokeColor,
          textColor: a.textColor,
          fontSize: a.fontSize,
          rotation: a.rotation,
          variant,
          position: a.position,
          width: a.size?.width,
          height: a.size?.height,
        }),
      );
      return shapeView(memoOf(env.doc, a.shapeId, 'shape'));
    },
  }),
  diagramTool({
    name: 'delete_shape',
    description: 'Remove a shape and any connectors joined to it.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ shapeId: z.string() }),
    run(a, { doc }) {
      memoOf(doc, a.shapeId, 'shape');
      deleteMemo(doc, a.shapeId);
      return { deleted: a.shapeId };
    },
  }),
  diagramTool({
    name: 'create_connector',
    description:
      'Draw a line or arrow from one object to another (tables, memos or shapes, by id). It is only a drawing: for a foreign key relationship call create_relation. lineStyle is straight unless set to elbow or message. A message joins lifelines or activation bars in a sequence diagram; use the same id at both ends for a self-call, dashed for a reply, and leave y out to put it under the last message.',
    mode: 'write',
    input: withDiagram({
      from: z.string().describe('Id of the object the line starts from'),
      to: z.string().describe('Id of the object the line goes to'),
      ...connectorFields,
    }),
    run(a, env) {
      const { doc } = env;
      ignored(a, env);
      const line = a.lineStyle ?? 'straight';
      const { start, end } = heads(a, { start: 'none', end: 'filled' });
      let offset: number | undefined;
      if (line === 'message') {
        if (a.waypoints?.length) env.warn('메시지에는 waypoints를 쓸 수 없어 무시했습니다.');
        const fromItem = memosOf(doc).get(a.from);
        const top = fromItem ? readMemo(fromItem).position.y : 0;
        offset = (a.y ?? nextMessageY(doc, [a.from, a.to], top)) - top;
      }
      const id = createConnector(
        doc,
        clean({
          fromId: a.from,
          toId: a.to,
          line,
          start,
          end,
          dashed: a.dashed,
          color: a.color,
          width: a.lineWidth,
          label: a.label,
          waypoints: line === 'message' ? undefined : a.waypoints,
          offset,
        }) as Parameters<typeof createConnector>[1],
      );
      return connectorView(doc, readConnector(connectorsOf(doc).get(id)!));
    },
  }),
  diagramTool({
    name: 'update_connector',
    description:
      'Edit the look, label or route of a connector, or the y of a message. The objects it joins are fixed, and a message stays a message.',
    mode: 'write',
    input: withDiagram({ connectorId: z.string(), ...connectorFields }),
    run(a, env) {
      const { doc } = env;
      ignored(a, env);
      const raw = connectorsOf(doc).get(a.connectorId);
      if (!raw) throw new ToolError(`커넥터를 찾을 수 없습니다: ${a.connectorId}`);
      const cur = readConnector(raw);
      if (a.lineStyle && (a.lineStyle === 'message') !== (cur.line === 'message'))
        throw new ToolError('메시지와 다른 선 모양은 서로 바꿀 수 없습니다.');
      const { start, end } = heads(a, cur);
      let offset: number | undefined;
      if (a.y !== undefined) {
        if (cur.line !== 'message') throw new ToolError('y는 메시지에만 쓸 수 있습니다.');
        offset = a.y - (messageY(doc, cur) - Math.max(54, cur.offset));
      }
      updateConnector(
        doc,
        a.connectorId,
        clean({
          line: a.lineStyle,
          start,
          end,
          dashed: a.dashed,
          color: a.color,
          width: a.lineWidth,
          label: a.label,
          waypoints: a.waypoints,
          offset,
        }),
      );
      return connectorView(doc, readConnector(raw));
    },
  }),
  diagramTool({
    name: 'delete_connector',
    description: 'Remove a connector.',
    mode: 'write',
    destructive: true,
    input: withDiagram({ connectorId: z.string() }),
    run(a, { doc }) {
      if (!connectorsOf(doc).has(a.connectorId))
        throw new ToolError(`커넥터를 찾을 수 없습니다: ${a.connectorId}`);
      deleteConnector(doc, a.connectorId);
      return { deleted: a.connectorId };
    },
  }),

  /* 한 번에 그리기 */
  diagramTool({
    name: 'create_sequence_diagram',
    description: `Draw a whole sequence diagram. Much easier than placing shapes and connectors yourself. Give 1-${MAX_PARTICIPANTS} participants in left-to-right order, each a name or {name, kind}, and up to ${MAX_MESSAGES} messages in time order. A message needs from and to (the same name for a self-call) and may be marked reply (dashed), async (open arrowhead) or failure (ends in X). Extras refer to messages by position, counting from 0: notes sit over the named participants, dividers cross the diagram (both go after afterMessage; -1 is the very top and leaving it out means the end), fragments such as alt or loop wrap fromMessage to toMessage with elseAt marking the branches, and activations show when a participant is busy. autoActivation works activations out from requests and replies; autoNumber numbers the messages, optionally from a given number. position is the top-left corner; by default the diagram goes to the right of what is already there.`,
    mode: 'write',
    input: withDiagram({
      participants: z
        .array(
          z.union([
            z.string(),
            z.object({
              name: z.string(),
              kind: z.enum(LIFELINE_KINDS).optional(),
              bottomHeader: z.boolean().optional(),
              destroyed: z.boolean().optional(),
            }),
          ]),
        )
        .min(1)
        .max(MAX_PARTICIPANTS),
      messages: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            text: z.string().optional(),
            reply: z.boolean().optional(),
            async: z.boolean().optional(),
            failure: z.boolean().optional(),
            delay: z.number().optional().describe('Not supported, ignored'),
            color: z.string().optional(),
          }),
        )
        .max(MAX_MESSAGES)
        .optional(),
      notes: z
        .array(
          z.object({
            text: z.string().optional(),
            over: z.array(z.string()).min(1),
            afterMessage: z.number().optional(),
          }),
        )
        .optional(),
      dividers: z
        .array(z.object({ text: z.string().optional(), afterMessage: z.number().optional() }))
        .optional(),
      fragments: z
        .array(
          z.object({
            type: z.string(),
            text: z.string().optional().describe('Guard condition, displayed in brackets'),
            fromMessage: z.number(),
            toMessage: z.number(),
            elseAt: z
              .array(z.object({ message: z.number(), text: z.string().optional() }))
              .optional(),
          }),
        )
        .optional(),
      activations: z
        .array(
          z.object({ participant: z.string(), fromMessage: z.number(), toMessage: z.number() }),
        )
        .optional(),
      autoNumber: z.union([z.boolean(), z.number()]).optional(),
      autoActivation: z.boolean().optional(),
      position: position.optional(),
    }),
    run(a, { doc }) {
      const input = omitDiagram(a);
      return createSequenceDiagram(doc, stripUndefined(input) as SequenceInput);
    },
  }),
  diagramTool({
    name: 'create_flowchart',
    description: `Draw a whole flowchart; positions are worked out from the edges, and cycles are allowed. Each node has an id of your choice and a type from ${FLOW_NODE_TYPES.join('/')} (process if omitted). Edges refer to those ids, and their text holds branch labels such as Yes or No. The flow runs downward (TB) unless direction is LR. With lanes, nodes are grouped into swimlane columns: this works only for TB, and each node must be in one lane. origin is the top-left corner; by default the chart goes to the right of what is already there.`,
    mode: 'write',
    input: withDiagram({
      nodes: z
        .array(
          z.object({
            id: z.string(),
            type: z.enum(FLOW_NODE_TYPES).optional(),
            text: z
              .string()
              .optional()
              .describe('Text in the node; the id is shown when omitted. \\n starts a new line'),
            color: z.string().optional(),
          }),
        )
        .min(1)
        .max(300),
      edges: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            text: z.string().optional(),
            dashed: z.boolean().optional(),
            color: z.string().optional(),
          }),
        )
        .max(600)
        .optional(),
      direction: z.enum(['TB', 'LR']).optional(),
      lanes: z
        .array(z.object({ name: z.string().optional(), nodes: z.array(z.string()) }))
        .optional(),
      origin: position.optional(),
    }),
    run(a, { doc }) {
      const input = omitDiagram(a);
      return createFlowchart(doc, stripUndefined(input) as FlowchartInput);
    },
  }),
  diagramTool({
    name: 'create_class_diagram',
    description: `Draw a whole class diagram; positions are worked out so that parents sit above their children. Every class or interface needs a distinct name, and attributes and methods are lists of lines displayed exactly as given, such as "+ total(): number". Relations are ${CLASS_RELATIONS.join('/')}. Direction matters: inherit goes from the child to its parent, realize from the class to the interface, and aggregate or compose from the whole to its part. origin is the top-left corner; by default the diagram goes to the right of what is already there.`,
    mode: 'write',
    input: withDiagram({
      classes: z
        .array(
          z.object({
            name: z.string(),
            kind: z.enum(['class', 'interface']).optional(),
            stereotype: z.string().optional(),
            attributes: z.array(z.string()).optional(),
            methods: z.array(z.string()).optional(),
            color: z.string().optional(),
          }),
        )
        .min(1)
        .max(200),
      relations: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            type: z.enum(CLASS_RELATIONS),
            label: z.string().optional(),
            color: z.string().optional(),
          }),
        )
        .max(600)
        .optional(),
      origin: position.optional(),
    }),
    run(a, { doc }) {
      const input = omitDiagram(a);
      return createClassDiagram(doc, stripUndefined(input) as ClassDiagramInput);
    },
  }),
  diagramTool({
    name: 'set_sequence_options',
    description:
      'Switch numbering of sequence messages. true numbers them from 1, a number sets where to start, false removes them. Messages are counted from top to bottom.',
    mode: 'write',
    input: withDiagram({ autoNumber: z.union([z.boolean(), z.number().int()]) }),
    run(a, { doc }) {
      const messages = setSequenceNumbering(doc, a.autoNumber);
      return { autoNumber: a.autoNumber, messages };
    },
  }),
].map((t) => (KEYED_TOOLS.has(t.name) ? withIdempotencyKey(t) : t));

/* ───────── 나머지 도우미 ───────── */

/** 히스토리 한 줄에 넣을 이름 목록(길면 줄임) */
function summary(names: string[]) {
  return names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} 외 ${names.length - 3}개`;
}

function relationOf(doc: Y.Doc, id: string) {
  const r = relationsOf(doc).get(id);
  if (!r) throw new ToolError(`관계를 찾을 수 없습니다: ${id}`);
  return readRelation(r);
}

function domainOf(doc: Y.Doc, id: string) {
  if (!domainsOf(doc).has(id)) throw new ToolError(`도메인을 찾을 수 없습니다: ${id}`);
}

/** 두 끝의 기존 메시지 아래(없으면 생명선 머리 아래) */
function nextMessageY(doc: Y.Doc, ends: string[], top: number) {
  const ys = [...connectorsOf(doc).values()]
    .map(readConnector)
    .filter((c) => c.line === 'message' && (ends.includes(c.fromId) || ends.includes(c.toId)))
    .map((c) => messageY(doc, c));
  return ys.length ? Math.max(...ys) + 50 : top + 90;
}

/** zod 결과의 선택 필드(undefined)를 깊이 뺀다(도메인 입력 타입은 exactOptionalPropertyTypes) */
const stripUndefined = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
