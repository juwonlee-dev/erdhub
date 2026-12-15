import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diagrams } from './db/schema.js';
import { MAX_DIAGRAMS_PER_USER } from './billing/plans.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
const names = ['boss', 'kim', 'lee', 'park'] as const;
type Who = (typeof names)[number];
const users = {} as Record<Who, { session: string; id: string }>;

const api = (who: Who | null, method: string, url: string, payload?: object, session?: string) =>
  h.app.inject({
    method: method as 'GET',
    url,
    headers: { origin: WEB_ORIGIN, 'user-agent': `UA-${who}` },
    cookies: who ? { erdhub_session: session ?? users[who].session } : {},
    ...(payload ? { payload } : {}),
  });

async function login(n: Who) {
  const { session } = await h.login({
    sub: n,
    email: `${n}@example.com`,
    email_verified: true,
    name: n,
  });
  return session!;
}

beforeAll(async () => {
  h = await createHarness();
  for (const n of names) {
    users[n] = { session: await login(n), id: '' };
    users[n].id = (await api(n, 'GET', '/api/me')).json().user.id;
  }
});
afterAll(async () => {
  await h?.close();
});

async function create(who: Who, name: string, patch: object = {}) {
  const id = (await api(who, 'POST', '/api/diagrams', { name })).json().diagram.id as string;
  if (Object.keys(patch).length)
    expect((await api(who, 'PATCH', `/api/diagrams/${id}`, patch)).statusCode).toBe(200);
  return id;
}

type Lib = { items: { id: string; name: string; viewCount: number }[]; total: number };
const library = async (query = '') =>
  (await api(null, 'GET', `/api/library${query}`)).json() as Lib;

describe('라이브러리', () => {
  it('공개 ERD만 보이고, 검색·태그·인기순, 남이 열면 조회수가 1시간에 한 번 오른다', async () => {
    const pub = await create('kim', '쇼핑몰 주문', {
      generalAccess: 'PUBLIC',
      tags: ['커머스', '주문'],
      description: '결제 흐름',
    });
    const pub2 = await create('lee', '게시판', { generalAccess: 'PUBLIC', tags: ['커뮤니티'] });
    await create('kim', '비공개', {});
    await create('kim', '링크만', { generalAccess: 'LINK' });

    const all = await library();
    expect(all.items.map((d) => d.name).sort()).toEqual(['게시판', '쇼핑몰 주문']);
    expect((await library('?q=결제')).items.map((d) => d.id)).toEqual([pub]);
    expect((await library('?q=커뮤')).items.map((d) => d.id)).toEqual([pub2]);
    expect((await library(`?tag=${encodeURIComponent('커머스')}`)).items.map((d) => d.id)).toEqual([
      pub,
    ]);
    expect((await library('?q=100%25')).items).toEqual([]);

    // 조회수: 소유자는 안 세고, 같은 사람은 1시간에 한 번
    await api('kim', 'GET', `/api/diagrams/${pub2}`);
    await api('kim', 'GET', `/api/diagrams/${pub2}`);
    await api('lee', 'GET', `/api/diagrams/${pub2}`);
    await api('park', 'GET', `/api/diagrams/${pub2}`);
    const popular = await library('?sort=popular');
    expect(popular.items[0]).toMatchObject({ id: pub2, viewCount: 2 });

    const tags = (await api(null, 'GET', '/api/library/tags')).json().tags;
    expect(tags.map((t: { tag: string }) => t.tag).sort()).toEqual(['주문', '커머스', '커뮤니티']);

    const mine = (await api(null, 'GET', '/api/users/kim/diagrams')).json() as Lib;
    expect(mine.items.map((d) => d.id)).toEqual([pub]);
  });

  it('헤더 검색은 내가 볼 수 있는 ERD에서 이름·태그로 찾는다', async () => {
    const id = await create('park', '재고 관리', { tags: ['물류'] });
    const found = (await api('park', 'GET', '/api/diagrams?q=물류')).json().diagrams;
    expect(found.map((d: { id: string }) => d.id)).toEqual([id]);
    expect((await api('kim', 'GET', '/api/diagrams?q=물류')).json().diagrams).toEqual([]);
  });
});

