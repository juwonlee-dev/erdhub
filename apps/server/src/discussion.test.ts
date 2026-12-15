import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

let h: Harness;
const names = ['kim', 'lee', 'park', 'choi'] as const;
type Who = (typeof names)[number];
const sessions = {} as Record<Who, string>;

beforeAll(async () => {
  h = await createHarness();
  for (const n of names) {
    const { session } = await h.login({
      sub: n,
      email: `${n}@example.com`,
      email_verified: true,
      name: n,
    });
    sessions[n] = session!;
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
    cookies: who ? { erdhub_session: sessions[who] } : {},
    ...(payload ? { payload } : {}),
  });

/** kim 소유, lee 댓글 작성자, park 뷰어 */
async function setup() {
  const id = (await api('kim', 'POST', '/api/diagrams', { name: '주문' })).json().diagram
    .id as string;
  await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'lee', role: 'COMMENTER' });
  await api('kim', 'PUT', `/api/diagrams/${id}/shares`, { publicId: 'park', role: 'VIEWER' });
  return id;
}
const threads = async (who: Who, id: string) =>
  (await api(who, 'GET', `/api/diagrams/${id}/comments`)).json().threads as {
    id: string;
    targetType: string;
    targetId: string;
    resolved: boolean;
    comments: { id: string; body: string; author: { publicId: string }; editedAt: string | null }[];
  }[];
const inbox = async (who: Who) =>
  (await api(who, 'GET', '/api/notifications')).json().notifications as {
    kind: string;
    link: string;
  }[];

