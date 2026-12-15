import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, nextMonth, prorate } from './billing/period.js';
import { DEFAULT_PLAN_SETTINGS } from './billing/plans.js';
import { createVault } from './billing/secret.js';
import { notifications, payments, refunds, subscriptions } from './db/schema.js';
import { loadConfig } from './config.js';
import { fakeProvider } from './testing/fake-provider.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

const { provider, state } = fakeProvider();
let now = new Date('2027-01-31T03:00:00Z');
let h: Harness;
const sessions = new Map<string, { session: string; id: string; publicId: string }>();

const api = (who: string, method: string, url: string, payload?: object) =>
  h.app.inject({
    method: method as 'GET',
    url,
    headers: { origin: WEB_ORIGIN },
    cookies: { erdhub_session: sessions.get(who)!.session },
    ...(payload ? { payload } : {}),
  });

/** 테스트마다 새 사람으로 시작한다 */
async function person(name: string) {
  const { session } = await h.login({
    sub: name,
    email: `${name}@example.com`,
    email_verified: true,
    name,
  });
  sessions.set(name, { session: session!, id: '', publicId: '' });
  const { user } = (await api(name, 'GET', '/api/me')).json();
  Object.assign(sessions.get(name)!, { id: user.id, publicId: user.publicId });
  return name;
}
const idOf = (who: string) => sessions.get(who)!.id;

beforeAll(async () => {
  h = await createHarness({ rateLimit: false, providers: [provider], clock: () => now });
  await person('boss');
});
afterAll(() => h?.close());
beforeEach(() => {
  now = new Date('2027-01-31T03:00:00Z');
  Object.assign(state, { mode: 'ok', refundLost: false });
  state.charged.length = 0;
  state.calls = 0;
});

const checkout = (who: string, body: object) =>
  api(who, 'POST', '/api/billing/checkouts', { provider: 'fake', ...body });
const confirm = (who: string, id: string, params: object = { card: '4242' }) =>
  api(who, 'POST', `/api/billing/checkouts/${id}/confirm`, { params });
async function subscribe(who: string, body: object = { plan: 'PRO' }) {
  const c = await checkout(who, body);
  expect(c.statusCode, c.body).toBe(200);
  return confirm(who, c.json().id);
}
const overview = async (who: string) => (await api(who, 'GET', '/api/billing')).json();
const subOf = async (who: string) => (await overview(who)).subscriptions[0];
const act = (who: string, id: string, action: string) =>
  api(who, 'POST', `/api/billing/subscriptions/${id}/${action}`);
const planOf = async (who: string) => (await overview(who)).plan;
const total = () => state.charged.reduce((n, c) => n + c.amount, 0);
const messages = async (who: string) =>
  (
    await h.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, idOf(who)))
      .orderBy(desc(notifications.createdAt))
  )
    .filter((n) => n.kind === 'BILLING')
    .map((n) => n.message);
/** 시간을 옮겨 가며 6시간마다 청구 작업을 돌린다 */
async function pass(days: number) {
  for (let i = 0; i < days * 4; i++) {
    now = new Date(+now + 6 * 60 * 60 * 1000);
    await h.app.billing.run();
  }
}
async function team(owner: string, members: string[] = []) {
  const r = await api(owner, 'POST', '/api/teams', {
    name: `${owner} 팀`,
    members: members.map((m) => sessions.get(m)!.publicId),
  });
  const id = r.json().team.id as string;
  for (const m of members) await api(m, 'POST', `/api/teams/${id}/respond`, { accept: true });
  return id;
}