describe('신고', () => {
  it('볼 수 있는 남의 ERD만, 처리 전 중복은 409', async () => {
    const pub = await create('kim', '신고 대상', { generalAccess: 'PUBLIC' });
    const secret = await create('kim', '비밀', {});
    const report = (who: Who | null, id: string, body: object = { reason: 'SPAM' }) =>
      api(who, 'POST', `/api/diagrams/${id}/reports`, body);
    expect((await report(null, pub)).statusCode).toBe(401);
    expect((await report('kim', pub)).statusCode).toBe(400);
    expect((await report('lee', secret)).statusCode).toBe(404);
    expect((await report('lee', pub, { reason: 'NOPE' })).statusCode).toBe(400);
    expect((await report('lee', pub, { reason: 'ABUSE', detail: '욕설' })).statusCode).toBe(201);
    expect((await report('lee', pub)).statusCode).toBe(409);
  });
});

describe('관리자', () => {
  it('관리자가 아니면 404, 통계와 사용자 목록·검색', async () => {
    expect((await api('kim', 'GET', '/api/admin/stats')).statusCode).toBe(404);
    expect((await api(null, 'GET', '/api/admin/users')).statusCode).toBe(404);
    const stats = (await api('boss', 'GET', '/api/admin/stats')).json();
    expect(stats.totals).toMatchObject({ users: 4, suspended: 0, openReports: 1, activeUsers: 4 });
    expect(stats.daily).toHaveLength(31);
    expect(stats.daily.at(-1).users).toBe(4);

    const list = (await api('boss', 'GET', '/api/admin/users?q=lee')).json();
    expect(list.users.map((u: { publicId: string }) => u.publicId)).toEqual(['lee']);
    expect(list.users[0]).toMatchObject({ sessionCount: 1, diagramCount: 1, isAdmin: false });
    const admins = (await api('boss', 'GET', '/api/admin/users?filter=admin')).json();
    expect(admins.users.map((u: { publicId: string }) => u.publicId)).toEqual(['boss']);
  });

  it('기기 목록에서 기기 하나·전체 로그아웃', async () => {
    const second = await login('park');
    const detail = (await api('boss', 'GET', `/api/admin/users/${users.park.id}`)).json();
    expect(detail.devices).toHaveLength(2);
    expect(detail.devices[0]).toMatchObject({ current: false });
    expect(detail.diagrams.map((d: { name: string }) => d.name)).toEqual(['재고 관리']);

    // 두 번째 기기만 로그아웃
    const me = await api('park', 'GET', '/api/me', undefined, second);
    expect(me.json().user.publicId).toBe('park');
    const sid = detail.devices.find((d: { lastSeenAt: string; createdAt: string }) =>
      detail.devices.every((o: { createdAt: string }) => o.createdAt <= d.createdAt),
    ).id;
    expect(
      (await api('boss', 'DELETE', `/api/admin/users/${users.park.id}/sessions/${sid}`)).statusCode,
    ).toBe(204);
    expect((await api('park', 'GET', '/api/me', undefined, second)).json().user).toBeNull();
    expect((await api('park', 'GET', '/api/me')).json().user.publicId).toBe('park');

    // 전체 로그아웃
    expect(
      (await api('boss', 'DELETE', `/api/admin/users/${users.park.id}/sessions`)).statusCode,
    ).toBe(204);
    expect((await api('park', 'GET', '/api/me')).json().user).toBeNull();
    users.park.session = await login('park');
  });

  it('정지하면 로그인·API가 막히고 공개 ERD가 라이브러리에서 빠진다. 해제하면 다시 로그인', async () => {
    expect(
      (await api('boss', 'POST', `/api/admin/users/${users.boss.id}/suspend`, {})).statusCode,
    ).toBe(400);
    expect(
      (await api('boss', 'POST', `/api/admin/users/${users.kim.id}/suspend`, { reason: '스팸' }))
        .statusCode,
    ).toBe(204);
    expect((await api('kim', 'GET', '/api/me')).json().user).toBeNull();
    const again = await h.login({ sub: 'kim', email: 'kim@example.com', email_verified: true });
    expect(again.location).toBe('/login?error=suspended');
    expect((await library()).items.map((d) => d.name)).toEqual(['게시판']);
    const suspended = (await api('boss', 'GET', '/api/admin/users?filter=suspended')).json();
    expect(suspended.users.map((u: { publicId: string }) => u.publicId)).toEqual(['kim']);

    expect(
      (await api('boss', 'DELETE', `/api/admin/users/${users.kim.id}/suspend`)).statusCode,
    ).toBe(204);
    users.kim.session = await login('kim');
    expect((await api('kim', 'GET', '/api/me')).json().user.publicId).toBe('kim');
  });

  it('신고 처리: 공개 중지·삭제·상태 변경, 관리 기록이 남는다', async () => {
    const open = (await api('boss', 'GET', '/api/admin/reports')).json().reports;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ reason: 'ABUSE', detail: '욕설', reporter: 'lee' });
    const did = open[0].diagram.id;
    expect(
      (await api('boss', 'PATCH', `/api/admin/diagrams/${did}`, { generalAccess: 'RESTRICTED' }))
        .statusCode,
    ).toBe(204);
    expect((await library()).items.map((d) => d.id)).not.toContain(did);
    expect(
      (await api('boss', 'PATCH', `/api/admin/reports/${open[0].id}`, { status: 'RESOLVED' }))
        .statusCode,
    ).toBe(204);
    expect((await api('boss', 'GET', '/api/admin/reports')).json().reports).toEqual([]);
    expect(
      (await api('boss', 'GET', '/api/admin/reports?status=RESOLVED')).json().reports,
    ).toHaveLength(1);
    expect((await api('boss', 'DELETE', `/api/admin/diagrams/${did}`)).statusCode).toBe(204);
    expect((await api('kim', 'GET', `/api/diagrams/${did}`)).statusCode).toBe(404);

    const audit = (await api('boss', 'GET', '/api/admin/stats')).json().audit;
    expect(audit.map((a: { action: string }) => a.action)).toEqual([
      'diagram.delete',
      'report.resolved',
      'diagram.unpublish',
      'user.unsuspend',
      'user.suspend',
      'session.revokeAll',
      'session.revoke',
    ]);
    expect(audit[0].actor).toBe('boss');
  });

  it('점검 모드: 관리자 외에는 503, 로그인·내 정보·설정은 열려 있다', async () => {
    expect(
      (await api('boss', 'PUT', '/api/admin/maintenance', { on: true, message: '업데이트 중' }))
        .statusCode,
    ).toBe(200);
    const blocked = await api('kim', 'GET', '/api/diagrams');
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json()).toMatchObject({ error: 'MAINTENANCE', message: '업데이트 중' });
    expect((await api(null, 'GET', '/api/library')).statusCode).toBe(503);
    expect((await api('kim', 'GET', '/api/me')).statusCode).toBe(200);
    expect((await api(null, 'GET', '/api/settings')).json().maintenance).toEqual({
      on: true,
      message: '업데이트 중',
    });
    expect((await api('boss', 'GET', '/api/diagrams')).statusCode).toBe(200);
    await api('boss', 'PUT', '/api/admin/maintenance', { on: false });
    expect((await api('kim', 'GET', '/api/diagrams')).statusCode).toBe(200);
  });
});

