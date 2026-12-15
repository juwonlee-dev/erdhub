import { HocuspocusProvider } from '@hocuspocus/provider';
import {
  appendLog,
  connectorsOf,
  readConnector,
  type ConnectorData,
  formatChange,
  domainsOf,
  DomainOrigin,
  entitiesOf,
  memosOf,
  metaOf,
  readDomain,
  readEntity,
  readMemo,
  readMeta,
  readRelation,
  relationsOf,
  replaceContent,
  type DiagramMeta,
  type DomainData,
  type EntityData,
  type MemoData,
  type RelationData,
  type SnapshotData,
} from '@erdhub/domain';
import { MAINTENANCE_EVENT } from '../api';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { Cursor, Peer, PeerUser, Presence } from './presence';

/** 서버 연결 상태(저장 상태 표시·읽기 전용 판단에 쓴다) */
export interface NetStatus {
  /** local: 이 브라우저에만 저장하는 문서(/editor) */
  mode: 'local' | 'online';
  connected: boolean;
  /** 서버와 처음 동기화를 마쳤는지 */
  synced: boolean;
  /** 아직 서버에 반영되지 않은 내 변경 수 */
  pending: number;
  /** 서버가 읽기 전용으로 연결함(편집 권한 없음) */
  readOnly: boolean;
  /** 서버가 접속을 거부함(권한 없음·삭제됨) */
  denied: boolean;
}

export interface Snapshot {
  /** 바뀌지 않은 항목은 이전과 같은 객체라서 React.memo가 다시 그리지 않는다 */
  entities: Map<string, EntityData>;
  memos: Map<string, MemoData>;
  connectors: Map<string, ConnectorData>;
  relations: RelationData[];
  domains: DomainData[];
  meta: DiagramMeta;
  canUndo: boolean;
  canRedo: boolean;
  net: NetStatus;
}

export interface SessionOptions {
  /** 서버 ERD id. 없으면 이 브라우저에만 저장 */
  /** presence: false면 접속자 목록에 나를 알리지 않는다(임베드 보기) */
  room?: { id: string; user: PeerUser; connect?: boolean; presence?: boolean };
  /** 로컬 문서 이름(room이 없을 때) */
  localName?: string;
  /** 버전 미리보기: 이 내용으로 메모리에만 연다(브라우저에 저장하지 않음) */
  data?: SnapshotData;
}

export const docStoreName = (id: string) => `erdhub-doc-${id}`;

/**
 * ERD 문서 하나를 연 상태: Y.Doc + 브라우저 저장(IndexedDB, 오프라인 편집) + 서버 동기화(Hocuspocus)
 * + 내 변경만 되돌리는 UndoManager + 접속자 정보(awareness).
 */
export class DiagramSession {
  readonly doc = new Y.Doc();
  readonly undo: Y.UndoManager;
  readonly ready: Promise<void>;
  provider: HocuspocusProvider | null = null;
  /** 로그인 없이 쓰는 체험용 ERD(/editor). 엔티티 수와 내보내기를 제한한다(trial.ts) */
  readonly trial: boolean;
  /** 서버가 방에 보내는 신호(댓글·채팅이 바뀜 등). 'connected'는 다시 연결됨 */
  private signalListeners = new Set<(type: string, data: Record<string, unknown>) => void>();
  private readonly persistence: IndexeddbPersistence | null;
  private readonly room: SessionOptions['room'];
  private snap: Snapshot;
  private net: NetStatus;
  private listeners = new Set<() => void>();
  private dirtyEntities = new Set<string>();
  private dirtyMemos = new Set<string>();
  private dirtyConnectors = new Set<string>();
  /** 바뀐 관계·도메인·메타. 안 바뀌었으면 이전 값을 그대로 써서 화면 전체가 다시 그려지지 않게 한다 */
  private dirtyParts = new Set<'relations' | 'domains' | 'meta'>();
  /** 연결이 끊긴 동안 쌓인 내 변경 수 */
  private offlineChanges = 0;
  private typing = false;