describe('댓글', () => {
  it('댓글 작성자 이상이 달고, 뷰어는 보기만. 멘션·답글 알림은 대상으로 가는 링크', async () => {
    const id = await setup();
    const people = (await api('park', 'GET', `/api/diagrams/${id}/people`)).json().people;
    expect(people.map((p: { publicId: string }) => p.publicId).sort()).toEqual([
      'kim',
      'lee',
      'park',
    ]);
    expect(
      (
        await api('park', 'POST', `/api/diagrams/${id}/comments`, {
          targetType: 'entity',
          targetId: 'e1',
          body: 'x',
        })
      ).statusCode,
    ).toBe(403);
    const made = await api('lee', 'POST', `/api/diagrams/${id}/comments`, {
      targetType: 'entity',
      targetId: 'e1',
      body: '@kim 이 컬럼 이름 확인 부탁드려요. @choi',
    });
    expect(made.statusCode).toBe(201);
    const tid = made.json().thread.id as string;
    // 멘션: 접근할 수 있는 kim만(choi는 접근 불가라 알림 없음)
    expect((await inbox('kim'))[0]).toMatchObject({
      kind: 'MENTION',
      link: `/d/${id}?thread=${tid}`,
    });
    expect(await inbox('choi')).toEqual([]);
    // 답글 → 스레드 참여자(lee)에게 REPLY
    await api('kim', 'POST', `/api/diagrams/${id}/comments/${tid}/replies`, {
      body: '확인했습니다',
    });
    expect((await inbox('lee'))[0]).toMatchObject({ kind: 'REPLY' });
    const list = await threads('park', id);
    expect(list).toHaveLength(1);
    expect(list[0]!.comments.map((c) => c.author.publicId)).toEqual(['lee', 'kim']);
    // 뷰어는 보기만, 비로그인은 비공개 ERD의 댓글을 못 본다
    expect((await api(null, 'GET', `/api/diagrams/${id}/comments`)).statusCode).toBe(401);
    expect((await api('choi', 'GET', `/api/diagrams/${id}/comments`)).statusCode).toBe(403);
  });

  it('내 댓글만 고치고 지우며, 마지막 댓글을 지우면 스레드도 사라진다', async () => {
    const id = await setup();
    const tid = (
      await api('lee', 'POST', `/api/diagrams/${id}/comments`, {
        targetType: 'diagram',
        body: '전체 의견',
      })
    ).json().thread.id;
    const cid = (await threads('lee', id))[0]!.comments[0]!.id;
    const url = `/api/diagrams/${id}/comments/${tid}/replies/${cid}`;
    expect((await api('kim', 'PATCH', url, { body: '남의 것' })).statusCode).toBe(403);
    expect((await api('lee', 'PATCH', url, { body: '고침' })).statusCode).toBe(204);
    expect((await threads('lee', id))[0]!.comments[0]).toMatchObject({
      body: '고침',
      editedAt: expect.any(String),
    });
    expect((await api('kim', 'DELETE', url)).statusCode).toBe(403);
    expect((await api('lee', 'DELETE', url)).statusCode).toBe(204);
    expect(await threads('lee', id)).toEqual([]);
  });

  it('해결: 연 사람이나 편집자 이상. 답글이 달리면 다시 열린다', async () => {
    const id = await setup();
    const tid = (
      await api('kim', 'POST', `/api/diagrams/${id}/comments`, {
        targetType: 'relation',
        targetId: 'r1',
        body: '관계 확인',
      })
    ).json().thread.id;
    const resolve = (who: Who, resolved: boolean) =>
      api(who, 'POST', `/api/diagrams/${id}/comments/${tid}/resolve`, { resolved });
    expect((await resolve('lee', true)).statusCode).toBe(403);
    expect((await resolve('kim', true)).statusCode).toBe(204);
    expect((await threads('kim', id))[0]!.resolved).toBe(true);
    await api('lee', 'POST', `/api/diagrams/${id}/comments/${tid}/replies`, { body: '아직요' });
    expect((await threads('kim', id))[0]!.resolved).toBe(false);
    // 다른 ERD의 스레드 id로는 찾을 수 없다
    const other = await setup();
    expect(
      (
        await api('kim', 'POST', `/api/diagrams/${other}/comments/${tid}/resolve`, {
          resolved: true,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('채팅', () => {
  it('댓글 작성자 이상이 보내고, 뷰어는 읽기만. 내 메시지만 지운다. 30개씩 이전 메시지', async () => {
    const id = await setup();
    expect(
      (await api('park', 'POST', `/api/diagrams/${id}/chat`, { body: '안녕' })).statusCode,
    ).toBe(403);
    for (let i = 0; i < 32; i++) {
      await api(i % 2 ? 'kim' : 'lee', 'POST', `/api/diagrams/${id}/chat`, { body: `메시지 ${i}` });
    }
    const first = (await api('park', 'GET', `/api/diagrams/${id}/chat`)).json();
    expect(first.messages).toHaveLength(30);
    expect(first.hasMore).toBe(true);
    expect(first.messages.at(-1).body).toBe('메시지 31');
    const older = (
      await api(
        'park',
        'GET',
        `/api/diagrams/${id}/chat?before=${encodeURIComponent(first.messages[0].createdAt)}`,
      )
    ).json();
    expect(older.messages.map((m: { body: string }) => m.body)).toEqual(['메시지 0', '메시지 1']);
    const mine = first.messages.at(-1);
    expect((await api('lee', 'DELETE', `/api/diagrams/${id}/chat/${mine.id}`)).statusCode).toBe(
      403,
    );
    expect((await api('kim', 'DELETE', `/api/diagrams/${id}/chat/${mine.id}`)).statusCode).toBe(
      204,
    );
  });

  it('읽지 않은 수는 사람마다 따로: 셋이 대화하면 각자 남이 보낸 것 중 안 읽은 것만', async () => {
    const id = await setup();
    const unread = async (who: 'kim' | 'lee' | 'park') =>
      (await api(who, 'GET', `/api/diagrams/${id}/chat/unread`)).json().unread as number;
    const read = (who: 'kim' | 'lee' | 'park') => api(who, 'POST', `/api/diagrams/${id}/chat/read`);
    const say = (who: 'kim' | 'lee' | 'park', body: string) =>
      api(who, 'POST', `/api/diagrams/${id}/chat`, { body });
    // 처음 열면 지난 대화는 읽은 것으로 본다
    await say('kim', '예전 메시지');
    for (const who of ['kim', 'lee', 'park'] as const) expect(await unread(who)).toBe(0);

    await say('kim', '회의해요');
    await say('kim', '3시에');
    await say('lee', '좋아요');
    expect(await unread('kim')).toBe(1);
    expect(await unread('lee')).toBe(2);
    expect(await unread('park')).toBe(3); // 뷰어도 읽은 수는 센다

    expect((await read('lee')).statusCode).toBe(204);
    expect(await unread('lee')).toBe(0);
    expect(await unread('kim')).toBe(1); // 남이 읽어도 내 수는 그대로
    await read('park');
    await say('kim', '자료 올렸어요');
    expect(await unread('lee')).toBe(1);
    expect(await unread('park')).toBe(1);
    expect(await unread('kim')).toBe(1);
  });
});
