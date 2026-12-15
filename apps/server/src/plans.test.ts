import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_SETTINGS, type PlanSettings } from './billing/plans.js';
import { diagramSnapshots, diagrams, planGrants, planLimitHits, teams } from './db/schema.js';
import { VERSION_KEEP } from './diagrams/collab.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
const names = ['boss', 'kim', 'lee', 'park', 'choi', 'jung'] as const;
type Who = (typeof names)[number];
const users = {} as Record<Who, { session: string; id: string; token: string }>;

const api = (who: Who, method: string, url: string, payload?: object) =>
  h.app.inject({
    method: method as 'GET',
    url,
    headers: { origin: WEB_ORIGIN },
    cookies: { erdhub_session: users[who].session },
    ...(payload ? { payload } : {}),
  });

beforeAll(async () => {
  h = await createHarness({ rateLimit: false });
  for (const n of names) {
    const { session } = await h.login({
      sub: n,
      email: `${n}@example.com`,
      email_verified: true,
      name: n,
    });
    users[n] = { session: session!, id: '', token: '' };
    users[n].id = (await api(n, 'GET', '/api/me')).json().user.id;
  }
});
afterAll(() => h?.close());

const settings = async (patch: Partial<PlanSettings>) => {
  const r = await api('boss', 'PUT', '/api/admin/plans', { ...DEFAULT_PLAN_SETTINGS, ...patch });
  expect(r.statusCode).toBe(200);
};
const grant = async (target: 'user' | 'team', id: string, months: number | null = 12) =>
  expect((await api('boss', 'PUT', '/api/admin/grants', { target, id, months })).statusCode).toBe(
    204,
  );
const create = (who: Who, body: object = {}) => api(who, 'POST', '/api/diagrams', body);
const createId = async (who: Who, body: object = {}) =>
  (await create(who, body)).json().diagram.id as string;
const createTeam = (who: Who, members: string[] = []) =>
  api(who, 'POST', '/api/teams', { name: `${who} 팀`, members });
const share = (who: Who, id: string, publicId: string, role = 'EDITOR') =>
  api(who, 'PUT', `/api/diagrams/${id}/shares`, { publicId, role });
const join = async (who: Who, teamId: string) =>
  expect(
    (await api(who, 'POST', `/api/teams/${teamId}/respond`, { accept: true })).statusCode,
  ).toBe(204);