  constructor(opts: SessionOptions) {
    this.room = opts.room;
    this.net = {
      mode: opts.room ? 'online' : 'local',
      connected: false,
      synced: false,
      pending: 0,
      readOnly: false,
      denied: false,
    };
    this.trial = !opts.room && !opts.data;
    this.persistence = opts.data
      ? null
      : new IndexeddbPersistence(
          opts.room ? docStoreName(opts.room.id) : (opts.localName ?? 'erdhub-local'),
          this.doc,
        );
    if (opts.data) replaceContent(this.doc, opts.data);
    this.undo = new Y.UndoManager(
      [
        entitiesOf(this.doc),
        relationsOf(this.doc),
        domainsOf(this.doc),
        memosOf(this.doc),
        connectorsOf(this.doc),
      ],
      // 한 번의 도메인 연산 = Undo 한 단계. 셀 입력 중의 글자들은 beginTyping~endTyping을 한 단계로 묶는다
      { trackedOrigins: new Set([DomainOrigin]), captureTimeout: 2 ** 31 },
    );
    this.doc.on('afterTransaction', (tr) => {
      if (!this.typing) this.undo.stopCapturing();
      if (tr.local && tr.origin instanceof DomainOrigin && this.room && !this.net.connected) {
        this.offlineChanges++;
      }
      // 히스토리 패널용 변경 기록(내 변경만. 다른 사람 것은 그 사람이 남긴다)
      if (tr.local && tr.origin instanceof DomainOrigin) {
        const message = formatChange(tr.origin.message);
        queueMicrotask(() =>
          appendLog(this.doc, { message, user: this.room?.user.name ?? '나', at: Date.now() }),
        );
      }
      this.refresh();
    });
    this.snap = this.build(true);

    this.ready = (this.persistence?.whenSynced ?? Promise.resolve()).then(async () => {
      // 저장소에서 불러온 내용은 Undo 대상이 아니다
      this.undo.clear();
      if (opts.room && opts.room.connect !== false) this.connect();
      // 이 브라우저에 처음 여는 ERD면 서버 내용을 잠깐 기다린다(오프라인이면 바로 연다)
      if (this.provider && entitiesOf(this.doc).size === 0 && navigator.onLine) {
        await this.waitSynced(4000);
      }
      this.snap = this.build(true);
      this.emit();
    });

    const mark = (set: Set<string>) => (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      for (const ev of events) {
        if (ev.path.length > 0) set.add(String(ev.path[0]));
        else for (const key of ev.changes.keys.keys()) set.add(key);
      }
    };
    entitiesOf(this.doc).observeDeep(mark(this.dirtyEntities));
    memosOf(this.doc).observeDeep(mark(this.dirtyMemos));
    connectorsOf(this.doc).observeDeep(mark(this.dirtyConnectors));
    relationsOf(this.doc).observeDeep(() => this.dirtyParts.add('relations'));
    domainsOf(this.doc).observeDeep(() => this.dirtyParts.add('domains'));
    metaOf(this.doc).observeDeep(() => this.dirtyParts.add('meta'));
    const onStack = () => this.refresh();
    this.undo.on('stack-item-added', onStack);
    this.undo.on('stack-item-popped', onStack);
    this.undo.on('stack-cleared', onStack);
  }

  /** 서버 신호 구독. 해제 함수를 돌려준다 */
  onSignal(fn: (type: string, data: Record<string, unknown>) => void): () => void {
    this.signalListeners.add(fn);
    return () => this.signalListeners.delete(fn);
  }

  private emitSignal(type: string, data: Record<string, unknown> = {}) {
    for (const fn of this.signalListeners) fn(type, data);
  }

