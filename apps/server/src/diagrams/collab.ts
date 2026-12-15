import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { appendLog, DomainOrigin, formatChange } from '@erdhub/domain';
import { Hocuspocus, type Document } from '@hocuspocus/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import { SESSION_COOKIE, validateSession } from '../auth/session.js';
import { diagramDocs, diagramSnapshots, diagrams } from '../db/schema.js';
import { isAllowedOrigin } from '../origin.js';
import { accessOf, atLeast, type Role } from './access.js';

export const COLLAB_PATH = '/api/collab';
/**
 * 자동 버전(버전 기록): 고치는 동안 VERSION_MS마다, 그리고 마지막 사람이 나갈 때 하나씩 남긴다.
 * 이름을 붙이지 않은 자동 버전은 최근 VERSION_KEEP개와, 그 전은 날마다 마지막 하나씩 VERSION_DAYS일까지 둔다
 */
export const VERSION_MS = 5 * 60 * 1000;
export const VERSION_KEEP = 500;
const VERSION_DAYS = 400;
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** 서버 편집(MCP) 뒤 문서를 열어 두는 시간. 이어지는 AI 편집을 한 버전으로 묶는다 */
export const DIRECT_IDLE_MS = 60_000;

/** 연결마다 붙는 정보(onAuthenticate에서 채움) */
export interface CollabContext {
  user: { id: string; name: string; avatarUrl: string | null } | null;
  role: Role;
}

/**
 * 실시간 문서 방(Hocuspocus). 문서 이름 = ERD id.
 * - 같은 세션 쿠키로 인증, 편집자 미만은 readOnly 연결(서버가 쓰기 업데이트를 거부)
 * - 문서 상태는 diagram_docs에 저장(변경 후 1초, 최대 10초 간격)
 */