describe('기간·금액 계산', () => {
  const iso = (d: Date) => d.toISOString();

  it('한국 시간 기준 같은 날, 없는 날은 말일, 다음 달엔 원래 날로', () => {
    const jan = new Date('2027-01-31T03:00:00Z');
    const feb = nextMonth(jan, 31);
    expect(iso(feb)).toBe('2027-02-28T03:00:00.000Z');
    expect(iso(nextMonth(feb, 31))).toBe('2027-03-31T03:00:00.000Z');
    expect(iso(nextMonth(new Date('2028-01-31T03:00:00Z'), 31))).toBe('2028-02-29T03:00:00.000Z');
    // 한국 시간으로는 이미 1일(UTC로는 전날 31일)
    expect(iso(nextMonth(new Date('2027-01-31T16:00:00Z'), 1))).toBe('2027-02-28T16:00:00.000Z');
    expect(iso(nextMonth(new Date('2027-12-15T03:00:00Z'), 15))).toBe('2028-01-15T03:00:00.000Z');
  });

  it('남은 날만큼, 범위를 벗어나지 않는다', () => {
    const start = new Date('2027-04-01T00:00:00Z');
    const end = new Date('2027-05-01T00:00:00Z');
    expect(prorate(9_900, start, end, start)).toBe(9_900);
    expect(prorate(9_900, start, end, addDays(start, 15))).toBe(4_950);
    expect(prorate(9_900, start, end, addDays(end, 3))).toBe(0);
    expect(prorate(9_900, start, end, addDays(start, -3))).toBe(9_900);
  });

  it('빌링키는 다른 구독의 값으로 바꿔 넣거나 키가 다르면 풀리지 않는다', () => {
    const v = createVault('a'.repeat(32));
    const sealed = v.seal('billing-key', 'sub-1');
    expect(sealed).not.toContain('billing-key');
    expect(v.open(sealed, 'sub-1')).toBe('billing-key');
    expect(() => v.open(sealed, 'sub-2')).toThrow();
    expect(() => createVault('b'.repeat(32)).open(sealed, 'sub-1')).toThrow();
  });

  it('결제 환경 변수: 키 짝이 다르거나 암호화 키가 없으면 켜지지 않는다', () => {
    const base = {
      DATABASE_URL: 'postgres://x/y',
      WEB_ORIGIN,
      SESSION_SECRET: 'x'.repeat(32),
      GOOGLE_CLIENT_ID: 'a',
      GOOGLE_CLIENT_SECRET: 'b',
      GOOGLE_REDIRECT_URI: `${WEB_ORIGIN}/cb`,
    };
    const ok = {
      TOSS_CLIENT_KEY: 'test_ck_1',
      TOSS_SECRET_KEY: 'test_sk_1',
      BILLING_SECRET: 'x'.repeat(32),
    };
    expect(loadConfig(base).TOSS_SECRET_KEY).toBe('');
    expect(loadConfig({ ...base, ...ok }).TOSS_SECRET_KEY).toBe('test_sk_1');
    expect(() => loadConfig({ ...base, ...ok, TOSS_SECRET_KEY: 'live_sk_1' })).toThrow('test_');
    expect(() => loadConfig({ ...base, ...ok, BILLING_SECRET: '' })).toThrow('32자');
  });
});

