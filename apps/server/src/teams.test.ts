import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
const names = ['kim', 'lee', 'park', 'choi'] as const;
type Who = (typeof names)[number];
const users = {} as Record<Who, { session: string; id: string }>;

beforeAll(async () => {
  h = await createHarness();
  for (const n of names) {
    const { session } = await h.login({
      sub: n,
      email: `${n}@example.com`,
      email_verified: true,
      name: n,
    });
    users[n] = { session: session!, id: '' };
    users[n].id = (await api(n, 'GET', '/api/me')).json().user.id;
  }
});
afterAll(async () => {
  await h?.close();
});

const api = (who: Who | null, method: string, url: string, payload?: object) =>
  h.app.inject({
    method: method as 'GET',
    url,
    headers: { origin: WEB_ORIGIN },
    cookies: who ? { erdhub_session: users[who].session } : {},
    ...(payload ? { payload } : {}),
  });

const inbox = async (who: Who) =>
  (await api(who, 'GET', '/api/notifications')).json() as {
    unread: number;
    notifications: {
      id: string;
      kind: string;
      message: string;
      link: string;
      pendingInvite: boolean;
    }[];
  };

async function makeTeam(name = '백엔드', members: string[] = []) {
  const res = await api('kim', 'POST', '/api/teams', { name, url: 'example.com', members });
  expect(res.statusCode).toBe(201);
  return res.json().team.id as string;
}

