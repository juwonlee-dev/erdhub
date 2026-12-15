import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { diagramDocs, diagrams } from './db/schema.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
let port: number;
const users: Record<'kim' | 'lee' | 'park', string> = { kim: '', lee: '', park: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  port = (h.app.server.address() as { port: number }).port;
  for (const [key, email] of [
    ['kim', 'kim@example.com'],
    ['lee', 'lee@example.com'],
    ['park', 'park@example.com'],
  ] as const) {
    const { session } = await h.login({ sub: key, email, email_verified: true, name: key });
    users[key] = session!;
  }
});
afterAll(async () => {
  await h?.close();
});

type Who = keyof typeof users | null;
const api = (
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  h.app.inject({
    method,
    url,
    headers: { origin: WEB_ORIGIN },
    cookies: who ? { erdhub_session: users[who] } : {},
    ...(payload ? { payload } : {}),
  });

async function create(who: Who = 'kim', name = '쇼핑몰') {
  const res = await api(who, 'POST', '/api/diagrams', { name });
  expect(res.statusCode).toBe(201);
  return res.json().diagram.id as string;
}

/** 세션 쿠키·Origin 헤더를 붙여 실제 웹소켓으로 문서 방에 접속 */
function connect(id: string, who: Who, origin = WEB_ORIGIN) {
  const headers: Record<string, string> = { origin };
  if (who) headers.cookie = `erdhub_session=${users[who]}`;
  class CookieWebSocket extends WebSocket {
    constructor(url: string, protocols?: string | string[]) {
      super(url, protocols, { headers });
    }
  }
  const doc = new Y.Doc();
  const events = { failed: '', scope: '' };
  const socket = new HocuspocusProviderWebsocket({
    url: `ws://127.0.0.1:${port}/api/collab`,
    WebSocketPolyfill: CookieWebSocket,
    delay: 50,
    minDelay: 50,
  });
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: id,
    document: doc,
    token: 'cookie',
    onAuthenticationFailed: ({ reason }) => (events.failed = reason || 'failed'),
    onAuthenticated: ({ scope }) => (events.scope = scope),
  });
  provider.attach();
  return {
    doc,
    provider,
    events,
    close() {
      provider.destroy();
      socket.destroy();
    },
  };
}

async function until(fn: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('시간 초과');
}