  /** 서버 동기화 시작(오프라인에서 만든 ERD는 서버에 생성된 뒤 호출) */
  connect(): void {
    if (this.provider || !this.room) return;
    const room = this.room;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/collab`;
    const setNet = (patch: Partial<NetStatus>) => {
      this.net = { ...this.net, ...patch };
      this.refresh();
    };
    this.provider = new HocuspocusProvider({
      url,
      name: room.id,
      document: this.doc,
      token: 'cookie', // 실제 인증은 세션 쿠키로 한다
      onStatus: ({ status }) => {
        if (status !== 'connected') setNet({ connected: false });
      },
      onAuthenticated: ({ scope }) => {
        setNet({ connected: true, readOnly: scope === 'readonly', denied: false });
        // 끊긴 사이에 바뀐 댓글·채팅을 다시 불러오게
        this.emitSignal('connected');
      },
      onStateless: ({ payload }) => {
        try {
          const data = JSON.parse(payload) as Record<string, unknown>;
          if (typeof data.type === 'string') this.emitSignal(data.type, data);
        } catch {
          // 모르는 형식은 무시
        }
      },
      onAuthenticationFailed: ({ reason }) => {
        if (reason.includes('MAINTENANCE'))
          window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT));
        setNet({ denied: true, connected: false });
      },
      onSynced: ({ state }) => {
        if (state) this.offlineChanges = 0;
        setNet({ synced: state || this.net.synced });
      },
      onUnsyncedChanges: () => this.refresh(),
      onAwarenessChange: () => this.updatePeers(),
    });
    if (room.presence !== false) this.provider.setAwarenessField('user', room.user);
    // 브라우저가 오프라인을 알리면 소켓이 끊기길 기다리지 않고 바로 오프라인으로 바꾼다
    window.addEventListener('offline', this.onOffline);
    window.addEventListener('online', this.onOnline);
  }

  private onOffline = () => {
    this.provider?.disconnect();
    this.net = { ...this.net, connected: false };
    this.refresh();
  };

  private onOnline = () => void this.provider?.connect();

  private waitSynced(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const p = this.provider!;
      if (p.isSynced) return resolve();
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        p.off('synced', done);
        p.off('authenticationFailed', done);
        resolve();
      }
      p.on('synced', done);
      p.on('authenticationFailed', done);
    });
  }

  destroy(): void {
    window.removeEventListener('offline', this.onOffline);
    window.removeEventListener('online', this.onOnline);
    this.provider?.destroy();
    this.undo.destroy();
    void this.persistence?.destroy();
    this.doc.destroy();
  }

  // ───────── 셀 입력 Undo 묶기 ─────────
  beginTyping(): void {
    this.undo.stopCapturing();
    this.typing = true;
  }

  endTyping(): void {
    this.typing = false;
    this.undo.stopCapturing();
  }

  // ───────── 접속자(awareness) ─────────
  private peers: Peer[] = [];
  private peersKey = '';
  private cursors: Cursor[] = [];
  private peerListeners = new Set<() => void>();
  private cursorListeners = new Set<() => void>();

  setPresence<K extends keyof Presence>(key: K, value: Presence[K]): void {
    this.provider?.setAwarenessField(key, value);
  }

  private updatePeers() {
    const aw = this.provider?.awareness;
    if (!aw) return;
    const peers: Peer[] = [];
    const cursors: Cursor[] = [];
    for (const [clientId, s] of aw.getStates()) {
      if (clientId === aw.clientID || !s.user) continue;
      const st = s as Partial<Presence> & { user: PeerUser };
      peers.push({
        clientId,
        user: st.user,
        selection: st.selection ?? null,
        editing: st.editing ?? null,
        drag: st.drag ?? null,
        view: st.view ?? null,
      });
      if (st.cursor) {
        cursors.push({ clientId, ...st.cursor, name: st.user.name, color: st.user.color });
      }
    }
    peers.sort((a, b) => a.clientId - b.clientId);
    // 커서만 움직인 경우 접속자 목록을 쓰는 화면은 다시 그리지 않는다
    const key = JSON.stringify(peers);
    if (key !== this.peersKey) {
      this.peersKey = key;
      this.peers = peers;
      for (const fn of this.peerListeners) fn();
    }
    this.cursors = cursors;
    for (const fn of this.cursorListeners) fn();
  }

  subscribePeers = (fn: () => void) => {
    this.peerListeners.add(fn);
    return () => this.peerListeners.delete(fn);
  };
  getPeers = () => this.peers;
  subscribeCursors = (fn: () => void) => {
    this.cursorListeners.add(fn);
    return () => this.cursorListeners.delete(fn);
  };
  getCursors = () => this.cursors;

  // ───────── 문서 스냅샷(useSyncExternalStore) ─────────
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snap;

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private refresh() {
    this.snap = this.build(false);
    this.emit();
  }

  private netNow(): NetStatus {
    const pending = this.net.connected
      ? (this.provider?.unsyncedChanges ?? 0)
      : this.offlineChanges;
    if (pending === this.net.pending) return this.net;
    this.net = { ...this.net, pending };
    return this.net;
  }

  private build(all: boolean): Snapshot {
    const prev = all ? undefined : (this.snap as Snapshot | undefined);
    // 바뀐 항목만 다시 읽는다. 하나도 안 바뀌었으면 Map도 그대로 둬서 캔버스가 노드·선을 다시 계산하지 않게
    const changed = <M, T>(
      prevMap: Map<string, T> | undefined,
      dirty: Set<string>,
      ymap: Iterable<[string, M]>,
      read: (m: M) => T,
    ): Map<string, T> => {
      if (prevMap && dirty.size === 0) return prevMap;
      const out = new Map<string, T>();
      for (const [id, m] of ymap) {
        const old = prevMap?.get(id);
        out.set(id, old && !dirty.has(id) ? old : read(m));
      }
      dirty.clear();
      return out;
    };
    const entities = changed(prev?.entities, this.dirtyEntities, entitiesOf(this.doc), readEntity);
    const memos = changed(prev?.memos, this.dirtyMemos, memosOf(this.doc), readMemo);
    const connectors = changed(
      prev?.connectors,
      this.dirtyConnectors,
      connectorsOf(this.doc),
      readConnector,
    );
    const dirty = (part: 'relations' | 'domains' | 'meta') => !prev || this.dirtyParts.has(part);
    const relations = dirty('relations')
      ? [...relationsOf(this.doc).values()].map(readRelation)
      : prev!.relations;
    const domains = dirty('domains')
      ? [...domainsOf(this.doc).values()]
          .map(readDomain)
          .sort((a, b) => a.name.localeCompare(b.name))
      : prev!.domains;
    const meta = dirty('meta') ? readMeta(this.doc) : prev!.meta;
    this.dirtyParts.clear();
    const next: Snapshot = {
      entities,
      memos,
      connectors,
      relations,
      domains,
      meta,
      canUndo: this.undo.canUndo(),
      canRedo: this.undo.canRedo(),
      net: this.netNow(),
    };
    // 아무것도 안 바뀐 변경(변경 기록 추가 등)이면 화면을 다시 그리지 않는다
    if (prev && (Object.keys(next) as (keyof Snapshot)[]).every((k) => next[k] === prev[k]))
      return prev;
    return next;
  }
}