describe('Pro 구독', { timeout: 30_000 }, () => {
  it('카드 등록 → 첫 결제 → 매달 같은 날 한 번씩(3개월)', async () => {
    const who = await person('monthly');
    const r = await subscribe(who);
    expect(r.json()).toEqual({ result: 'active' });
    expect(await planOf(who)).toBe('PRO');
    expect(await subOf(who)).toMatchObject({
      plan: 'PRO',
      status: 'ACTIVE',
      monthly: 6_900,
      cardLabel: '4242',
      periodEnd: '2027-02-28T03:00:00.000Z',
    });
    await pass(90);
    // 1/31, 2/28, 3/31, 4/30
    expect(state.charged.map((c) => c.amount)).toEqual([6_900, 6_900, 6_900, 6_900]);
    expect(new Set(state.charged.map((c) => c.orderId)).size).toBe(4);
    expect((await subOf(who)).periodEnd).toBe('2027-05-31T03:00:00.000Z');
    // 카드 정보는 암호화해서만 저장한다
    const [row] = await h.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.payerId, idOf(who)));
    expect(row!.billingKey).not.toContain('card-');
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('같은 확정을 두 번 보내거나 창 두 개에서 구독해도 한 번만 결제', async () => {
    const who = await person('twice');
    const [a, b] = [await checkout(who, { plan: 'PRO' }), await checkout(who, { plan: 'PRO' })];
    const results = await Promise.all([
      confirm(who, a.json().id),
      confirm(who, a.json().id),
      confirm(who, b.json().id),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 410]);
    expect(total()).toBe(6_900);
    expect((await checkout(who, { plan: 'PRO' })).statusCode).toBe(409);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('남의 확정 요청·구독은 쓸 수 없고, 오래된 요청은 거절', async () => {
    const [a, b] = [await person('owner1'), await person('thief')];
    const c = (await checkout(a, { plan: 'PRO' })).json();
    expect((await confirm(b, c.id)).statusCode).toBe(410);
    now = new Date(+now + 61 * 60 * 1000);
    expect((await confirm(a, c.id)).statusCode).toBe(410);
    await subscribe(a);
    const { id } = await subOf(a);
    for (const action of ['cancel', 'withdraw', 'resume'])
      expect((await act(b, id, action)).statusCode).toBe(404);
    await h.app.billing.endAll({ payerId: idOf(a) });
  });

  it('첫 결제가 거절되면 구독되지 않고 카드 정보도 남지 않는다', async () => {
    const who = await person('declined');
    const cards = state.cards.size;
    state.mode = 'declined';
    const r = await subscribe(who);
    expect(r.statusCode).toBe(402);
    expect(r.json().message).toBe('잔액이 부족합니다.');
    expect(await planOf(who)).toBe('FREE');
    expect(state.cards.size).toBe(cards);
    state.mode = 'ok';
    expect((await subscribe(who)).json().result).toBe('active');
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('첫 결제 응답을 잃어도 다시 청구하지 않고 조회로 결론을 낸다', async () => {
    const [paid, unpaid] = [await person('lost1'), await person('lost2')];
    state.mode = 'lost-paid';
    expect((await subscribe(paid)).json().result).toBe('pending');
    state.mode = 'lost-unpaid';
    expect((await subscribe(unpaid)).json().result).toBe('pending');
    expect(await planOf(paid)).toBe('FREE');
    state.mode = 'ok';
    now = new Date(+now + 2 * 60_000);
    await h.app.billing.run();
    expect(await planOf(paid)).toBe('PRO');
    // 아직은 늦게 승인될 수 있어 기다린다
    expect((await subOf(unpaid)).status).toBe('PENDING');
    now = new Date(+now + 5 * 60_000);
    await h.app.billing.run();
    expect(await subOf(unpaid)).toBeUndefined();
    expect((await messages(unpaid))[0]).toContain('결제가 되지 않았습니다');
    expect(state.calls).toBe(2);
    expect(total()).toBe(6_900);
    await h.app.billing.endAll({ payerId: idOf(paid) });
  });

  it('정기 결제 응답을 잃어도 한 번만 빠져나간다', async () => {
    const who = await person('lost3');
    await subscribe(who);
    state.mode = 'lost-paid';
    await pass(29);
    expect(total()).toBe(13_800);
    expect(await subOf(who)).toMatchObject({ status: 'ACTIVE' });
    // 결제되지 않은 채 응답을 잃으면 실패로 세지 않고 다시 청구한다
    state.mode = 'lost-unpaid';
    await pass(31);
    state.mode = 'ok';
    await pass(1);
    expect(total()).toBe(20_700);
    expect((await messages(who)).some((m) => m.includes('실패'))).toBe(false);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('결제 실패: 1·3·5·7일 뒤 다시 시도, 그동안 요금제 유지, 끝내 안 되면 종료', async () => {
    const who = await person('broke');
    await subscribe(who);
    state.mode = 'declined';
    state.calls = 0;
    await pass(28);
    expect(state.calls).toBe(1);
    expect(await subOf(who)).toMatchObject({ status: 'PAST_DUE' });
    expect(await planOf(who)).toBe('PRO');
    await pass(6);
    expect(state.calls).toBe(4);
    expect(await planOf(who)).toBe('PRO');
    await pass(2);
    expect(state.calls).toBe(5);
    expect(await planOf(who)).toBe('FREE');
    expect((await messages(who))[0]).toContain('ERD는 그대로');
    await pass(40);
    expect(state.calls).toBe(5);
  });

  it('밀린 결제는 카드를 바꾸면 바로 되고, 결제일은 원래대로', async () => {
    const who = await person('newcard');
    await subscribe(who);
    state.mode = 'declined';
    await pass(29);
    const { id } = await subOf(who);
    const change = async () => {
      const c = await api(who, 'POST', `/api/billing/subscriptions/${id}/card`, {
        provider: 'fake',
      });
      return (await confirm(who, c.json().id, { card: '1111' })).json().result;
    };
    expect(await change()).toBe('card-late');
    state.mode = 'ok';
    const cards = state.cards.size;
    expect(await change()).toBe('card');
    expect(state.cards.size).toBe(cards);
    expect(await subOf(who)).toMatchObject({
      status: 'ACTIVE',
      cardLabel: '1111',
      periodEnd: '2027-03-31T03:00:00.000Z',
    });
    expect(total()).toBe(13_800);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('서버가 열흘 꺼져 있었으면 켜진 날부터 새 기간', async () => {
    const who = await person('outage');
    await subscribe(who);
    now = new Date('2027-03-10T03:00:00Z');
    await h.app.billing.run();
    expect((await subOf(who)).periodEnd).toBe('2027-04-10T03:00:00.000Z');
    expect(total()).toBe(13_800);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('해지하면 기간 끝까지 쓰고 끝난다. 그 전에는 되돌릴 수 있다', async () => {
    const who = await person('leaver');
    await subscribe(who);
    const { id } = await subOf(who);
    expect((await act(who, id, 'cancel')).statusCode).toBe(204);
    expect(await subOf(who)).toMatchObject({ cancelAtEnd: true });
    await act(who, id, 'resume');
    expect(await subOf(who)).toMatchObject({ cancelAtEnd: false });
    await act(who, id, 'cancel');
    await pass(27);
    expect(await planOf(who)).toBe('PRO');
    await pass(2);
    expect(await planOf(who)).toBe('FREE');
    expect(total()).toBe(6_900);
  });

  it('7일 안 전액 환불: 바로 끝나고, 두 번 눌러도 한 번만. 7일 뒤에는 안 된다', async () => {
    const [a, b] = [await person('regret'), await person('late')];
    await subscribe(a);
    await subscribe(b);
    now = addDays(now, 6);
    const { id } = await subOf(a);
    const r = await Promise.all([act(a, id, 'withdraw'), act(a, id, 'withdraw')]);
    expect(r.map((x) => x.statusCode)).toContain(204);
    expect(await planOf(a)).toBe('FREE');
    expect((await overview(a)).payments[0]).toMatchObject({ refundedAmount: 6_900 });
    now = addDays(now, 1);
    const late = await subOf(b);
    expect(late.withdrawable).toBe(false);
    expect((await act(b, late.id, 'withdraw')).statusCode).toBe(409);
    await h.app.billing.endAll({ payerId: idOf(b) });
  });

  it('화면에서 하는 전액 환불은 요금제마다 한 번. 관리자 환불은 세지 않는다', async () => {
    const who = await person('again');
    const again = async (body: object = { plan: 'PRO' }) => {
      const c = (await checkout(who, body)).json();
      await confirm(who, c.id);
      const sub = await subOf(who);
      expect(sub.withdrawable).toBe(c.withdrawable);
      return { offered: c.withdrawable, id: sub.id };
    };
    const first = await again();
    expect(first.offered).toBe(true);
    const [paid] = (await overview(who)).payments;
    await api('boss', 'POST', `/api/admin/payments/${paid.id}/refund`, {
      amount: 100,
      reason: '청약철회',
    });
    expect((await act(who, first.id, 'withdraw')).statusCode).toBe(204);

    const second = await again();
    expect(second.offered).toBe(false);
    const r = await act(who, second.id, 'withdraw');
    expect(r.statusCode).toBe(409);
    expect(r.json().message).toContain('문의');
    expect(await planOf(who)).toBe('PRO');
    await h.app.billing.endAll({ payerId: idOf(who) });

    // Pro를 환불했어도 Team은 처음이면 된다. 그 팀은 소유자가 바뀌어도 다시 할 수 없다
    const teamId = await team(who);
    const t = await again({ plan: 'TEAM', teamId, seats: 2 });
    expect(t.offered).toBe(true);
    expect((await act(who, t.id, 'withdraw')).statusCode).toBe(204);
    const next = await person('again-next');
    await api(who, 'POST', `/api/teams/${teamId}/members`, {
      user: sessions.get(next)!.publicId,
    });
    await api(next, 'POST', `/api/teams/${teamId}/respond`, { accept: true });
    const moved = await api(who, 'PATCH', `/api/teams/${teamId}/members/${idOf(next)}`, {
      role: 'OWNER',
    });
    expect(moved.statusCode).toBe(200);
    const c = await checkout(next, { plan: 'TEAM', teamId, seats: 2 });
    expect(c.json().withdrawable).toBe(false);
  });

  it('환불 응답을 잃으면 같은 멱등 키로 다시 보내 한 번만 환불', async () => {
    const who = await person('refundlost');
    await subscribe(who);
    state.refundLost = true;
    await act(who, (await subOf(who)).id, 'withdraw');
    const order = [...state.orders.values()].at(-1)!;
    expect(order.refunded).toBe(6_900);
    expect((await overview(who)).payments[0].refundedAmount).toBe(0);
    state.refundLost = false;
    await h.app.billing.run();
    expect(order.refunded).toBe(6_900);
    expect((await overview(who)).payments[0].refundedAmount).toBe(6_900);
  });

  it('구독이 끝난 뒤에 확인된 결제는 자동으로 환불', async () => {
    const who = await person('ghost');
    await subscribe(who);
    state.mode = 'declined';
    await pass(28);
    state.mode = 'lost-paid';
    now = addDays(now, 1);
    await h.app.billing.run();
    expect(total()).toBe(13_800);
    // 확인하기 전에 해지(밀린 상태라 바로 끝난다)
    await act(who, (await subOf(who)).id, 'cancel');
    state.mode = 'ok';
    now = new Date(+now + 10 * 60_000);
    await h.app.billing.run();
    expect((await overview(who)).payments[0]).toMatchObject({
      status: 'PAID',
      refundedAmount: 6_900,
    });
  });
});

describe('Team 구독', { timeout: 30_000 }, () => {
  it('소유자만, 지금 인원 이상으로. 팀원 모두 Team이 되고 인원만큼만 초대', async () => {
    const [own, mem, extra] = [await person('town'), await person('tmem'), await person('textra')];
    const teamId = await team(own, [mem]);
    const body = { plan: 'TEAM', teamId, seats: 2 };
    expect((await checkout(mem, body)).statusCode).toBe(403);
    expect((await checkout(own, { ...body, seats: 1 })).statusCode).toBe(400);
    expect((await subscribe(own, body)).json().result).toBe('active');
    expect(total()).toBe(19_800);
    expect([await planOf(own), await planOf(mem)]).toEqual(['TEAM', 'TEAM']);

    const invite = () =>
      api(own, 'POST', `/api/teams/${teamId}/members`, { user: sessions.get(extra)!.publicId });
    const full = await invite();
    expect(full.statusCode).toBe(403);
    expect(full.json().error).toBe('SEATS_FULL');
    // 관리자가 Team을 부여했으면 인원 제한이 없다
    await api('boss', 'PUT', '/api/admin/grants', { target: 'team', id: teamId, months: 1 });
    expect(await h.app.billing.seatsFull(teamId)).toBeNull();
    await h.app.billing.endAll({ teamId });
  });

  it('인원을 늘리면 남은 기간만큼 바로, 줄이면 다음 결제부터', async () => {
    const own = await person('seats');
    const teamId = await team(own);
    now = new Date('2027-04-01T03:00:00Z');
    await subscribe(own, { plan: 'TEAM', teamId, seats: 2 });
    const { id } = await subOf(own);
    const url = `/api/billing/subscriptions/${id}/seats`;
    now = addDays(now, 15);
    const preview = (await api(own, 'GET', `${url}?seats=4`)).json();
    expect(preview).toEqual({ amount: 9_900, monthly: 39_600 });
    // 본 금액보다 많이 청구하지 않는다
    expect((await api(own, 'PUT', url, { seats: 4, amount: 9_000 })).statusCode).toBe(409);
    state.mode = 'declined';
    expect((await api(own, 'PUT', url, { seats: 4, amount: 9_900 })).statusCode).toBe(402);
    expect(await subOf(own)).toMatchObject({ seats: 2 });
    state.mode = 'ok';
    expect((await api(own, 'PUT', url, { seats: 4, amount: 9_900 })).json().result).toBe('active');
    expect(await subOf(own)).toMatchObject({ seats: 4, monthly: 39_600 });
    await api(own, 'PUT', url, { seats: 1, amount: 0 });
    expect(await subOf(own)).toMatchObject({ seats: 4, nextSeats: 1, monthly: 9_900 });
    await pass(16);
    expect(state.charged.map((c) => c.amount)).toEqual([19_800, 9_900, 9_900]);
    expect(await subOf(own)).toMatchObject({ seats: 1, nextSeats: null });
    await h.app.billing.endAll({ teamId });
  });

  it('내 Pro의 남은 금액을 빼고 Pro는 끝난다. 전액 환불하면 뺀 금액까지 돌려준다', async () => {
    const own = await person('upgrade');
    now = new Date('2027-04-01T03:00:00Z');
    await subscribe(own);
    const teamId = await team(own);
    now = addDays(now, 10);
    const c = (await checkout(own, { plan: 'TEAM', teamId, seats: 1 })).json();
    // 30일 중 20일 남음
    expect(c).toMatchObject({ monthly: 9_900, credit: 4_600, amount: 5_300 });
    await confirm(own, c.id);
    const { subscriptions: subs } = await overview(own);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ plan: 'TEAM', monthly: 9_900 });
    await act(own, subs[0].id, 'withdraw');
    const rows = (await overview(own)).payments as { amount: number; refundedAmount: number }[];
    expect(rows.map((p) => p.refundedAmount).sort()).toEqual([4_600, 5_300]);
    expect(await planOf(own)).toBe('FREE');
  });

  it('Pro를 환불받고 나서 그 금액을 뺀 Team 결제를 확정할 수 없다', async () => {
    const own = await person('double');
    await subscribe(own);
    const teamId = await team(own);
    const c = (await checkout(own, { plan: 'TEAM', teamId, seats: 1 })).json();
    await act(own, (await subOf(own)).id, 'withdraw');
    expect((await confirm(own, c.id)).statusCode).toBe(409);
    expect(total()).toBe(6_900);
    // 반대 순서: Team 결제를 확인하는 동안에는 Pro를 환불할 수 없다
    await subscribe(own);
    const pro = (await subOf(own)).id;
    state.mode = 'lost-paid';
    const again = (await checkout(own, { plan: 'TEAM', teamId, seats: 1 })).json();
    expect((await confirm(own, again.id)).json().result).toBe('pending');
    expect((await act(own, pro, 'withdraw')).statusCode).toBe(409);
    await h.app.billing.endAll({ payerId: idOf(own) });
  });

  it('따로 Pro를 내던 팀원에게는 알리기만 하고, Team 팀원은 Pro를 살 수 없다', async () => {
    const [own, mem, late] = [await person('o2'), await person('m2'), await person('l2')];
    await subscribe(mem);
    await subscribe(late);
    const teamId = await team(own, [mem]);
    await subscribe(own, { plan: 'TEAM', teamId, seats: 3 });
    expect((await messages(mem))[0]).toContain('해지해도');
    expect(await subOf(mem)).toMatchObject({ plan: 'PRO', status: 'ACTIVE' });
    await api(own, 'POST', `/api/teams/${teamId}/members`, { user: sessions.get(late)!.publicId });
    await api(late, 'POST', `/api/teams/${teamId}/respond`, { accept: true });
    expect((await messages(late))[0]).toContain('해지해도');
    const r = await checkout(own, { plan: 'PRO' });
    expect(r.statusCode).toBe(409);
    expect(r.json().message).toContain('포함');
    for (const w of [own, mem, late]) await h.app.billing.endAll({ payerId: idOf(w) });
  });

  it('구독 중에는 팀 삭제·소유권 이전·탈퇴를 막고, 해지를 예약하면 된다', async () => {
    const [own, mem] = [await person('o3'), await person('m3')];
    const teamId = await team(own, [mem]);
    await subscribe(own, { plan: 'TEAM', teamId, seats: 2 });
    const give = () =>
      api(own, 'PATCH', `/api/teams/${teamId}/members/${idOf(mem)}`, { role: 'OWNER' });
    const remove = (who: string) => api(who, 'DELETE', `/api/teams/${teamId}`);
    const leave = () =>
      api(own, 'DELETE', '/api/me', { confirmPublicId: sessions.get(own)!.publicId });
    expect([(await remove(own)).statusCode, (await give()).statusCode]).toEqual([409, 409]);
    expect((await leave()).statusCode).toBe(409);

    const { id } = await subOf(own);
    await act(own, id, 'cancel');
    expect((await give()).statusCode).toBeLessThan(300);
    // 소유권을 넘긴 사람이 다시 살릴 수 없다
    expect((await act(own, id, 'resume')).statusCode).toBe(403);
    const cards = state.cards.size;
    expect((await leave()).statusCode).toBeLessThan(300);
    expect(state.cards.size).toBe(cards - 1);
    // 거래 기록은 사람과 연결이 끊긴 채 남는다
    const [p] = await h.db.select().from(payments).orderBy(desc(payments.createdAt)).limit(1);
    expect(p).toMatchObject({ payerId: null, status: 'PAID', amount: 19_800 });
    expect((await remove(mem)).statusCode).toBeLessThan(300);
  });
});

describe('관리자·웹훅', () => {
  it('매출: 한국 시간 달별 합계, 지금 구독, 확인할 것', async () => {
    const sales = async () => (await api('boss', 'GET', '/api/admin/sales')).json();
    // 다른 테스트의 결제와 섞이지 않게 먼 달에서 확인한다. UTC로는 5월 31일, 한국 시간으로는 6월 1일
    now = new Date('2035-05-31T16:00:00Z');
    const before = await sales();
    expect(before.months).toHaveLength(12);
    expect(before.months.at(-1)).toEqual({
      month: '2035-06',
      count: 0,
      paid: 0,
      refunded: 0,
      pro: 0,
      team: 0,
      started: 0,
      ended: 0,
    });

    const a = await person('sales-a');
    const b = await person('sales-b');
    await subscribe(a);
    const teamId = await team(b);
    await subscribe(b, { plan: 'TEAM', teamId, seats: 3 });
    const [paid] = (await overview(a)).payments;
    await api('boss', 'POST', `/api/admin/payments/${paid.id}/refund`, {
      amount: 900,
      reason: '보상',
    });
    let s = await sales();
    expect(s.months.at(-1)).toEqual({
      month: '2035-06',
      count: 2,
      paid: 36_600,
      refunded: 900,
      pro: 6_000,
      team: 29_700,
      started: 2,
      ended: 0,
    });
    expect(s.days).toHaveLength(30);
    expect(s.days.at(-1)).toEqual({ day: '2035-06-01', net: 35_700 });
    expect(s.days.at(-2)).toEqual({ day: '2035-05-31', net: 0 });
    expect(s.months.at(-2).paid).toBe(0);
    expect(s.active.pro - before.active.pro).toBe(1);
    expect(s.active.team - before.active.team).toBe(1);
    expect(s.active.seats - before.active.seats).toBe(3);
    expect(s.active.monthly - before.active.monthly).toBe(36_600);
    expect(
      s.recent
        .slice(0, 2)
        .map((p: { payer: string }) => p.payer)
        .sort(),
    ).toEqual([a, b]);

    // 해지를 예약하면 다음 달 매출에서 빠진다
    await act(a, (await subOf(a)).id, 'cancel');
    const after = await sales();
    expect(after.active.monthly - before.active.monthly).toBe(29_700);
    expect(after.active.cancelling - before.active.cancelling).toBe(1);

    // 응답을 잃은 환불과, 오래 확인되지 않는 결제는 확인할 것에 나온다
    state.refundLost = true;
    await api('boss', 'POST', `/api/admin/payments/${paid.id}/refund`, {
      amount: 100,
      reason: '추가 보상',
    });
    const c = await person('sales-c');
    state.mode = 'lost-unpaid';
    await subscribe(c);
    s = await sales();
    expect(s.refunds[0]).toMatchObject({ payer: a, amount: 100, status: 'PENDING' });
    expect(s.stuck.some((p: { payer: string }) => p.payer === c)).toBe(false);
    now = new Date(+now + 31 * 60_000);
    expect((await sales()).stuck.some((p: { payer: string }) => p.payer === c)).toBe(true);

    expect((await api(a, 'GET', '/api/admin/sales')).statusCode).toBe(404);

    // 다른 테스트에 남지 않게 정리한다
    state.refundLost = false;
    state.mode = 'ok';
    await h.app.billing.run();
    // 끝난 구독은 그달에 센다. c는 다시 확인해 결제됐고, 첫 결제가 거절된 d는 어디에도 세지 않는다
    state.mode = 'declined';
    await subscribe(await person('sales-d'));
    state.mode = 'ok';
    await h.app.billing.endAll({ payerId: idOf(a) });
    expect((await sales()).months.at(-1)).toMatchObject({ started: 3, ended: 1 });
    expect((await sales()).refunds.some((r: { payer: string }) => r.payer === a)).toBe(false);
  });

  it('관리자 일부 환불과 정지한 사람의 자동 해지', async () => {
    const who = await person('care');
    await subscribe(who);
    const detail = (await api('boss', 'GET', `/api/admin/users/${idOf(who)}`)).json();
    const { id } = detail.payments[0];
    const refund = (by: string, amount: number) =>
      api(by, 'POST', `/api/admin/payments/${id}/refund`, { amount, reason: '장애 보상' });
    expect((await refund(who, 1_000)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await refund('boss', 1_000)).json()).toEqual({ result: 'DONE' });
    expect((await refund('boss', 6_000)).statusCode).toBe(400);
    expect((await h.db.select().from(refunds).where(eq(refunds.paymentId, id))).length).toBe(1);
    expect(await planOf(who)).toBe('PRO');
    await api('boss', 'POST', `/api/admin/users/${idOf(who)}/suspend`, { reason: '테스트' });
    const [s] = await h.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.payerId, idOf(who)));
    expect(s!.cancelAtEnd).toBe(true);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('웹훅은 내용을 믿지 않고 조회한 결과만 반영한다', async () => {
    const who = await person('hook');
    await subscribe(who);
    const order = [...state.orders.entries()].at(-1)!;
    const hook = (body: object, name = 'fake') =>
      h.app.inject({ method: 'POST', url: `/api/billing/webhook/${name}`, payload: body });
    expect((await hook({ orderId: order[0], refunded: 6_900 })).statusCode).toBe(200);
    expect((await overview(who)).payments[0].refundedAmount).toBe(0);
    // 결제사 화면에서 직접 환불한 경우
    order[1].refunded = 2_000;
    await hook({ orderId: order[0] });
    expect((await overview(who)).payments[0].refundedAmount).toBe(2_000);
    expect((await hook({ orderId: 'nope' })).statusCode).toBe(200);
    expect((await hook({}, 'none')).statusCode).toBe(200);
    await h.app.billing.endAll({ payerId: idOf(who) });
  });

  it('구독한 요금제에 한도가 적용된다', async () => {
    const who = await person('limits');
    await api('boss', 'PUT', '/api/admin/plans', { ...DEFAULT_PLAN_SETTINGS, enforce: true });
    const create = () => api(who, 'POST', '/api/diagrams', {});
    const free = DEFAULT_PLAN_SETTINGS.limits.FREE.diagrams!;
    for (let i = 0; i < free; i++) expect((await create()).statusCode).toBeLessThan(300);
    expect((await create()).statusCode).toBe(403);
    await subscribe(who);
    expect((await create()).statusCode).toBeLessThan(300);
    await h.app.billing.endAll({ payerId: idOf(who) });
    await api('boss', 'PUT', '/api/admin/plans', DEFAULT_PLAN_SETTINGS);
  });
});

it('결제 모듈이 없으면 화면에 보일 것이 없고 구독할 수 없다', async () => {
  const off = await createHarness({ rateLimit: false });
  try {
    const { session } = await off.login({ sub: 'x', email: 'x@example.com', email_verified: true });
    const cookies = { erdhub_session: session! };
    const r = await off.app.inject({ method: 'GET', url: '/api/billing', cookies });
    expect(r.json()).toMatchObject({ providers: [], subscriptions: [], payments: [] });
    const c = await off.app.inject({
      method: 'POST',
      url: '/api/billing/checkouts',
      headers: { origin: WEB_ORIGIN },
      cookies,
      payload: { plan: 'PRO', provider: 'toss' },
    });
    expect(c.statusCode).toBe(503);
  } finally {
    await off.close();
  }
});