describe('ERD REST', () => {
  it('로그인해야 만들 수 있고, 만들면 내 목록 맨 위에 보인다', async () => {
    expect((await api(null, 'POST', '/api/diagrams', {})).statusCode).toBe(401);
    const a = await create('kim', '첫째');
    const b = await create('kim', '둘째');
    const list = (await api('kim', 'GET', '/api/diagrams')).json().diagrams;
    expect(list[0]).toMatchObject({
      id: b,
      name: '둘째',
      role: 'OWNER',
      owner: { publicId: 'kim' },
    });
    expect(list.map((d: { id: string }) => d.id)).toContain(a);
    expect((await api('lee', 'GET', '/api/diagrams')).json().diagrams).toEqual([]);
  });

  it('이름 없이 만들면 기본 이름, 오프라인에서 만든 id로 다시 보내면 같은 ERD', async () => {
    const id = crypto.randomUUID();
    const first = await api('kim', 'POST', '/api/diagrams', { id });
    expect(first.json().diagram).toMatchObject({ id, name: '새 ERD' });
    const again = await api('kim', 'POST', '/api/diagrams', { id });
    expect(again.statusCode).toBe(200);
    expect((await api('lee', 'POST', '/api/diagrams', { id })).statusCode).toBe(409);
  });

  it('설정 변경: 이름·설명·태그는 검증 후 저장', async () => {
    const id = await create();
    const ok = await api('kim', 'PATCH', `/api/diagrams/${id}`, {
      name: ' 주문 ',
      description: '설명',
      tags: ['쇼핑', '쇼핑', '주문'],
    });
    expect(ok.json().diagram).toMatchObject({
      name: '주문',
      description: '설명',
      tags: ['쇼핑', '주문'],
    });
    const bad = await api('kim', 'PATCH', `/api/diagrams/${id}`, { name: '' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().field).toBe('name');
    expect((await api('kim', 'PATCH', `/api/diagrams/${id}`, { owner: 'x' })).statusCode).toBe(400);
  });

  it('권한: 남의 비공개 ERD는 403, 비로그인은 401, 없는 id는 404', async () => {
    const id = await create();
    expect((await api('lee', 'GET', `/api/diagrams/${id}`)).statusCode).toBe(403);
    expect((await api(null, 'GET', `/api/diagrams/${id}`)).statusCode).toBe(401);
    expect((await api('kim', 'GET', `/api/diagrams/${crypto.randomUUID()}`)).statusCode).toBe(404);
    expect((await api('kim', 'GET', '/api/diagrams/not-a-uuid')).statusCode).toBe(404);
  });

  it('공유: 뷰어는 보기·사본만, 편집자는 설정 수정, 공유·삭제는 소유자만', async () => {
    const id = await create();
    expect(
      (await api('lee', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'park', role: 'EDITOR' }))
        .statusCode,
    ).toBe(403);
    const shared = await api('kim', 'PUT', `/api/diagrams/${id}/shares`, {
      publicId: 'LEE',
      role: 'VIEWER',
    });
    expect(shared.json().share).toMatchObject({ user: { publicId: 'lee' }, role: 'VIEWER' });

    expect((await api('lee', 'GET', `/api/diagrams/${id}`)).json().diagram.role).toBe('VIEWER');
    expect((await api('lee', 'GET', '/api/diagrams')).json().diagrams[0]).toMatchObject({
      id,
      role: 'VIEWER',
    });
    expect((await api('lee', 'PATCH', `/api/diagrams/${id}`, { name: 'x' })).statusCode).toBe(403);
    const copy = await api('lee', 'POST', `/api/diagrams/${id}/copy`);
    expect(copy.json().diagram).toMatchObject({
      name: '쇼핑몰 사본',
      role: 'OWNER',
      owner: { publicId: 'lee' },
    });

    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'EDITOR' });
    expect((await api('lee', 'PATCH', `/api/diagrams/${id}`, { name: '같이' })).statusCode).toBe(
      200,
    );
    expect(
      (await api('lee', 'PATCH', `/api/diagrams/${id}`, { generalAccess: 'LINK' })).statusCode,
    ).toBe(403);
    expect((await api('lee', 'DELETE', `/api/diagrams/${id}`)).statusCode).toBe(403);

    const shares = (await api('kim', 'GET', `/api/diagrams/${id}/shares`)).json().shares;
    expect(shares).toEqual([
      { user: expect.objectContaining({ publicId: 'lee' }), role: 'EDITOR' },
    ]);
    expect(
      (
        await api('kim', 'PUT', `/api/diagrams/${id}/shares`, {
          publicId: 'nobody',
          role: 'VIEWER',
        })
      ).statusCode,
    ).toBe(404);
    const byEmail = await api('kim', 'PUT', `/api/diagrams/${id}/shares`, {
      publicId: 'PARK@Example.com',
      role: 'VIEWER',
    });
    expect(byEmail.json().share.user.publicId).toBe('park');
    expect(byEmail.json().share.user).not.toHaveProperty('email');
    // 초대하면 초대 알림(역할은 적지 않음), 역할을 바꾸거나 빼면 권한 변경 알림
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'park', role: 'VIEWER' });
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'park', role: 'EDITOR' });
    const inbox = async () =>
      (await api('park', 'GET', '/api/notifications'))
        .json()
        .notifications.filter((n: { kind: string }) => n.kind.startsWith('DIAGRAM_'))
        .map((n: { kind: string; message: string }) => [n.kind, n.message]);
    expect(await inbox()).toEqual([
      ['DIAGRAM_ROLE_CHANGED', expect.stringContaining("권한을 '편집 가능'(으)로 바꿨습니다.")],
      ['DIAGRAM_SHARED', expect.stringMatching(/님이 ".+" ERD를 공유했습니다\.$/)],
    ]);
    const noMail = await api('kim', 'PUT', `/api/diagrams/${id}/shares`, {
      publicId: 'no@where.com',
      role: 'VIEWER',
    });
    expect(noMail.statusCode).toBe(404);
    expect(noMail.json().message).toBe('그 이메일로 가입한 사용자가 없습니다.');
    await api('kim', 'DELETE', `/api/diagrams/${id}/shares/${byEmail.json().share.user.id}`);
    expect((await inbox())[0]).toEqual([
      'DIAGRAM_ROLE_CHANGED',
      expect.stringContaining('액세스를 삭제했습니다.'),
    ]);
    expect(
      (await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'kim', role: 'VIEWER' }))
        .statusCode,
    ).toBe(400);

    await api('kim', 'DELETE', `/api/diagrams/${id}/shares/${shares[0].user.id}`);
    expect((await api('lee', 'GET', `/api/diagrams/${id}`)).statusCode).toBe(403);
  });

  it('일반 액세스: 링크가 있는 사람은 지정 역할, 공개는 비로그인도 보기', async () => {
    const id = await create();
    await api('kim', 'PATCH', `/api/diagrams/${id}`, {
      generalAccess: 'LINK',
      generalRole: 'COMMENTER',
    });
    expect((await api('park', 'GET', `/api/diagrams/${id}`)).json().diagram.role).toBe('COMMENTER');
    expect((await api(null, 'GET', `/api/diagrams/${id}`)).json().diagram.role).toBe('COMMENTER');
    // 링크로 본 ERD는 목록에 넣지 않는다
    expect((await api('park', 'GET', '/api/diagrams')).json().diagrams).toEqual([]);
    await api('kim', 'PATCH', `/api/diagrams/${id}`, { generalAccess: 'PUBLIC' });
    expect((await api(null, 'GET', `/api/diagrams/${id}`)).json().diagram.role).toBe('VIEWER');
  });

  it('삭제는 소유자만, 지우면 문서도 함께 사라진다', async () => {
    const id = await create();
    await h.db.insert(diagramDocs).values({ diagramId: id, state: new Uint8Array([0, 0]) });
    expect((await api('kim', 'DELETE', `/api/diagrams/${id}`)).statusCode).toBe(204);
    expect(await h.db.select().from(diagramDocs).where(eq(diagramDocs.diagramId, id))).toEqual([]);
    expect((await api('kim', 'GET', `/api/diagrams/${id}`)).statusCode).toBe(404);
  });
});

