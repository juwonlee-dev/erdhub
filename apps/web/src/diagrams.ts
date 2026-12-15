import { api, ApiError, uuid } from './api';

export type Role = 'VIEWER' | 'COMMENTER' | 'EDITOR' | 'OWNER';
export type GeneralAccess = 'RESTRICTED' | 'LINK' | 'PUBLIC';
export type ShareRole = Exclude<Role, 'OWNER'>;

export interface Diagram {
  id: string;
  name: string;
  description: string;
  tags: string[];
  generalAccess: GeneralAccess;
  generalRole: 'VIEWER' | 'COMMENTER';
  entityCount: number;
  createdAt: string;
  updatedAt: string;
  owner: { id: string; publicId: string; name: string; avatarUrl: string | null };
  role: Role;
  /** 팀 ERD면 팀 */
  team?: { id: string; name: string } | null;
  /** 팀원(관리자 제외)의 역할 */
  teamRole?: ShareRole;
  /** 미리보기 이미지가 바뀐 시각(없으면 null) */
  thumbnailAt?: string | null;
  /** PDF·Excel·SVG로 내보낼 수 있는지(소유자의 요금제). 없으면 제한 없음 */
  exportFiles?: boolean;
  /** 오프라인에서 만들어 아직 서버에 없는 ERD */
  pending?: boolean;
}

export interface Share {
  user: { id: string; publicId: string; name: string; avatarUrl: string | null };
  role: ShareRole;
}

const ROLE_ORDER: Role[] = ['VIEWER', 'COMMENTER', 'EDITOR', 'OWNER'];
export const canEdit = (r: Role) => ROLE_ORDER.indexOf(r) >= ROLE_ORDER.indexOf('EDITOR');

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: '소유자',
  EDITOR: '편집자',
  COMMENTER: '댓글 작성자',
  VIEWER: '뷰어',
};

/** 네트워크가 없거나 서버가 응답하지 않는 경우(오프라인으로 취급) */
export const isOffline = (e: unknown) =>
  e instanceof ApiError && (e.status === 0 || e.status >= 500);

// ───────── 이 브라우저에 남겨 두는 정보(오프라인에서 목록·ERD를 열기 위해) ─────────
const LS = {
  list: 'erdhub-diagrams',
  one: (id: string) => `erdhub-diagram-${id}`,
  pending: 'erdhub-pending-diagrams',
};

const read = <T>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

export const pendingDiagrams = () => read<Diagram[]>(LS.pending, []);

export const cachedDiagram = (id: string) =>
  pendingDiagrams().find((d) => d.id === id) ?? read<Diagram | null>(LS.one(id), null);

export function rememberDiagram(d: Diagram) {
  write(LS.one(d.id), d);
}

/** 목록: 실패하면(오프라인) 마지막으로 받은 목록 */
export async function listDiagrams(): Promise<{ diagrams: Diagram[]; offline: boolean }> {
  try {
    const { diagrams } = await api<{ diagrams: Diagram[] }>('/api/diagrams');
    write(LS.list, diagrams);
    // 서버에는 만들어졌는데 응답을 못 받은 ERD는 서버 것만 보인다
    const pending = pendingDiagrams().filter((p) => !diagrams.some((d) => d.id === p.id));
    return { diagrams: [...pending, ...diagrams], offline: false };
  } catch (e) {
    if (!isOffline(e)) throw e;
    return { diagrams: [...pendingDiagrams(), ...read<Diagram[]>(LS.list, [])], offline: true };
  }
}

export async function getDiagram(id: string): Promise<{ diagram: Diagram; offline: boolean }> {
  const pending = pendingDiagrams().find((d) => d.id === id);
  if (pending) return { diagram: pending, offline: true };
  try {
    const { diagram } = await api<{ diagram: Diagram }>(`/api/diagrams/${id}`);
    rememberDiagram(diagram);
    return { diagram, offline: false };
  } catch (e) {
    const cached = isOffline(e) ? cachedDiagram(id) : null;
    if (cached) return { diagram: cached, offline: true };
    throw e;
  }
}

/** 새 ERD. 오프라인이면 이 브라우저에서 먼저 만들고, 연결되면 서버에 만든다(§2.6) */
export async function createDiagram(owner: Diagram['owner'], name?: string): Promise<Diagram> {
  // 응답만 유실됐을 때 나중에 다시 보내도 같은 ERD가 되도록 id를 먼저 정한다
  const id = uuid();
  try {
    const { diagram } = await api<{ diagram: Diagram }>('/api/diagrams', {
      method: 'POST',
      json: name ? { id, name } : { id },
    });
    rememberDiagram(diagram);
    return diagram;
  } catch (e) {
    if (!isOffline(e)) throw e;
    const now = new Date().toISOString();
    const d: Diagram = {
      id,
      name: name ?? '새 ERD',
      description: '',
      tags: [],
      generalAccess: 'RESTRICTED',
      generalRole: 'VIEWER',
      entityCount: 0,
      createdAt: now,
      updatedAt: now,
      owner,
      role: 'OWNER',
      pending: true,
    };
    write(LS.pending, [d, ...pendingDiagrams()]);
    return d;
  }
}

export const DIAGRAM_CREATED = 'erdhub:diagram-created';

