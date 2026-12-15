import { DomainError } from '@erdhub/domain';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { publicOrigin } from '../origin.js';
import { mcpPath } from '../routes/oauth.js';
import { TOOLS, toolByName, type ToolContext } from './tools.js';
import { ToolError } from './views.js';

/**
 * MCP 서버(Streamable HTTP). 세션 없이 요청마다 JSON으로 답한다(SSE 스트림 없음, GET은 405).
 * 인증은 Bearer 토큰(개인 토큰 또는 OAuth 액세스 토큰)만 받는다(app.ts에서 req.user로 채움).
 */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `ERDHub is a collaborative ERD (entity-relationship diagram) editor. Edits made through these tools appear immediately to everyone who has the ERD open and are recorded in its history.
- Every ERD tool takes \`diagram\`: an ERD id or its address (…/d/<id>). Use list_diagrams to find one, or create_diagram to start a new one.
- Read get_snapshot (or list_tables) before editing to learn the existing ids.
- To build a schema with relationships, prefer import_sql (CREATE TABLE … with FOREIGN KEY). Otherwise: create_domain for each distinct type, create_table, then create_relation.
- For sequence diagrams, flowcharts and class diagrams use create_sequence_diagram / create_flowchart / create_class_diagram instead of many create_shape/create_connector calls.
- export_sql returns the DDL of the whole ERD.`;

interface RpcMessage {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

type RpcId = string | number | null;
const isId = (v: unknown): v is RpcId =>
  typeof v === 'string' || typeof v === 'number' || v === null;

const rpcError = (id: RpcId, code: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});
const rpcResult = (id: RpcId, result: unknown) => ({ jsonrpc: '2.0', id, result });
const text = (value: unknown, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});

async function handle(raw: unknown, ctx: ToolContext) {
  const m = (raw && typeof raw === 'object' ? raw : {}) as RpcMessage;
  const hasId = 'id' in m && m.id !== undefined;
  const id: RpcId = hasId && isId(m.id) ? m.id : null;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string')
    return hasId || !raw || typeof raw !== 'object'
      ? rpcError(id, -32600, 'Invalid Request')
      : null;
  // 알림(notifications/initialized 등)에는 답하지 않는다
  if (!hasId) return null;
  const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<
    string,
    unknown
  >;

  switch (m.method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return rpcResult(id, {
        protocolVersion:
          typeof asked === 'string' && PROTOCOL_VERSIONS.includes(asked)
            ? asked
            : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'erdhub', title: 'ERDHub', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, {
        tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          annotations,
        })),
      });
    case 'tools/call': {
      const tool = typeof params.name === 'string' ? toolByName.get(params.name) : undefined;
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(params.name)}`);
      try {
        return rpcResult(id, text(await tool.call(ctx, params.arguments)));
      } catch (err) {
        if (err instanceof ToolError || err instanceof DomainError)
          return rpcResult(id, text(err.message, true));
        ctx.app.log.error({ err, tool: tool.name }, 'MCP tool failed');
        return rpcResult(id, text('서버 오류가 발생했습니다. 잠시 뒤에 다시 시도하세요.', true));
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${m.method}`);
  }
}

export async function mcpRoutes(app: FastifyInstance) {
  const originOf = (req: { protocol: string; headers: { host?: string | undefined } }) =>
    publicOrigin(app.opts, req.protocol, req.headers.host);

  /** 토큰이 없거나 잘못됐으면 401 + 인증 서버 안내(클라이언트가 OAuth를 시작한다) */
  const unauthorized = (reply: FastifyReply, origin: string, hadToken: boolean) =>
    reply
      .code(401)
      .header(
        'www-authenticate',
        `Bearer realm="erdhub-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource${mcpPath}"` +
          (hadToken ? ', error="invalid_token"' : ''),
      )
      .send({ error: 'UNAUTHORIZED', message: '토큰이 없거나 만료되었습니다.' });

  app.post(
    mcpPath,
    { config: { rateLimit: { max: 300, timeWindow: 60_000 } } },
    async (req, reply) => {
      const origin = originOf(req);
      if (!req.user) return unauthorized(reply, origin, !!req.headers.authorization);
      const ctx: ToolContext = { app, user: req.user, origin };
      const batch = Array.isArray(req.body);
      const messages: unknown[] = batch ? (req.body as unknown[]) : [req.body];
      const out = [];
      for (const m of messages) {
        const r = await handle(m, ctx);
        if (r) out.push(r);
      }
      if (!out.length) return reply.code(202).send();
      return batch ? out : out[0];
    },
  );

  const notAllowed = (_req: unknown, reply: FastifyReply) =>
    reply
      .code(405)
      .header('allow', 'POST')
      .send({ error: 'METHOD_NOT_ALLOWED', message: 'POST만 지원합니다(SSE 스트림 없음).' });
  app.get(mcpPath, notAllowed);
  app.delete(mcpPath, notAllowed);
}