describe('실시간 문서 방', () => {
  it('편집 내용이 다른 접속자에게 전달되고 DB에 저장되어 다시 열면 복원된다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'EDITOR' });
    const a = connect(id, 'kim');
    const b = connect(id, 'lee');
    await until(() => a.provider.isSynced && b.provider.isSynced);
    expect(a.events.scope).toBe('read-write');

    const e = new Y.Map();
    e.set('id', 'e1');
    a.doc.getMap('entities').set('e1', e);
    await until(() => b.doc.getMap('entities').has('e1'));
    b.doc.getMap('entities').set('e2', new Y.Map());
    await until(() => a.doc.getMap('entities').has('e2'));

    a.close();
    b.close();
    await until(async () => {
      const [d] = await h.db.select().from(diagrams).where(eq(diagrams.id, id));
      return d!.entityCount === 2;
    });

    const c = connect(id, 'kim');
    await until(() => c.provider.isSynced);
    expect([...c.doc.getMap('entities').keys()].sort()).toEqual(['e1', 'e2']);
    c.close();
  });

  it('댓글·채팅이 바뀌면 열린 방의 접속자에게 다시 불러오라는 신호가 간다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    const b = connect(id, 'lee');
    const got: string[] = [];
    b.provider.on('stateless', ({ payload }: { payload: string }) =>
      got.push((JSON.parse(payload) as { type: string }).type),
    );
    await until(() => b.provider.isSynced);
    await api('kim', 'POST', `/api/diagrams/${id}/comments`, {
      targetType: 'diagram',
      body: '의견',
    });
    await api('kim', 'POST', `/api/diagrams/${id}/chat`, { body: '안녕' });
    await until(() => got.length === 2);
    expect(got).toEqual(['comments', 'chat']);
    b.close();
  });

  it('뷰어 연결은 읽기 전용이라 서버가 쓰기를 거부한다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    const owner = connect(id, 'kim');
    const viewer = connect(id, 'lee');
    await until(() => owner.provider.isSynced && viewer.provider.isSynced);
    expect(viewer.events.scope).toBe('readonly');

    viewer.doc.getMap('entities').set('hack', new Y.Map());
    owner.doc.getMap('entities').set('real', new Y.Map());
    await until(() => viewer.doc.getMap('entities').has('real'));
    await new Promise((r) => setTimeout(r, 200));
    expect(owner.doc.getMap('entities').has('hack')).toBe(false);
    const doc = h.app.collab.hocuspocus.documents.get(id)!;
    expect(doc.getMap('entities').has('hack')).toBe(false);
    owner.close();
    viewer.close();
  });

  it('권한이 없거나 다른 사이트에서 연 연결은 거부', async () => {
    const id = await create();
    const stranger = connect(id, 'park');
    await until(() => stranger.events.failed !== '');
    stranger.close();
    const anon = connect(id, null);
    await until(() => anon.events.failed !== '');
    anon.close();

    const evil = new WebSocket(`ws://127.0.0.1:${port}/api/collab`, {
      headers: { origin: 'https://evil.example', cookie: `erdhub_session=${users.kim}` },
    });
    const status = await new Promise<number>((resolve) => {
      evil.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      evil.on('open', () => resolve(101));
    });
    expect(status).toBe(403);
  });

  it('권한이 바뀌면 열린 연결이 새 권한으로 다시 붙는다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'EDITOR' });
    const c = connect(id, 'lee');
    await until(() => c.events.scope === 'read-write');
    c.events.scope = '';
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    await until(() => c.events.scope === 'readonly');
    c.close();
  });

  it('접속자 이름은 서버가 아는 이름으로 덮어쓴다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'EDITOR' });
    const a = connect(id, 'kim');
    const b = connect(id, 'lee');
    await until(() => a.provider.isSynced && b.provider.isSynced);
    b.provider.setAwarenessField('user', { name: '사칭', color: '#f00' });
    await until(() =>
      [...a.provider.awareness!.getStates().values()].some((s) => s.user?.color === '#f00'),
    );
    const seen = [...a.provider.awareness!.getStates().values()].find(
      (s) => s.user?.color === '#f00',
    )!;
    expect(seen.user).toMatchObject({ name: 'lee', color: '#f00' });
    a.close();
    b.close();
  });
});