describe('보호', () => {
  it('API 응답에 보안 헤더', async () => {
    const res = await api(null, 'GET', '/api/health');
    expect(res.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
    });
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('신고는 1시간에 10번까지', async () => {
    const targets = await Promise.all(
      Array.from({ length: 11 }, (_, i) => create('lee', `신고${i}`, { generalAccess: 'PUBLIC' })),
    );
    const codes = [];
    for (const id of targets)
      codes.push(
        (await api('park', 'POST', `/api/diagrams/${id}/reports`, { reason: 'SPAM' })).statusCode,
      );
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('ERD 수 한도를 넘으면 403', async () => {
    await h.db.insert(diagrams).values(
      Array.from({ length: MAX_DIAGRAMS_PER_USER }, (_, i) => ({
        ownerId: users.boss.id,
        name: `채우기${i}`,
      })),
    );
    const res = await api('boss', 'POST', '/api/diagrams', { name: '하나 더' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('QUOTA');
  });
});

describe('전체 요청 한도', () => {
  it('1분 한도를 넘으면 429와 안내 문구(로그인한 사용자 단위)', async () => {
    const small = await createHarness({ rateLimit: 5 });
    try {
      const codes = [];
      for (let i = 0; i < 6; i++)
        codes.push((await small.app.inject({ method: 'GET', url: '/api/library' })).statusCode);
      expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
      const res = await small.app.inject({ method: 'GET', url: '/api/library' });
      expect(res.json().message).toMatch(/요청이 너무 많습니다/);
    } finally {
      await small.close();
    }
  });
});
