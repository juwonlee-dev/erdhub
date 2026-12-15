import { createServer, type Server } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import { appSettings, payments, subscriptions, users } from './db/schema.js';
import { smtpFrom, type Mail } from './mail.js';
import { noticeMail } from './mail-notice.js';
import type { BackupReport } from './ops.js';
import { fakeProvider } from './testing/fake-provider.js';
import { WEB_ORIGIN, createHarness, type Harness } from './testing/harness.js';

const ENV = {
  DATABASE_URL: 'postgres://x/y',
  WEB_ORIGIN,
  SESSION_SECRET: 'x'.repeat(32),
  GOOGLE_CLIENT_ID: 'a',
  GOOGLE_CLIENT_SECRET: 'b',
  GOOGLE_REDIRECT_URI: `${WEB_ORIGIN}/cb`,
};

it('안내 메일에 들어온 글자는 HTML로 해석되지 않는다', () => {
  const m = noticeMail(
    {
      tone: 'bad',
      tag: '결제 실패',
      title: '정기 결제가 되지 않았습니다',
      body: '본문',
      rows: [['실패 이유', '<img src=x> & "한도"']],
      action: { label: '카드 확인하기', url: 'https://x.test/a?b=1&c=2' },
      footer: '',
    },
    'https://x.test',
  );
  expect(m.html).toContain('&lt;img src=x&gt; &amp; &quot;한도&quot;');
  expect(m.html).not.toContain('<img src=x>');
  expect(m.text).toContain('실패 이유: <img src=x> & "한도"');
});