describe('스냅샷·체크포인트', () => {
  /** 문서 방에 엔티티를 넣고 저장될 때까지 기다린다 */
  async function edit(id: string, keys: string[]) {
    const a = connect(id, 'kim');
    await until(() => a.provider.isSynced);
    for (const k of keys) a.doc.getMap('entities').set(k, new Y.Map());
    await until(() => !a.provider.hasUnsyncedChanges);
    a.close();
  }

  const stateKeys = (body: Buffer) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(body));
    return [...doc.getMap('entities').keys()].sort();
  };

  it('현재 상태를 읽고, 스냅샷을 만들어 새 ERD로 복원한다(원본은 그대로)', async () => {
    const id = await create();
    await edit(id, ['e1', 'e2']);
    const state = await api('kim', 'GET', `/api/diagrams/${id}/state`);
    expect(state.statusCode).toBe(200);
    expect(stateKeys(state.rawPayload)).toEqual(['e1', 'e2']);

    const made = await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, { name: '1차' });
    expect(made.statusCode).toBe(201);
    const snap = made.json().snapshot;
    expect(snap).toMatchObject({ kind: 'MANUAL', name: '1차', entityCount: 2 });
    expect(snap.creator.name).toBe('kim');

    await edit(id, ['e3']);
    const list = await api('kim', 'GET', `/api/diagrams/${id}/snapshots`);
    expect(list.json().snapshots.map((s: { id: string }) => s.id)).toEqual([snap.id]);
    const saved = await api('kim', 'GET', `/api/diagrams/${id}/snapshots/${snap.id}/state`);
    expect(stateKeys(saved.rawPayload)).toEqual(['e1', 'e2']);

    const restored = await api('kim', 'POST', `/api/diagrams/${id}/snapshots/${snap.id}/restore`);
    expect(restored.statusCode).toBe(201);
    const copy = restored.json().diagram;
    expect(copy.name).toBe('쇼핑몰 - 1차');
    expect(copy.role).toBe('OWNER');
    const copyState = await api('kim', 'GET', `/api/diagrams/${copy.id}/state`);
    expect(stateKeys(copyState.rawPayload)).toEqual(['e1', 'e2']);
    const original = await api('kim', 'GET', `/api/diagrams/${id}/state`);
    expect(stateKeys(original.rawPayload)).toEqual(['e1', 'e2', 'e3']);

    expect(
      (await api('kim', 'DELETE', `/api/diagrams/${id}/snapshots/${snap.id}`)).statusCode,
    ).toBe(204);
    expect((await api('kim', 'GET', `/api/diagrams/${id}/snapshots`)).json().snapshots).toEqual([]);
  });

  it('뷰어는 보기만, 만들기·삭제·복원은 편집자부터. 다른 ERD의 스냅샷은 찾을 수 없다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    const snap = (await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, {})).json().snapshot;
    expect((await api('lee', 'GET', `/api/diagrams/${id}/snapshots`)).statusCode).toBe(200);
    expect((await api('lee', 'GET', `/api/diagrams/${id}/state`)).statusCode).toBe(200);
    expect((await api('lee', 'POST', `/api/diagrams/${id}/snapshots`, {})).statusCode).toBe(403);
    expect(
      (await api('lee', 'POST', `/api/diagrams/${id}/snapshots/${snap.id}/restore`)).statusCode,
    ).toBe(403);
    expect(
      (await api('lee', 'DELETE', `/api/diagrams/${id}/snapshots/${snap.id}`)).statusCode,
    ).toBe(403);
    expect((await api('park', 'GET', `/api/diagrams/${id}/state`)).statusCode).toBe(403);
    const other = await create();
    expect(
      (await api('kim', 'GET', `/api/diagrams/${other}/snapshots/${snap.id}/state`)).statusCode,
    ).toBe(404);
  });

  it('버전 기록: 나갈 때마다 고친 사람과 함께 버전을 남기고, 고치는 중에는 현재 변경으로 보인다', async () => {
    const id = await create();
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'EDITOR' });
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'park', role: 'VIEWER' });
    const versions = async () => (await api('kim', 'GET', `/api/diagrams/${id}/versions`)).json();

    // kim이 고치고 나감 → 버전 1(kim)
    await edit(id, ['a']);
    await until(async () => (await versions()).versions.length === 1);
    // lee가 고치고 나감 → 간격(5분) 안이라도 버전 2(lee)
    const b = connect(id, 'lee');
    await until(() => b.provider.isSynced);
    b.doc.getMap('entities').set('b', new Y.Map());
    await until(() => !b.provider.hasUnsyncedChanges);
    await api('kim', 'GET', `/api/diagrams/${id}/state`); // 저장(flush): 간격 안이라 버전은 그대로
    expect((await versions()).versions).toHaveLength(1);
    expect((await versions()).current.editors.map((u: { name: string }) => u.name)).toEqual([
      'lee',
    ]);
    // 되돌리기 전에 지금 상태를 버전으로
    expect((await api('kim', 'POST', `/api/diagrams/${id}/versions`)).statusCode).toBe(204);
    b.close();
    const v = await versions();
    expect(v.current).toBeNull();
    expect(
      v.versions.map((x: { editors: { name: string }[] }) => x.editors.map((u) => u.name)),
    ).toEqual([['lee'], ['kim']]);
    expect(v.versions[0]).toMatchObject({ kind: 'AUTO', name: '', entityCount: 2 });

    // 이름 붙이기, 이름 붙인 스냅샷도 함께 보인다
    const sid = v.versions[1].id;
    expect(
      (await api('kim', 'PATCH', `/api/diagrams/${id}/snapshots/${sid}`, { name: '초안' }))
        .statusCode,
    ).toBe(204);
    await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, { name: '수동' });
    const all = (await versions()).versions;
    expect(all.map((x: { name: string }) => x.name)).toEqual(['수동', '', '초안']);

    // 뷰어는 버전 기록을 못 본다
    expect((await api('park', 'GET', `/api/diagrams/${id}/versions`)).statusCode).toBe(403);
    expect(
      (await api('park', 'PATCH', `/api/diagrams/${id}/snapshots/${sid}`, { name: 'x' }))
        .statusCode,
    ).toBe(403);
  });
});