async function mcp(who: Who, name: string, args: object) {
  users[who].token ||= (
    await api(who, 'POST', '/api/me/ai/tokens', { name: 't', days: 30 })
  ).json().token;
  const r = await h.app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${users[who].token}`,
      accept: 'application/json, text/event-stream',
    },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  return r.json().result as { isError?: boolean; content: { text: string }[] };
}

beforeEach(async () => {
  const { db } = h.app.deps;
  await db.delete(planGrants);
  await db.delete(planLimitHits);
  await db.delete(teams);
  await db.delete(diagrams);
  await settings({ enforce: true });
});

const fill = (who: Who, n: number) =>
  h.app.deps.db
    .insert(diagrams)
    .values(Array.from({ length: n }, () => ({ ownerId: users[who].id, name: 'x' })));

describe('기록만 하는 동안', () => {
  it('한도를 넘어도 막지 않고 횟수만 센다', async () => {
    await settings({ enforce: false });
    await fill('kim', 5);
    expect((await create('kim')).statusCode).toBe(201);
    expect((await create('kim')).statusCode).toBe(201);
    const r = (await api('boss', 'GET', '/api/admin/plans')).json();
    expect(r.enforce).toBe(false);
    expect(r.hits).toEqual([{ plan: 'FREE', limitKey: 'diagrams', hits: 2 }]);
  });
});

describe('ERD 개수', () => {
  it('새로 만들기·사본·버전에서 만들기가 모두 막히고, 있던 ERD는 그대로 쓴다', async () => {
    const id = await createId('kim');
    const snap = (await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, { name: 'v1' })).json()
      .snapshot.id;
    await fill('kim', 4);
    const r = await create('kim');
    expect(r.statusCode).toBe(403);
    expect(r.json()).toEqual({
      error: 'PLAN_LIMIT',
      message: 'Free 요금제에서는 ERD를 5개까지 만들 수 있습니다.',
      upgrade: { plan: 'FREE', limit: 'diagrams', mine: true },
    });
    expect((await api('kim', 'POST', `/api/diagrams/${id}/copy`)).statusCode).toBe(403);
    expect(
      (await api('kim', 'POST', `/api/diagrams/${id}/snapshots/${snap}/restore`)).statusCode,
    ).toBe(403);
    expect((await api('kim', 'GET', `/api/diagrams/${id}`)).statusCode).toBe(200);
    expect((await api('kim', 'PATCH', `/api/diagrams/${id}`, { name: '새 이름' })).statusCode).toBe(
      200,
    );

    await grant('user', users.kim.id);
    expect((await create('kim')).statusCode).toBe(201);
  });

  it('오프라인에서 이미 만든 ERD는 한도를 넘어도 받는다', async () => {
    await fill('kim', 5);
    expect((await create('kim', { offline: true })).statusCode).toBe(201);
  });
});

describe('요금제 안내', () => {
  it('로그인하지 않아도 한도와 가격을 볼 수 있다', async () => {
    const r = (await h.app.inject({ method: 'GET', url: '/api/plans' })).json();
    expect(r).toMatchObject({ open: false, enforce: true, prices: { PRO: 6_900, TEAM: 9_900 } });
    expect(r.limits.FREE.diagrams).toBe(5);
    expect((await h.app.inject({ method: 'GET', url: '/api/me' })).json()).toEqual({
      user: null,
      billing: false,
    });
  });

  it('남의 ERD에서 걸리면 본인이 올려서 풀 수 없다고 알린다', async () => {
    await settings({
      enforce: true,
      limits: {
        ...DEFAULT_PLAN_SETTINGS.limits,
        FREE: { ...DEFAULT_PLAN_SETTINGS.limits.FREE, snapshots: 0 },
      },
    });
    const id = await createId('kim');
    expect((await share('kim', id, 'lee')).statusCode).toBe(200);
    const save = async (who: Who) =>
      (await api(who, 'POST', `/api/diagrams/${id}/snapshots`, { name: 'v' })).json().upgrade;
    expect(await save('kim')).toEqual({ plan: 'FREE', limit: 'snapshots', mine: true });
    expect(await save('lee')).toEqual({ plan: 'FREE', limit: 'snapshots', mine: false });
  });
});

describe('요금제 판단', () => {
  it('Team 팀의 팀원은 개인 ERD도 Team 한도를 쓰고, 나가면 본인 요금제로 돌아간다', async () => {
    const team = (await createTeam('kim', ['lee'])).json().team.id;
    await grant('team', team);
    await fill('lee', 5);
    expect(await h.app.plans.ofUser(users.lee.id)).toBe('FREE'); // 초대만으로는 아니다
    await join('lee', team);
    expect(await h.app.plans.ofUser(users.lee.id)).toBe('TEAM');
    expect((await create('lee')).statusCode).toBe(201);

    await grant('user', users.lee.id);
    await api('lee', 'DELETE', `/api/teams/${team}/members/${users.lee.id}`);
    expect(await h.app.plans.ofUser(users.lee.id)).toBe('PRO'); // Pro는 따로 남아 있다
  });

  it('기간이 끝난 부여는 세지 않고, 거두면 바로 Free다', async () => {
    await grant('user', users.kim.id, 1);
    expect(await h.app.plans.ofUser(users.kim.id)).toBe('PRO');
    await h.app.deps.db
      .update(planGrants)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(planGrants.userId, users.kim.id));
    expect(await h.app.plans.ofUser(users.kim.id)).toBe('FREE');
    await grant('user', users.kim.id, null);
    expect(await h.app.plans.ofUser(users.kim.id)).toBe('PRO');
    const { grant: g } = (await api('boss', 'GET', `/api/admin/users/${users.kim.id}`)).json();
    expect(g).toMatchObject({ expiresAt: null, expired: false });
    expect((await api('boss', 'DELETE', `/api/admin/grants/${g.id}`)).statusCode).toBe(204);
    expect(await h.app.plans.ofUser(users.kim.id)).toBe('FREE');
  });

  it('한 팀만 Team이면 같은 소유자의 다른 팀 인원까지 풀리지는 않는다', async () => {
    const paid = (await createTeam('kim')).json().team.id;
    await grant('team', paid);
    // Team인 팀은 개수에 세지 않으므로 하나 더 만들 수 있다
    const free = (await createTeam('kim', ['lee', 'park'])).json().team.id;
    const invite = (t: string, user: string) =>
      api('kim', 'POST', `/api/teams/${t}/members`, { user });
    expect((await invite(free, 'choi')).json().error).toBe('PLAN_LIMIT');
    for (const u of ['lee', 'park', 'choi', 'jung'])
      expect((await invite(paid, u)).statusCode).toBe(200);
    expect((await createTeam('kim')).json().error).toBe('PLAN_LIMIT');
  });

  it('팀을 만들면서 초대할 때도 인원을 센다(소유자 포함 3명)', async () => {
    expect((await createTeam('kim', ['lee', 'park', 'choi'])).json().error).toBe('PLAN_LIMIT');
    expect((await createTeam('kim', ['lee', 'park'])).statusCode).toBe(201);
  });
});

describe('ERD별 한도는 소유자의 요금제를 따른다', () => {
  it('편집자 초대는 3명까지, 보기·댓글 초대와 있던 편집자는 그대로', async () => {
    const id = await createId('kim');
    for (const u of ['lee', 'park', 'choi'])
      expect((await share('kim', id, u)).statusCode).toBe(200);
    expect((await share('kim', id, 'jung')).json().error).toBe('PLAN_LIMIT');
    expect((await share('kim', id, 'jung', 'COMMENTER')).statusCode).toBe(200);
    expect((await share('kim', id, 'lee')).statusCode).toBe(200);
    await grant('user', users.kim.id);
    expect((await share('kim', id, 'jung')).statusCode).toBe(200);
  });

  it('AI 연결: Free는 읽기만. Pro인 사람의 ERD에 초대된 Free 사용자는 고칠 수 있다', async () => {
    const id = await createId('kim');
    await share('kim', id, 'lee');
    expect((await mcp('lee', 'get_diagram', { diagram: id })).isError).toBeFalsy();
    const memo = { diagram: id, text: '메모' };
    const denied = await mcp('lee', 'create_memo', memo);
    expect(denied.isError).toBe(true);
    expect(denied.content[0]!.text).toContain('읽을 수만');
    expect((await mcp('kim', 'create_diagram', {})).isError).toBe(true);

    await grant('user', users.kim.id);
    expect((await mcp('lee', 'create_memo', memo)).isError).toBeFalsy();
    expect((await mcp('lee', 'create_diagram', {})).isError).toBe(true);
    expect((await mcp('kim', 'create_diagram', {})).isError).toBeFalsy();
  });

  it('파일 내보내기 여부를 ERD 정보에 알려 준다', async () => {
    const id = await createId('kim');
    const can = async (who: Who) =>
      (await api(who, 'GET', `/api/diagrams/${id}`)).json().diagram.exportFiles;
    expect(await can('kim')).toBe(false);
    expect(
      (await api('kim', 'PATCH', `/api/diagrams/${id}`, { name: 'a' })).json().diagram.exportFiles,
    ).toBe(false);
    await settings({ enforce: false });
    expect(await can('kim')).toBe(true);
  });
});

describe('버전 기록', () => {
  const version = async (diagramId: string, daysAgo: number, name = '') =>
    (
      await h.app.deps.db
        .insert(diagramSnapshots)
        .values({
          diagramId,
          kind: 'AUTO',
          name,
          state: new Uint8Array([0, 0]),
          createdAt: new Date(Date.now() - daysAgo * 86_400_000 - 1000),
        })
        .returning()
    )[0]!.id;

  it('기간이 지난 자동 버전은 감추기만 하고, 이름 붙인 것은 계속 보인다', async () => {
    const id = await createId('kim');
    const recent = await version(id, 1);
    const old = await version(id, 30);
    const named = await version(id, 30, '출시');
    const list = async () => {
      const r = (await api('kim', 'GET', `/api/diagrams/${id}/versions`)).json();
      return { days: r.days, ids: r.versions.map((v: { id: string }) => v.id).sort() };
    };
    const snap = (sid: string) => `/api/diagrams/${id}/snapshots/${sid}`;
    expect(await list()).toEqual({ days: 7, ids: [recent, named].sort() });
    expect((await api('kim', 'GET', `${snap(old)}/state`)).statusCode).toBe(403);
    expect((await api('kim', 'GET', `${snap(named)}/state`)).statusCode).toBe(200);
    // 이름을 붙여 푸는 것도 막는다
    expect((await api('kim', 'PATCH', snap(old), { name: 'x' })).statusCode).toBe(403);

    await grant('user', users.kim.id);
    expect(await list()).toEqual({ days: 90, ids: [recent, old, named].sort() });
    expect((await api('kim', 'GET', `${snap(old)}/state`)).statusCode).toBe(200);
  });

  it('이름 붙인 버전 수에는 이름을 붙인 자동 버전도 들어간다', async () => {
    const id = await createId('kim');
    for (const n of ['1', '2'])
      expect(
        (await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, { name: n })).statusCode,
      ).toBe(201);
    const [a, b] = [await version(id, 1), await version(id, 2)];
    const rename = (sid: string, name: string) =>
      api('kim', 'PATCH', `/api/diagrams/${id}/snapshots/${sid}`, { name });
    expect((await rename(a, '3')).statusCode).toBe(204);
    expect((await rename(a, '3-1')).statusCode).toBe(204);
    expect((await rename(b, '4')).json().error).toBe('PLAN_LIMIT');
    expect(
      (await api('kim', 'POST', `/api/diagrams/${id}/snapshots`, { name: '4' })).json().error,
    ).toBe('PLAN_LIMIT');
  });

  it('최근 것보다 오래된 자동 버전은 날마다 마지막 하나씩 남긴다', async () => {
    const { db } = h.app.deps;
    const id = await createId('kim');
    await grant('user', users.kim.id);
    // 최근 KEEP개는 모두 1일 안, 10일 전에 3개, 500일 전에 1개
    await db.execute(sql`
      insert into ${diagramSnapshots} (diagram_id, kind, state, created_at)
      select ${id}, 'AUTO', '\\x0000'::bytea, now() - make_interval(secs => n)
      from generate_series(1, ${VERSION_KEEP}) n`);
    const noon = `date_trunc('day', now()) - interval '10 days' + interval`;
    await db.execute(sql`
      insert into ${diagramSnapshots} (diagram_id, kind, name, state, created_at) values
        (${id}, 'AUTO', '', '\\x0000'::bytea, ${sql.raw(`${noon} '9 hours'`)}),
        (${id}, 'AUTO', '', '\\x0000'::bytea, ${sql.raw(`${noon} '10 hours'`)}),
        (${id}, 'AUTO', '', '\\x0000'::bytea, ${sql.raw(`${noon} '11 hours'`)}),
        (${id}, 'AUTO', '', '\\x0000'::bytea, now() - interval '500 days')`);
    // AI로 고치면 문서가 닫힐 때 새 버전이 남으면서 정리된다
    expect((await mcp('kim', 'create_memo', { diagram: id, text: 'a' })).isError).toBeFalsy();
    expect((await api('kim', 'POST', `/api/diagrams/${id}/versions`)).statusCode).toBe(204);
    const old = await db.execute<{ h: number }>(sql`
      select extract(hour from created_at)::int as h from ${diagramSnapshots}
      where diagram_id = ${id} and created_at < now() - interval '5 days'`);
    expect(old.map((r) => r.h)).toEqual([11]);
  });
});

describe('관리자 부여', () => {
  it('모두에게 Pro를 주되, 이미 유효한 부여는 건드리지 않는다', async () => {
    await grant('user', users.kim.id, null);
    const r = await api('boss', 'POST', '/api/admin/grants/everyone', {
      months: 12,
      note: '초기 이용자',
    });
    expect(r.json()).toEqual({ count: names.length - 1 });
    const { grants } = (await api('boss', 'GET', '/api/admin/plans')).json();
    expect(grants).toHaveLength(names.length);
    const of = (who: Who) => grants.find((g: { userId: string }) => g.userId === users[who].id);
    expect(of('kim').expiresAt).toBeNull();
    const days = (Date.parse(of('lee').expiresAt) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBeGreaterThanOrEqual(365);
    expect(of('lee')).toMatchObject({ plan: 'PRO', note: '초기 이용자', expired: false });
  });

  it('관리자만 쓸 수 있고, 잘못된 값·없는 대상은 거절한다', async () => {
    for (const [method, url] of [
      ['GET', '/api/admin/plans'],
      ['PUT', '/api/admin/plans'],
      ['PUT', '/api/admin/grants'],
      ['POST', '/api/admin/grants/everyone'],
      ['DELETE', `/api/admin/grants/${users.kim.id}`],
    ] as const)
      expect((await api('kim', method, url, method === 'GET' ? undefined : {})).statusCode).toBe(
        404,
      );
    const bad = (body: object) => api('boss', 'PUT', '/api/admin/grants', body);
    expect((await bad({ target: 'user', id: users.kim.id, months: 0 })).statusCode).toBe(400);
    expect(
      (await bad({ target: 'team', id: '00000000-0000-4000-8000-000000000000', months: 1 }))
        .statusCode,
    ).toBe(404);
    expect((await api('boss', 'PUT', '/api/admin/plans', { enforce: true })).statusCode).toBe(400);
  });

  it('바꾼 한도는 바로 적용되고, 서버를 다시 켜도 남는다', async () => {
    const limits = structuredClone(DEFAULT_PLAN_SETTINGS.limits);
    limits.FREE.diagrams = 1;
    await settings({ enforce: true, limits });
    expect((await create('kim')).statusCode).toBe(201);
    expect((await create('kim')).statusCode).toBe(403);
    await h.app.settings.load();
    expect(h.app.settings.plans.limits.FREE.diagrams).toBe(1);
  });
});