describe('팀', () => {
  it('만들면 소유자, 초대받은 사람은 알림을 받고 수락하면 팀원이 된다', async () => {
    const id = await makeTeam('백엔드', ['lee']);
    const team = (await api('kim', 'GET', `/api/teams/${id}`)).json();
    expect(team.team.url).toBe('https://example.com/');
    expect(team.myRole).toBe('OWNER');
    expect(
      team.members.map((m: { publicId: string; accepted: boolean }) => [m.publicId, m.accepted]),
    ).toEqual([
      ['kim', true],
      ['lee', false],
    ]);
    const n = (await inbox('lee')).notifications.find((x) => x.link === `/team/${id}`)!;
    expect(n).toMatchObject({ kind: 'TEAM_INVITE', pendingInvite: true });
    expect((await api('lee', 'GET', '/api/teams')).json().invites).toHaveLength(1);
    // 수락 전에는 팀 ERD를 볼 수 없다
    expect((await api('lee', 'GET', `/api/teams/${id}/diagrams`)).statusCode).toBe(403);
    expect(
      (await api('lee', 'POST', `/api/teams/${id}/respond`, { accept: true })).statusCode,
    ).toBe(204);
    expect((await inbox('lee')).notifications.find((x) => x.id === n.id)!.pendingInvite).toBe(
      false,
    );
    expect(
      (await api('lee', 'GET', '/api/teams')).json().teams.map((t: { id: string }) => t.id),
    ).toContain(id);
    // 관계없는 사람에게는 없는 팀
    expect((await api('park', 'GET', `/api/teams/${id}`)).statusCode).toBe(404);
  });

  it('거절하면 초대한 사람에게 알림, 다시 초대할 수 있다', async () => {
    const id = await makeTeam('거절', ['park']);
    await api('park', 'POST', `/api/teams/${id}/respond`, { accept: false });
    expect((await inbox('kim')).notifications[0]).toMatchObject({ kind: 'TEAM_DECLINED' });
    expect(
      (await api('kim', 'POST', `/api/teams/${id}/members`, { user: 'park' })).statusCode,
    ).toBe(200);
    // 예전 초대 알림은 대기 중이 아니고, 새 초대 알림만 수락할 수 있다
    const invites = (await inbox('park')).notifications.filter(
      (n) => n.kind === 'TEAM_INVITE' && n.link === `/team/${id}`,
    );
    expect(invites.map((n) => n.pendingInvite)).toEqual([true, false]);
    expect(
      (await api('kim', 'POST', `/api/teams/${id}/members`, { user: 'park' })).statusCode,
    ).toBe(409);
    expect(
      (await api('kim', 'POST', `/api/teams/${id}/members`, { user: 'nobody' })).statusCode,
    ).toBe(404);
  });

  it('팀 ERD: 팀원은 정한 역할, 관리자는 관리 권한, 나가면 접근할 수 없다', async () => {
    const id = await makeTeam('ERD팀', ['lee', 'park']);
    await api('lee', 'POST', `/api/teams/${id}/respond`, { accept: true });
    await api('park', 'POST', `/api/teams/${id}/respond`, { accept: true });
    // 팀원이 아니면 팀 ERD를 만들 수 없다
    expect((await api('choi', 'POST', '/api/diagrams', { name: 'x', teamId: id })).statusCode).toBe(
      403,
    );
    const made = await api('kim', 'POST', '/api/diagrams', { name: '팀 ERD', teamId: id });
    expect(made.json().diagram.team).toEqual({ id, name: 'ERD팀' });
    const d = made.json().diagram.id as string;
    expect((await api('lee', 'GET', `/api/diagrams/${d}`)).json().diagram.role).toBe('EDITOR');
    expect(
      (await api('lee', 'GET', '/api/diagrams'))
        .json()
        .diagrams.some((x: { id: string }) => x.id === d),
    ).toBe(true);
    // 팀원 역할을 뷰어로 → 일반 팀원은 뷰어, 관리자는 소유자와 같은 관리 권한
    await api('kim', 'PATCH', `/api/diagrams/${d}`, { teamRole: 'VIEWER' });
    await api('kim', 'PATCH', `/api/teams/${id}/members/${users.park.id}`, { role: 'ADMIN' });
    expect((await api('lee', 'GET', `/api/diagrams/${d}`)).json().diagram.role).toBe('VIEWER');
    expect((await api('park', 'GET', `/api/diagrams/${d}`)).json().diagram.role).toBe('OWNER');
    // 관리자는 공유·일반 액세스를 바꾸고, 일반 팀원은 목록만 본다
    expect(
      (await api('park', 'PUT', `/api/diagrams/${d}/shares`, { publicId: 'choi', role: 'VIEWER' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await api('park', 'PATCH', `/api/diagrams/${d}`, { generalAccess: 'LINK' })).statusCode,
    ).toBe(200);
    const seen = (await api('lee', 'GET', `/api/diagrams/${d}/shares`)).json();
    expect(seen.shares.map((x: { role: string }) => x.role)).toEqual(['VIEWER']);
    expect(
      (await api('lee', 'PUT', `/api/diagrams/${d}/shares`, { publicId: 'choi', role: 'EDITOR' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await api('lee', 'PATCH', `/api/diagrams/${d}`, { generalAccess: 'RESTRICTED' })).statusCode,
    ).toBe(403);
    await api('park', 'PATCH', `/api/diagrams/${d}`, { generalAccess: 'RESTRICTED' });
    // 팀원이 만든 팀 ERD도 팀 소유자가 권한을 바꾼다
    const byMember = (
      await api('lee', 'POST', '/api/diagrams', { name: '팀원 ERD', teamId: id })
    ).json().diagram.id as string;
    expect((await api('kim', 'GET', `/api/diagrams/${byMember}`)).json().diagram.role).toBe(
      'OWNER',
    );
    expect(
      (await api('kim', 'PATCH', `/api/diagrams/${byMember}`, { teamRole: 'COMMENTER' }))
        .statusCode,
    ).toBe(200);
    // 팀 관리자는 팀 ERD를 지울 수 있지만, 일반 팀원은 못 한다
    expect((await api('lee', 'DELETE', `/api/diagrams/${d}`)).statusCode).toBe(403);
    // 관리자가 아닌 팀원은 초대·내보내기를 못 한다
    expect(
      (await api('lee', 'POST', `/api/teams/${id}/members`, { user: 'choi' })).statusCode,
    ).toBe(403);
    expect(
      (await api('lee', 'DELETE', `/api/teams/${id}/members/${users.park.id}`)).statusCode,
    ).toBe(403);
    // 나가면 소유자에게 알림, 더는 볼 수 없다
    expect(
      (await api('lee', 'DELETE', `/api/teams/${id}/members/${users.lee.id}`)).statusCode,
    ).toBe(204);
    expect((await inbox('kim')).notifications[0]).toMatchObject({ kind: 'TEAM_LEFT' });
    expect((await api('lee', 'GET', `/api/diagrams/${d}`)).statusCode).toBe(403);
    // 관리자가 팀원을 내보내면 그 사람에게 알림
    await api('kim', 'PATCH', `/api/teams/${id}/members/${users.park.id}`, { role: 'MEMBER' });
    expect(
      (await api('kim', 'DELETE', `/api/teams/${id}/members/${users.park.id}`)).statusCode,
    ).toBe(204);
    expect((await inbox('park')).notifications[0]).toMatchObject({ kind: 'TEAM_REMOVED' });
    expect((await api('kim', 'DELETE', `/api/diagrams/${d}`)).statusCode).toBe(204);
  });

  it('소유권 이전과 팀 삭제: 팀 ERD는 개인 ERD로 남는다', async () => {
    const id = await makeTeam('이전', ['lee']);
    await api('lee', 'POST', `/api/teams/${id}/respond`, { accept: true });
    const d = (await api('lee', 'POST', '/api/diagrams', { name: '남는 ERD', teamId: id })).json()
      .diagram.id;
    // 소유자는 나갈 수 없다
    expect(
      (await api('kim', 'DELETE', `/api/teams/${id}/members/${users.kim.id}`)).statusCode,
    ).toBe(403);
    expect(
      (await api('kim', 'PATCH', `/api/teams/${id}/members/${users.lee.id}`, { role: 'OWNER' }))
        .statusCode,
    ).toBe(200);
    expect((await api('kim', 'GET', `/api/teams/${id}`)).json().myRole).toBe('ADMIN');
    expect((await api('kim', 'DELETE', `/api/teams/${id}`)).statusCode).toBe(403);
    expect((await api('lee', 'DELETE', `/api/teams/${id}`)).statusCode).toBe(204);
    expect((await inbox('kim')).notifications[0]).toMatchObject({ kind: 'TEAM_DELETED' });
    const after = (await api('lee', 'GET', `/api/diagrams/${d}`)).json().diagram;
    expect(after).toMatchObject({ team: null, role: 'OWNER' });
    expect((await api('kim', 'GET', `/api/diagrams/${d}`)).statusCode).toBe(403);
  });

  it('입력 검사: 이름 필수, http(s) 주소만', async () => {
    expect((await api('kim', 'POST', '/api/teams', { name: ' ' })).statusCode).toBe(400);
    expect(
      (await api('kim', 'POST', '/api/teams', { name: 'a', url: 'javascript:alert(1)' }))
        .statusCode,
    ).toBe(400);
    expect((await api(null, 'GET', '/api/teams')).statusCode).toBe(401);
  });
});

describe('알림', () => {
  it('하나씩·전부 읽음 처리, 안 읽은 개수', async () => {
    await makeTeam('알림1', ['choi']);
    await makeTeam('알림2', ['choi']);
    let box = await inbox('choi');
    expect(box.unread).toBe(2);
    await api('choi', 'POST', `/api/notifications/${box.notifications[0]!.id}/read`);
    expect((await inbox('choi')).unread).toBe(1);
    // 남의 알림은 건드릴 수 없다
    await api('kim', 'POST', `/api/notifications/${box.notifications[1]!.id}/read`);
    expect((await inbox('choi')).unread).toBe(1);
    await api('choi', 'POST', '/api/notifications/read-all');
    box = await inbox('choi');
    expect(box.unread).toBe(0);
  });
});

describe('이메일 초대', () => {
  it('공개 ID 대신 가입한 이메일로도 초대한다(대소문자 무관, 만들 때도)', async () => {
    const id = await makeTeam('이메일', ['LEE@Example.com', '@choi']);
    const members = (await api('kim', 'GET', `/api/teams/${id}`)).json().members;
    expect(members.map((m: { publicId: string }) => m.publicId).sort()).toEqual([
      'choi',
      'kim',
      'lee',
    ]);
    expect(
      (await api('kim', 'POST', `/api/teams/${id}/members`, { user: 'Park@example.com' }))
        .statusCode,
    ).toBe(200);
    const none = await api('kim', 'POST', `/api/teams/${id}/members`, { user: 'x@nowhere.com' });
    expect(none.statusCode).toBe(404);
    expect(none.json().message).toBe('그 이메일로 가입한 사용자가 없습니다.');
    expect(
      (await api('kim', 'POST', '/api/teams', { name: 'x', members: ['no@pe.com'] })).statusCode,
    ).toBe(404);
  });
});