describe('메일 설정', () => {
  it('SMTP_HOST가 없으면 꺼지고, 있으면 보내는 주소가 필요하다', () => {
    expect(smtpFrom(loadConfig(ENV))).toBeUndefined();
    expect(() => loadConfig({ ...ENV, SMTP_HOST: 'smtp.example.com' })).toThrow('MAIL_FROM');
    expect(
      smtpFrom(loadConfig({ ...ENV, SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@example.com' })),
    ).toBeTypeOf('function');
    // 계정만 넣고 비밀번호를 아직 넣지 않았으면 꺼진 상태로 둔다
    const user = {
      ...ENV,
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'a@example.com',
      MAIL_FROM: 'a@example.com',
    };
    expect(smtpFrom(loadConfig(user))).toBeUndefined();
    expect(smtpFrom(loadConfig({ ...user, SMTP_PASS: 'x' }))).toBeTypeOf('function');
  });

  it('실제 결제 키는 사업자 정보를 표시할 때만 켤 수 있다', () => {
    const live = {
      ...ENV,
      TOSS_CLIENT_KEY: 'live_ck_1',
      TOSS_SECRET_KEY: 'live_sk_1',
      BILLING_SECRET: 'x'.repeat(32),
    };
    expect(() => loadConfig(live)).toThrow('BUSINESS_INFO');
    expect(loadConfig({ ...live, BUSINESS_INFO: '상호 | 대표' }).TOSS_SECRET_KEY).toBe('live_sk_1');
  });

  it('SMTP로 한글 제목과 본문을 보낸다', async () => {
    let received = '';
    const server: Server = createServer((socket) => {
      let data = false;
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        const s = chunk.toString();
        received += s;
        if (data) {
          if (received.endsWith('\r\n.\r\n')) {
            data = false;
            socket.write('250 ok\r\n');
          }
        } else if (/^DATA/i.test(s)) {
          data = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(s)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      });
      socket.on('error', () => {});
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const send = smtpFrom(
      loadConfig({
        ...ENV,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(port),
        MAIL_FROM: 'ERDHub <no-reply@example.com>',
      }),
    )!;
    await send({ to: 'kim@example.com', subject: '결제 안내', text: '본문입니다' });
    server.close();
    expect(received).toContain('RCPT TO:<kim@example.com>');
    expect(received).toContain(`=?UTF-8?B?${Buffer.from('결제 안내').toString('base64')}?=`);
  });
});

describe('운영 상태와 알림', () => {
  const { provider, state } = fakeProvider();
  const sent: Mail[] = [];
  let broken = false;
  let now = new Date('2027-03-01T00:00:00Z');
  let h: Harness;
  let boss = '';

  const later = (hours: number) => (now = new Date(+now + hours * 3_600_000));
  const report = (fields: Partial<BackupReport> = {}) => {
    const value: BackupReport = {
      at: now.toISOString(),
      failed: '',
      bytes: 1000,
      copied: true,
      every: 86_400,
      ...fields,
    };
    return h.db
      .insert(appSettings)
      .values({ key: 'backup', value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
  };
  const check = async () => {
    sent.length = 0;
    await h.app.ops.check();
    return sent.map((m) => `${m.subject}\n${m.text}`).join('\n');
  };

  beforeAll(async () => {
    h = await createHarness({
      rateLimit: false,
      providers: [provider],
      clock: () => now,
      sendMail: async (m) => {
        if (broken) throw new Error('거절됨');
        sent.push(m);
      },
    });
    boss = (
      await h.login({
        sub: 'boss',
        email: 'boss@example.com',
        email_verified: true,
        name: 'boss',
      })
    ).session!;
  });
  afterAll(() => h?.close());
  beforeEach(() => report());

  it('백업 실패를 한 번 알리고, 하루 뒤 다시 알리고, 풀리면 알린다', async () => {
    expect(await check()).toBe('');
    await report({ failed: 'verify' });
    expect(await check()).toContain('복원해 보니 되지 않습니다');
    expect(sent[0]!.to).toBe('boss@example.com');
    expect(await check()).toBe('');
    later(24);
    await report({ failed: 'verify' });
    expect(await check()).toContain('확인할 문제가 1건');
    await report();
    expect(await check()).toContain('문제가 해결되었습니다');
    expect(await check()).toBe('');
  });

  it('백업이 오지 않으면 멈춘 것으로 본다', async () => {
    later(25);
    expect(await check()).toBe('');
    later(2);
    expect(await check()).toContain('백업이 멈췄습니다');
    await report();
    await check();
  });

  it('서버 오류가 몰리면 알리고, 관리자 화면에도 나온다', async () => {
    for (let i = 0; i < 5; i++) h.app.ops.countError();
    expect(await check()).toContain('서버 오류가 5번');
    const stats = async () =>
      (
        await h.app.inject({
          method: 'GET',
          url: '/api/admin/stats',
          cookies: { erdhub_session: boss },
        })
      ).json().ops;
    expect((await stats()).problems).toHaveLength(1);
    expect((await stats()).backup.copied).toBe(true);
    await check();
    expect((await stats()).problems).toEqual([]);
  });

  it('구독 알림은 메일로도 가고, 메일이 막혀도 결제는 된다', async () => {
    const api = (method: 'GET' | 'POST', url: string, payload: object = {}) =>
      h.app.inject({
        method,
        url,
        headers: { origin: WEB_ORIGIN },
        cookies: { erdhub_session: boss },
        ...(method === 'POST' ? { payload } : {}),
      });
    broken = true;
    sent.length = 0;
    const c = (
      await api('POST', '/api/billing/checkouts', { plan: 'PRO', provider: 'fake' })
    ).json();
    const r = await api('POST', `/api/billing/checkouts/${c.id}/confirm`, {
      params: { card: '4242' },
    });
    expect(r.json()).toEqual({ result: 'active' });
    await vi.waitFor(() => expect(h.app.mail.failed).toBe(true));
    broken = false;

    const { subscriptions } = (await api('GET', '/api/billing')).json();
    await api('POST', `/api/billing/subscriptions/${subscriptions[0].id}/withdraw`);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      to: 'boss@example.com',
      subject: '[ERDHub] 6,900원을 환불했습니다',
    });
    const { payments: paid } = (await api('GET', '/api/billing')).json();
    for (const body of [sent[0]!.text, sent[0]!.html]) expect(body).toContain(paid[0].orderId);
    // 주문번호로 결제한 사람을 찾는다
    const found = await api('GET', `/api/admin/users?q=${paid[0].orderId}`);
    expect(found.json().users).toHaveLength(1);
    expect(sent[0]!.text).toContain(`${WEB_ORIGIN}/settings/billing`);
    expect(state.charged).toHaveLength(1);
  });

  it('첫 구독·정기 결제·인원 추가마다 영수증을 한 통씩 보낸다', async () => {
    const { session } = await h.login({
      sub: 'buyer',
      email: 'buyer@example.com',
      email_verified: true,
      name: 'buyer',
    });
    const api = (url: string, payload: object, method: 'POST' | 'PUT' = 'POST') =>
      h.app.inject({
        method,
        url,
        headers: { origin: WEB_ORIGIN },
        cookies: { erdhub_session: session! },
        payload,
      });
    const receipts = async () => {
      // 메일은 기다리지 않고 보내므로 나갈 틈을 준다
      await new Promise((r) => setTimeout(r, 50));
      return sent.filter((m) => m.to === 'buyer@example.com');
    };
    const team = (await api('/api/teams', { name: '영수증팀' })).json().team;
    sent.length = 0;
    const c = (
      await api('/api/billing/checkouts', {
        plan: 'TEAM',
        provider: 'fake',
        teamId: team.id,
        seats: 2,
      })
    ).json();
    await api(`/api/billing/checkouts/${c.id}/confirm`, { params: { card: '4242' } });
    const [s] = await h.db.select().from(subscriptions).where(eq(subscriptions.teamId, team.id));
    await api(`/api/billing/subscriptions/${s!.id}/seats`, { seats: 3, amount: 9_900 }, 'PUT');
    later(24 * 32);
    await h.app.billing.run();
    await h.app.billing.run();

    const mails = await receipts();
    expect(mails.map((m) => m.subject)).toEqual([
      '[ERDHub] Team 구독을 시작했습니다',
      '[ERDHub] Team 인원 추가 영수증',
      '[ERDHub] Team 정기 결제 영수증',
    ]);
    const paid = await h.db.select().from(payments).where(eq(payments.subscriptionId, s!.id));
    expect(paid).toHaveLength(3);
    for (const p of paid) {
      const m = mails.find((x) => x.text.includes(p.orderId))!;
      expect(m.text).toContain(`결제 금액: ${p.amount.toLocaleString('ko')}원`);
      expect(m.text).toContain('결제 카드: 끝자리 4242');
      expect(m.html).toContain(`https://receipt.test/${p.orderId}`);
    }
  });

  it('결제 기록은 5년이 지나면 지운다', async () => {
    const [u] = await h.db.select().from(users);
    const row = (orderId: string, createdAt: Date) => ({
      orderId,
      createdAt,
      payerId: u!.id,
      plan: 'PRO' as const,
      kind: 'FIRST' as const,
      status: 'PAID' as const,
      provider: 'fake',
      amount: 1,
      seats: 1,
      periodStart: createdAt,
      periodEnd: createdAt,
      attemptedAt: createdAt,
    });
    await h.db
      .insert(payments)
      .values([
        row('old', new Date('2022-02-01T00:00:00Z')),
        row('keep', new Date('2022-06-01T00:00:00Z')),
      ]);
    await h.app.billing.purge();
    const left = await h.db
      .select({ id: payments.orderId })
      .from(payments)
      .where(sql`${payments.orderId} in ('old', 'keep')`);
    expect(left).toEqual([{ id: 'keep' }]);
  });
});