describe('미리보기 이미지', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const put = (who: Who, id: string, body: Buffer, type = 'image/png') =>
    h.app.inject({
      method: 'PUT',
      url: `/api/diagrams/${id}/thumbnail`,
      headers: { origin: WEB_ORIGIN, 'content-type': type },
      cookies: who ? { erdhub_session: users[who] } : {},
      payload: body,
    });

  it('편집자가 PNG를 올리면 목록에 시각이 보이고, 볼 수 있는 사람은 이미지를 받는다', async () => {
    const id = await create();
    expect((await api('kim', 'GET', `/api/diagrams/${id}/thumbnail`)).statusCode).toBe(404);
    expect((await put('kim', id, PNG)).statusCode).toBe(204);
    const list = (await api('kim', 'GET', '/api/diagrams')).json().diagrams;
    expect(list.find((d: { id: string }) => d.id === id).thumbnailAt).toEqual(expect.any(String));
    const img = await api('kim', 'GET', `/api/diagrams/${id}/thumbnail`);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.equals(PNG)).toBe(true);
    // 다시 올리면 바뀐다
    const next = Buffer.concat([PNG, Buffer.from([9])]);
    expect((await put('kim', id, next)).statusCode).toBe(204);
    expect((await api('kim', 'GET', `/api/diagrams/${id}/thumbnail`)).rawPayload.equals(next)).toBe(
      true,
    );
  });

  it('PNG가 아니거나 너무 크면 거부, 뷰어는 올릴 수 없다', async () => {
    const id = await create();
    expect((await put('kim', id, Buffer.from('not png'))).statusCode).toBe(400);
    expect((await put('kim', id, Buffer.alloc(400 * 1024, 0x89))).statusCode).toBe(413);
    await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'VIEWER' });
    expect((await put('lee', id, PNG)).statusCode).toBe(403);
    expect((await put('kim', id, PNG)).statusCode).toBe(204);
    expect((await api('lee', 'GET', `/api/diagrams/${id}/thumbnail`)).statusCode).toBe(200);
    expect((await api(null, 'GET', `/api/diagrams/${id}/thumbnail`)).statusCode).toBe(401);
  });
});