export function createCollab(app: FastifyInstance) {
  const { db } = app.deps;
  /** ERD별로 마지막 버전 이후 고친 사람들(로그인하지 않은 편집자는 목록에 없지만 변경은 기록된다) */
  const pending = new Map<string, Set<string>>();
  /** 실시간 연결한 적 있는 관리자 id(점검 시작 때 끊지 않을 사람) */
  const admins = new Set<string>();
  /** 서버 편집용으로 열어 둔 문서(마지막 편집 후 DIRECT_IDLE_MS 뒤 닫는다) */
  const direct = new Map<
    string,
    { conn: ReturnType<Hocuspocus['openDirectConnection']>; timer?: NodeJS.Timeout }
  >();

  function closeDirect(name: string) {
    const d = direct.get(name);
    if (!d) return;
    clearTimeout(d.timer);
    direct.delete(name);
    void d.conn.then((c) => c.disconnect()).catch((err) => app.log.error(err));
  }

  async function openDirect(name: string): Promise<Y.Doc> {
    let d = direct.get(name);
    if (!d) {
      const conn = hocuspocus.openDirectConnection(name);
      d = { conn };
      direct.set(name, d);
      conn.catch(() => direct.delete(name));
    }
    clearTimeout(d.timer);
    d.timer = setTimeout(() => closeDirect(name), DIRECT_IDLE_MS);
    return (await d.conn).document!;
  }

  async function store(name: string, document: Y.Doc, force = false) {
    const state = Y.encodeStateAsUpdate(document);
    const [exists] = await db
      .select({ id: diagrams.id })
      .from(diagrams)
      .where(eq(diagrams.id, name));
    if (!exists) return; // 그새 삭제된 ERD
    await db
      .insert(diagramDocs)
      .values({ diagramId: name, state })
      .onConflictDoUpdate({ target: diagramDocs.diagramId, set: { state, updatedAt: new Date() } });
    const entityCount = document.getMap('entities').size;
    await db
      .update(diagrams)
      .set({ entityCount, docSize: state.byteLength, updatedAt: new Date() })
      .where(eq(diagrams.id, name));
    await version(name, state, entityCount, force);
  }

  /** 바뀐 것이 있고 마지막 버전이 VERSION_MS보다 오래됐으면(force면 바로) 자동 버전을 남긴다 */
  async function version(
    diagramId: string,
    state: Uint8Array,
    entityCount: number,
    force: boolean,
  ) {
    const editors = pending.get(diagramId);
    if (!editors) return;
    if (!force) {
      const [last] = await db
        .select({ at: diagramSnapshots.createdAt })
        .from(diagramSnapshots)
        .where(and(eq(diagramSnapshots.diagramId, diagramId), eq(diagramSnapshots.kind, 'AUTO')))
        .orderBy(desc(diagramSnapshots.createdAt))
        .limit(1);
      if (last && Date.now() - last.at.getTime() < VERSION_MS) return;
    }
    // 저장하는 사이에 들어온 편집자는 다음 버전으로
    pending.delete(diagramId);
    await db
      .insert(diagramSnapshots)
      .values({ diagramId, kind: 'AUTO', state, entityCount, editors: [...editors] });
    await db.execute(sql`
      delete from ${diagramSnapshots} where id in (
        select id from (
          select id, created_at,
            row_number() over (order by created_at desc) as nth,
            row_number() over (partition by created_at::date order by created_at desc) as nth_of_day
          from ${diagramSnapshots}
          where diagram_id = ${diagramId} and kind = 'AUTO' and name = '') v
        where nth > ${VERSION_KEEP}
          and (nth_of_day > 1 or created_at < now() - make_interval(days => ${VERSION_DAYS})))`);
  }

  const hocuspocus = new Hocuspocus<CollabContext>({
    quiet: true,
    debounce: 1000,
    maxDebounce: 10_000,

    async onAuthenticate({ documentName, requestHeaders, connectionConfig }) {
      const token = app.parseCookie(requestHeaders.get('cookie') ?? '')[SESSION_COOKIE];
      const session = token ? await validateSession(db, token) : null;
      const user = session?.user ?? null;
      if (app.settings.maintenance.on && !(user && app.isAdmin(user)))
        throw new Error('MAINTENANCE');
      const access = await accessOf(db, documentName, user?.id ?? null);
      if (!access?.role) throw new Error('FORBIDDEN');
      connectionConfig.readOnly = !atLeast(access.role, 'EDITOR');
      if (user && app.isAdmin(user)) admins.add(user.id);
      return {
        user: user && { id: user.id, name: user.name, avatarUrl: user.avatarUrl },
        role: access.role,
      } satisfies CollabContext;
    },

    async onLoadDocument({ document, documentName }) {
      const [row] = await db
        .select({ state: diagramDocs.state })
        .from(diagramDocs)
        .where(eq(diagramDocs.diagramId, documentName));
      if (row) Y.applyUpdate(document, row.state);
    },

    async onStoreDocument({ document, documentName }) {
      await store(documentName, document);
    },

    // 누가 고쳤는지 모은다(읽기 전용 연결의 쓰기는 이미 거부됨)
    async onChange({ documentName, context }) {
      let editors = pending.get(documentName);
      if (!editors) pending.set(documentName, (editors = new Set()));
      if (context?.user) editors.add(context.user.id);
    },

    // 마지막 사람이 나가면 그때까지의 변경을 한 버전으로
    async onDisconnect({ documentName, document, clientsCount }) {
      if (clientsCount > 0 || !pending.has(documentName)) return;
      await store(documentName, document, true).catch((err) => app.log.error(err));
    },

    // 접속자 표시의 이름·사진은 서버가 아는 값으로 덮어쓴다(다른 사람 행세 방지)
    async beforeHandleAwareness({ states, context }) {
      for (const state of states.values()) {
        if (state.user || context?.user) {
          state.user = context?.user
            ? {
                ...state.user,
                id: context.user.id,
                name: context.user.name,
                avatarUrl: context.user.avatarUrl,
              }
            : { ...state.user, id: null, name: '익명', avatarUrl: null };
        }
      }
    },
  });

  // 한 번에 보내는 변경의 최대 크기(큰 붙여넣기·가져오기도 이 안에 든다)
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  function onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== COLLAB_PATH) return;
    // 다른 사이트에서 쿠키를 실어 여는 연결 차단(CSWSH)
    if (!isAllowedOrigin(app.opts, req.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      const conn = hocuspocus.handleConnection(ws, new Request(url, { headers }));
      ws.on('message', (data: Buffer) =>
        conn.handleMessage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      );
      ws.on('pong', () => conn.touch());
      ws.on('close', (code, reason) => conn.handleClose({ code, reason: reason.toString() }));
    });
  }

  app.server.on('upgrade', onUpgrade);

  app.addHook('onClose', async () => {
    app.server.off('upgrade', onUpgrade);
    for (const d of direct.values()) clearTimeout(d.timer);
    direct.clear();
    // 종료 전에 열린 문서를 모두 저장
    await Promise.all(
      [...hocuspocus.documents.values()].map((d: Document) =>
        store(d.name, d, true).catch((err) => app.log.error(err)),
      ),
    );
    hocuspocus.closeConnections();
    for (const c of wss.clients) c.terminate();
    wss.close();
  });

  return {
    hocuspocus,
    /** 권한이 바뀌면 그 방의 웹소켓을 끊어 클라이언트가 새 권한으로 다시 접속하게 한다 */
    reconnect(diagramId: string) {
      const d = hocuspocus.documents.get(diagramId);
      for (const conn of d?.connections.keys() ?? []) conn.webSocket.close(4001, 'ACCESS_CHANGED');
    },
    /** 이 사용자의 실시간 연결을 모두 끊는다(정지·기기 로그아웃). 클라이언트는 다시 접속을 시도한다 */
    disconnectUser(userId: string) {
      for (const d of hocuspocus.documents.values())
        for (const conn of d.connections.keys())
          if ((conn.context as CollabContext | undefined)?.user?.id === userId)
            conn.webSocket.close(4001, 'ACCESS_CHANGED');
    },
    /** 관리자가 아닌 연결을 모두 끊는다(점검 시작) */
    disconnectNonAdmins() {
      for (const d of hocuspocus.documents.values())
        for (const conn of d.connections.keys()) {
          const user = (conn.context as CollabContext | undefined)?.user;
          if (!user || !admins.has(user.id)) conn.webSocket.close(4003, 'MAINTENANCE');
        }
    },
    /** 열린 방의 모든 접속자에게 알린다(댓글·채팅이 바뀌었으니 다시 불러오라는 신호 등) */
    broadcast(diagramId: string, payload: { type: string; deleted?: string }) {
      hocuspocus.documents.get(diagramId)?.broadcastStateless(JSON.stringify(payload));
    },
    /** ERD가 삭제되면 열린 방을 닫는다(저장하지 않음) */
    drop(diagramId: string) {
      closeDirect(diagramId);
      pending.delete(diagramId);
      hocuspocus.closeConnections(diagramId);
      hocuspocus.debouncer.cancel(`onStoreDocument-${diagramId}`);
    },
    /** 열린 문서가 있으면 저장(사본 만들기 전에 최신 상태 반영) */
    async flush(diagramId: string) {
      const d = hocuspocus.documents.get(diagramId);
      if (d) await store(diagramId, d);
    },
    /** 아직 버전으로 남지 않은 변경이 있으면 지금 버전으로 남긴다(되돌리기 전에) */
    async saveVersion(diagramId: string) {
      const d = hocuspocus.documents.get(diagramId);
      if (d) await store(diagramId, d, true);
    },
    /**
     * 서버에서 문서를 고친다(MCP). 접속자에게는 바로 퍼지고 저장·버전은 웹 편집과 같은 경로를 탄다.
     * 도메인 연산의 변경 설명을 히스토리에 "이름 (AI)"로 남긴다(실패해 중간까지만 바뀌어도 바뀐 만큼)
     */
    async edit<T>(
      diagramId: string,
      user: { id: string; name: string },
      fn: (doc: Y.Doc) => T,
    ): Promise<T> {
      const doc = await openDirect(diagramId);
      const messages: string[] = [];
      const collect = (tr: Y.Transaction) => {
        if (tr.origin instanceof DomainOrigin) messages.push(formatChange(tr.origin.message));
      };
      doc.on('afterTransaction', collect);
      try {
        return fn(doc);
      } finally {
        doc.off('afterTransaction', collect);
        if (messages.length) {
          const at = Date.now();
          for (const message of messages)
            appendLog(doc, { message, user: `${user.name} (AI)`, at });
          let editors = pending.get(diagramId);
          if (!editors) pending.set(diagramId, (editors = new Set()));
          editors.add(user.id);
        }
      }
    },
    /** 읽기용 문서: 열린 방이면 그 문서, 아니면 저장된 상태(저장·버전을 건드리지 않는다) */
    async read(diagramId: string): Promise<Y.Doc> {
      const open = hocuspocus.documents.get(diagramId);
      if (open) return open;
      const doc = new Y.Doc();
      const [row] = await db
        .select({ state: diagramDocs.state })
        .from(diagramDocs)
        .where(eq(diagramDocs.diagramId, diagramId));
      if (row) Y.applyUpdate(doc, row.state);
      return doc;
    },
    /** 마지막 버전 이후 고친 사람들(바뀐 것이 없으면 null) */
    pendingEditors(diagramId: string): string[] | null {
      const e = pending.get(diagramId);
      return e ? [...e] : null;
    },
  };
}

export type Collab = ReturnType<typeof createCollab>;