/** 오프라인에서 만든 ERD를 서버에 만든다. 만들어지면 DIAGRAM_CREATED 이벤트 */
let flushing: Promise<void> | null = null;
export function flushPendingDiagrams(): Promise<void> {
  flushing ??= (async () => {
    for (const d of pendingDiagrams()) {
      try {
        const { diagram } = await api<{ diagram: Diagram }>('/api/diagrams', {
          method: 'POST',
          json: { id: d.id, name: d.name, offline: true },
        });
        write(
          LS.pending,
          pendingDiagrams().filter((p) => p.id !== d.id),
        );
        rememberDiagram(diagram);
        window.dispatchEvent(new CustomEvent(DIAGRAM_CREATED, { detail: diagram.id }));
      } catch (e) {
        if (isOffline(e)) break;
        // 서버가 거절한 경우(로그아웃 등)는 다음에 다시 시도
        break;
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export const patchDiagram = (
  id: string,
  patch: Partial<
    Pick<
      Diagram,
      'name' | 'description' | 'tags' | 'generalAccess' | 'generalRole' | 'teamRole'
    > & {
      teamId: string | null;
    }
  >,
) =>
  api<{ diagram: Diagram }>(`/api/diagrams/${id}`, { method: 'PATCH', json: patch }).then((r) => {
    rememberDiagram(r.diagram);
    return r.diagram;
  });

export const copyDiagram = (id: string) =>
  api<{ diagram: Diagram }>(`/api/diagrams/${id}/copy`, { method: 'POST' }).then((r) => r.diagram);

export async function deleteDiagram(id: string): Promise<void> {
  await api(`/api/diagrams/${id}`, { method: 'DELETE' });
  localStorage.removeItem(LS.one(id));
  indexedDB.deleteDatabase(`erdhub-doc-${id}`);
}

export const listShares = (id: string) =>
  api<{ shares: Share[] }>(`/api/diagrams/${id}/shares`).then((r) => r.shares);
export const putShare = (id: string, publicId: string, role: ShareRole) =>
  api<{ share: Share }>(`/api/diagrams/${id}/shares`, { method: 'PUT', json: { publicId, role } });
export const removeShare = (id: string, userId: string) =>
  api(`/api/diagrams/${id}/shares/${userId}`, { method: 'DELETE' });

/** 로그아웃: 이 브라우저에 남은 ERD 문서·목록을 지운다(공용 PC 대비, §2.6) */
export async function clearLocalData(): Promise<void> {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('erdhub-diagram') || key === LS.pending || key === 'erdhub-me') {
      localStorage.removeItem(key);
    }
  }
  const dbs = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    dbs
      .filter((d) => d.name?.startsWith('erdhub-doc-'))
      .map(
        (d) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(d.name!);
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
          }),
      ),
  );
}

// ───────── 문서 상태·스냅샷(M6) ─────────
export interface Snapshot {
  id: string;
  kind: 'MANUAL' | 'AUTO';
  name: string;
  entityCount: number;
  createdAt: string;
  creator: { name: string; avatarUrl: string | null } | null;
}

/** 서버에 저장된 문서 상태(Yjs 업데이트) */
async function binary(path: string): Promise<Uint8Array> {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, 'ERROR', '불러오지 못했습니다.');
  return new Uint8Array(await res.arrayBuffer());
}

export const diagramState = (id: string) => binary(`/api/diagrams/${id}/state`);

export const thumbnailUrl = (d: Pick<Diagram, 'id' | 'thumbnailAt'>) =>
  d.thumbnailAt ? `/api/diagrams/${d.id}/thumbnail?v=${encodeURIComponent(d.thumbnailAt)}` : null;

export const putThumbnail = (id: string, png: Blob) =>
  api<void>(`/api/diagrams/${id}/thumbnail`, {
    method: 'PUT',
    body: png,
    headers: { 'content-type': 'image/png' },
  });

export const listSnapshots = (id: string, kind: Snapshot['kind'] = 'MANUAL') =>
  api<{ snapshots: Snapshot[] }>(`/api/diagrams/${id}/snapshots?kind=${kind}`).then(
    (r) => r.snapshots,
  );

export const createSnapshot = (id: string, name: string) =>
  api<{ snapshot: Snapshot }>(`/api/diagrams/${id}/snapshots`, {
    method: 'POST',
    json: name ? { name } : {},
  }).then((r) => r.snapshot);

export const deleteSnapshot = (id: string, sid: string) =>
  api<void>(`/api/diagrams/${id}/snapshots/${sid}`, { method: 'DELETE' });

export const restoreSnapshot = (id: string, sid: string) =>
  api<{ diagram: Diagram }>(`/api/diagrams/${id}/snapshots/${sid}/restore`, {
    method: 'POST',
  }).then((r) => {
    rememberDiagram(r.diagram);
    return r.diagram;
  });

export const renameSnapshot = (id: string, sid: string, name: string) =>
  api<void>(`/api/diagrams/${id}/snapshots/${sid}`, { method: 'PATCH', json: { name } });

// ───────── 버전 기록 ─────────
export interface Person {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface Version extends Snapshot {
  /** 직전 버전 이후 고친 사람들(수동 스냅샷은 비어 있음) */
  editors: Person[];
}

/** current: 마지막 버전 이후 아직 버전으로 남지 않은 변경(없으면 null) */
export const listVersions = (id: string) =>
  api<{
    versions: Version[];
    current: { editors: Person[] } | null;
    /** 요금제로 볼 수 있는 기간(일). 제한이 없으면 null */
    days: number | null;
  }>(`/api/diagrams/${id}/versions`);

/** 지금 상태를 버전으로 남긴다(되돌리기 전에) */
export const saveVersion = (id: string) =>
  api<void>(`/api/diagrams/${id}/versions`, { method: 'POST' });

export const snapshotState = (id: string, sid: string) =>
  binary(`/api/diagrams/${id}/snapshots/${sid}/state`);
