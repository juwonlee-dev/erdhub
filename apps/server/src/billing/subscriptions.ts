import { randomUUID } from 'node:crypto';
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import {
  checkouts,
  payments,
  refunds,
  subscriptions,
  teamMembers,
  teams,
  users,
  type Plan,
} from '../db/schema.js';
import { notify } from '../notifications/notify.js';
import { addDays, dayOf, nextMonth, prorate } from './period.js';
import {
  ProviderError,
  type ChargeResult,
  type LookupResult,
  type PaymentProvider,
  type StartCard,
} from './providers/types.js';
import { createVault } from './secret.js';
import { noticeMail, type Notice } from '../mail-notice.js';

/** 1인당 월 금액(원, 부가세 포함). 이미 구독한 사람은 가입 때 금액이 유지된다 */
export const PRICES = { PRO: 6_900, TEAM: 9_900 } as const;
export const MAX_SEATS = 500;
/** 정기 결제가 실패하면 예정일에서 이만큼 지난 날마다 다시 시도하고, 마지막도 실패하면 끝낸다 */
const RETRY_DAYS = [1, 3, 5, 7];
/** 첫 결제 뒤 이 기간 안에는 본인이 전액 환불할 수 있다 */
const WITHDRAW_DAYS = 7;
/** 본인이 전액 환불한 기록. 이것으로 이미 썼는지 판단한다 */
const WITHDRAW_REASON = '청약철회';
const CHECKOUT_MS = 60 * 60 * 1000;
/** 결제 응답을 잃었을 때 조회를 시작하는 시간과, "결제되지 않음"을 믿는 시간 */
const LOOKUP_AFTER_MS = 90_000;
const TRUST_NONE_MS = 5 * 60_000;
/** 서버가 오래 꺼져 있다 켜지면 못 쓴 기간을 청구하지 않고 지금부터 새 기간으로 센다 */
const OUTAGE_DAYS = 3;
/** 결제 기록 보관 기간(전자상거래법) */
const KEEP_YEARS = 5;
/** 이보다 적은 금액은 카드로 청구하지 않는다 */
const MIN_AMOUNT = 100;

const PLAN_NAME: Record<Plan, string> = { FREE: 'Free', PRO: 'Pro', TEAM: 'Team' };
const PAGE = '/settings/billing';
const won = (n: number) => `${n.toLocaleString('ko')}원`;
const day = (d: Date) => d.toLocaleDateString('ko', { dateStyle: 'long', timeZone: 'Asia/Seoul' });

type Sub = typeof subscriptions.$inferSelect;
type Payment = typeof payments.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** 트랜잭션이 끝난 뒤 할 일(알림·결제사 통신) */
type After = (() => Promise<unknown>)[];
type Target = { payerId: string } | { teamId: string };

/** 이용자에게 그대로 보여 줄 오류 */
export class BillingError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const conflict = (message: string) => new BillingError(409, 'CONFLICT', message);
const notFound = (message: string) => new BillingError(404, 'NOT_FOUND', message);

const LIVE = ne(subscriptions.status, 'ENDED');
const CURRENT = inArray(subscriptions.status, ['ACTIVE', 'PAST_DUE']);
const ofTarget = (t: Target) =>
  'payerId' in t ? eq(subscriptions.payerId, t.payerId) : eq(subscriptions.teamId, t.teamId);

/**
 * 구독과 청구. 결제사와 통신하는 일은 결제 모듈에 맡기고, 여기서는 규칙만 안다.
 *
 * 이중 청구를 막는 방법
 * - 주문번호 = 구독 + 기간. 같은 달은 DB와 결제사 양쪽에서 한 번만 승인된다
 * - 청구하기 전에 PENDING으로 먼저 기록한다. 중간에 서버가 꺼지면 다시 청구하지 않고 결제사에 조회한다
 * - 결과가 확실하지 않으면(unknown) PENDING으로 두고 조회로만 결론을 낸다
 */
export function createBilling(app: FastifyInstance) {
  const { db } = app.deps;
  const providers = app.deps.providers ?? [];
  const clock = app.deps.clock ?? (() => new Date());
  const vault = createVault(app.opts.billingSecret);

  function providerOf(id: string): PaymentProvider {
    const p = providers.find((x) => x.id === id);
    if (!p) throw new BillingError(503, 'PROVIDER_OFF', '지금은 이 결제 수단을 쓸 수 없습니다.');
    return p;
  }

  async function liveOf(where: SQL): Promise<Sub | undefined> {
    return (await db.select().from(subscriptions).where(and(LIVE, where)))[0];
  }

  /** 내가 결제하는 구독 */
  async function mine(userId: string, id: string): Promise<Sub> {
    const s = await liveOf(and(eq(subscriptions.id, id), eq(subscriptions.payerId, userId))!);
    if (!s) throw notFound('구독을 찾을 수 없습니다.');
    if (s.status === 'PENDING')
      throw conflict('첫 결제를 확인하는 중입니다. 잠시 뒤에 다시 시도해 주세요.');
    return s;
  }

  const setSub = (tx: Db | Tx, id: string, fields: Partial<typeof subscriptions.$inferInsert>) =>
    tx.update(subscriptions).set(fields).where(eq(subscriptions.id, id));
  const ended = () => ({
    status: 'ENDED' as const,
    endedAt: clock(),
    billingKey: null,
    nextSeats: null,
  });

  async function mustOwn(userId: string, teamId: string) {
    const owner = await db.$count(
      teamMembers,
      and(
        eq(teamMembers.teamId, teamId),
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, 'OWNER'),
      ),
    );
    if (!owner) throw new BillingError(403, 'FORBIDDEN', '팀 소유자만 구독할 수 있습니다.');
  }

  const membersIn = (teamId: string) => db.$count(teamMembers, eq(teamMembers.teamId, teamId));

  /** 저장한 빌링키. BILLING_SECRET이 바뀌어 풀 수 없으면 null */
  function keyOf(s: Pick<Sub, 'id' | 'billingKey'>): string | null {
    try {
      return s.billingKey && vault.open(s.billingKey, s.id);
    } catch (err) {
      app.log.error({ err, subscription: s.id }, '빌링키를 풀지 못했습니다(BILLING_SECRET 확인)');
      return null;
    }
  }

  /** 앱 안에는 message 한 줄로, 메일로는 표까지 넣어 알린다. 결제에 관한 것이면 주문번호로 추적할 수 있게 한다 */
  async function tell(
    userId: string | null,
    message: string,
    mail: Pick<Notice, 'tone' | 'tag' | 'title'> &
      Partial<Pick<Notice, 'body' | 'rows' | 'action'>> & { payment?: Payment },
  ) {
    if (!userId) return;
    const p = mail.payment;
    await notify(db, [{ userId, kind: 'BILLING', message, link: PAGE }]);
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (u)
      app.mail.send({
        to: u.email,
        ...noticeMail(
          {
            tone: mail.tone,
            tag: mail.tag,
            title: mail.title,
            body: mail.body ?? message,
            rows: [
              ...(p
                ? ([
                    ['요금제', p.plan === 'TEAM' ? `Team (${p.seats}명)` : PLAN_NAME[p.plan]],
                    ['결제 금액', won(p.amount)],
                  ] satisfies Notice['rows'])
                : []),
              ...(mail.rows ?? []),
              ...(p ? ([['주문번호', p.orderId]] satisfies Notice['rows']) : []),
            ],
            action: mail.action ?? {
              label: '구독·결제 보기',
              url: `${app.opts.webOrigin}${PAGE}`,
            },
            footer: `ERDHub 구독·결제에 관한 안내 메일입니다. 문의할 것이 있으면 이 메일에 답장해 주세요.${p ? ' 주문번호를 함께 알려 주시면 빠르게 확인할 수 있습니다.' : ''}`,
          },
          app.opts.webOrigin,
        ),
      });
  }

  /** 카드 정보를 결제사에서 지운다. 우리 쪽에서는 이미 지운 뒤라 실패하면 기록만 한다 */
  async function forget(s: Pick<Sub, 'id' | 'provider' | 'billingKey'>) {
    const key = keyOf(s);
    if (!key) return;
    try {
      await providerOf(s.provider).forget(key);
    } catch (err) {
      app.log.warn({ err, subscription: s.id }, '빌링키를 폐기하지 못했습니다');
    }
  }

  // ───────── 새 구독·카드 바꾸기 ─────────

  /** 카드 등록 시작. 여기서 정한 금액을 화면에 보여 주고 그대로 청구한다 */
  async function checkout(
    userId: string,
    origin: string,
    input: {
      provider: string;
      plan?: 'PRO' | 'TEAM' | undefined;
      teamId?: string | undefined;
      seats?: number | undefined;
      subscriptionId?: string;
    },
  ): Promise<{
    id: string;
    start: StartCard;
    amount: number;
    credit: number;
    monthly: number;
    /** 첫 결제 뒤 화면에서 직접 전액 환불할 수 있는지 */
    withdrawable: boolean;
  }> {
    const provider = providerOf(input.provider);
    const now = clock();
    let values: Partial<typeof checkouts.$inferInsert>;
    let monthly = 0;

    if (input.subscriptionId) {
      values = { subscriptionId: (await mine(userId, input.subscriptionId)).id };
    } else if (input.plan === 'PRO') {
      const plan = await app.plans.ofUser(userId);
      if (plan === 'TEAM')
        throw conflict('Team에 Pro가 포함되어 있어 따로 구독하지 않아도 됩니다.');
      if (plan === 'PRO') throw conflict('이미 Pro를 쓰고 있습니다.');
      monthly = PRICES.PRO;
      values = { plan: 'PRO', amount: monthly };
    } else {
      const { teamId = '', seats = 1 } = input;
      await mustOwn(userId, teamId);
      if ((await app.plans.ofTeam(teamId)) === 'TEAM') throw conflict('이미 Team인 팀입니다.');
      const members = await membersIn(teamId);
      if (seats < members)
        throw new BillingError(
          400,
          'INVALID',
          `지금 팀 인원(초대 중 포함)이 ${members}명이라 그보다 적게 정할 수 없습니다.`,
        );
      monthly = PRICES.TEAM * seats;
      const pro = await proCredit(userId, now);
      const credit = Math.min(pro.credit, monthly - MIN_AMOUNT);
      values = {
        plan: 'TEAM',
        teamId,
        seats,
        amount: monthly - credit,
        credit,
        creditPaymentId: pro.paymentId,
      };
    }

    await db.delete(checkouts).where(lt(checkouts.createdAt, new Date(+now - CHECKOUT_MS)));
    const [c] = await db
      .insert(checkouts)
      .values({ ...values, userId, provider: provider.id, createdAt: now })
      .returning();
    return {
      id: c!.id,
      start: provider.start({
        customerKey: c!.customerKey,
        returnUrl: `${origin}${PAGE}/return/${c!.id}`,
      }),
      amount: c!.amount,
      credit: c!.credit,
      monthly,
      withdrawable: !(await hasWithdrawn(c!.plan ?? 'FREE', userId, c!.teamId)),
    };
  }

  /** 본인 Pro의 남은 기간 금액. Team 첫 결제에서 뺀다 */
  async function proCredit(userId: string, now: Date) {
    const pro = await liveOf(eq(subscriptions.userId, userId));
    const [last] =
      pro?.status === 'ACTIVE'
        ? await db
            .select()
            .from(payments)
            .where(and(eq(payments.subscriptionId, pro.id), eq(payments.status, 'PAID')))
            .orderBy(desc(payments.periodEnd))
            .limit(1)
        : [];
    if (!pro || !last) return { credit: 0, paymentId: null };
    const left = last.amount - last.refundedAmount;
    return { credit: prorate(left, pro.periodStart, pro.periodEnd, now), paymentId: last.id };
  }

  /** 공제할 돈이 아직 그 Pro에 남아 있는지(그사이 환불했으면 두 번 돌려주게 된다) */
  async function holdCredit(tx: Tx, paymentId: string, credit: number) {
    const [pro] = await tx
      .select({ status: subscriptions.status, left: sql<number>`amount - refunded_amount` })
      .from(subscriptions)
      .innerJoin(payments, eq(payments.subscriptionId, subscriptions.id))
      .where(eq(payments.id, paymentId))
      .for('update');
    if (pro?.status !== 'ACTIVE' || pro.left < credit)
      throw conflict('Pro 구독이 바뀌어 금액이 달라졌습니다. 처음부터 다시 해 주세요.');
  }

  /** 카드 등록을 마치고 돌아왔을 때. 새 구독이면 첫 결제까지 한다 */
  async function confirm(
    userId: string,
    checkoutId: string,
    params: Record<string, string>,
  ): Promise<'active' | 'pending' | 'card' | 'card-late'> {
    const now = clock();
    // 지우면서 가져오므로 새로고침하거나 두 번 보내도 한 번만 진행된다
    const [c] = await db
      .delete(checkouts)
      .where(and(eq(checkouts.id, checkoutId), eq(checkouts.userId, userId)))
      .returning();
    if (!c || +now - +c.createdAt > CHECKOUT_MS)
      throw new BillingError(
        410,
        'EXPIRED',
        '이미 처리했거나 시간이 지난 요청입니다. 구독 화면에서 상태를 확인해 주세요.',
      );
    const provider = providerOf(c.provider);
    const card = await provider
      .confirmCard({ customerKey: c.customerKey, params })
      .catch((e: unknown) => {
        throw e instanceof ProviderError ? new BillingError(402, 'CARD', e.message) : e;
      });

    if (c.subscriptionId) {
      const s = await mine(userId, c.subscriptionId);
      const late = s.status === 'PAST_DUE';
      await setSub(db, s.id, {
        provider: provider.id,
        customerKey: c.customerKey,
        billingKey: vault.seal(card.billingKey, s.id),
        cardLabel: card.cardLabel,
        // 결제가 밀려 있으면 새 카드로 바로 다시 시도한다
        ...(late ? { nextAttemptAt: now } : {}),
      });
      await forget(s);
      if (!late) return 'card';
      await renew(s.id, now);
      const after = await liveOf(eq(subscriptions.id, s.id));
      return after?.status === 'ACTIVE' ? 'card' : 'card-late';
    }

    const plan = c.plan as 'PRO' | 'TEAM';
    const id = randomUUID();
    const periodEnd = nextMonth(now, dayOf(now));
    const common = { plan, payerId: userId, provider: provider.id, seats: c.seats };
    let payment: Payment;
    try {
      payment = await db.transaction(async (tx) => {
        if (c.creditPaymentId) await holdCredit(tx, c.creditPaymentId, c.credit);
        await tx.insert(subscriptions).values({
          ...common,
          id,
          ...(plan === 'PRO' ? { userId } : { teamId: c.teamId }),
          unitPrice: PRICES[plan],
          customerKey: c.customerKey,
          billingKey: vault.seal(card.billingKey, id),
          cardLabel: card.cardLabel,
          anchorDay: dayOf(now),
          periodStart: now,
          periodEnd,
          nextAttemptAt: periodEnd,
        });
        const [p] = await tx
          .insert(payments)
          .values({
            ...common,
            subscriptionId: id,
            kind: 'FIRST',
            orderId: `${id}-1`,
            amount: c.amount,
            credit: c.credit,
            creditPaymentId: c.creditPaymentId,
            periodStart: now,
            periodEnd,
            attemptedAt: now,
          })
          .returning();
        return p!;
      });
    } catch (e) {
      await provider.forget(card.billingKey).catch((err: unknown) => app.log.warn(err));
      // 다른 창에서 먼저 구독한 경우(살아 있는 구독은 하나라는 DB 제약에 걸린다)
      if ((e as { cause?: { code?: string } }).cause?.code !== '23505') throw e;
      throw conflict('이미 구독 중이거나 결제를 확인하고 있습니다.');
    }
    return finish(payment, card.billingKey, c.customerKey);
  }

  // ───────── 청구 ─────────

  async function charge(
    p: Payment,
    billingKey: string | null,
    customerKey: string,
  ): Promise<ChargeResult> {
    if (!billingKey)
      return { status: 'declined', message: '카드 정보를 읽을 수 없어 다시 등록해야 합니다.' };
    const orderName =
      p.plan === 'PRO'
        ? 'ERDHub Pro 1개월'
        : p.kind === 'SEATS'
          ? 'ERDHub Team 인원 추가'
          : `ERDHub Team 1개월 (${p.seats}명)`;
    const result = await providerOf(p.provider)
      .charge({
        billingKey,
        customerKey,
        orderId: p.orderId,
        orderName,
        amount: p.amount,
        idempotencyKey: `${p.orderId}-${p.attempt}`,
      })
      .catch((e: unknown): ChargeResult => ({ status: 'unknown', message: String(e) }));
    if (result.status === 'unknown')
      app.log.warn({ order: p.orderId, message: result.message }, '결제 결과를 확인해야 합니다');
    return result;
  }

  /** 이용자가 기다리는 결제: 청구하고 결과를 바로 알려 준다 */
  async function finish(p: Payment, billingKey: string | null, customerKey: string) {
    const result = await charge(p, billingKey, customerKey);
    await settle(p.id, result);
    if (result.status === 'declined') throw new BillingError(402, 'DECLINED', result.message);
    return result.status === 'paid' ? 'active' : 'pending';
  }

  /** 결제 결과를 한 번만 반영한다. unknown이면 그대로 두고 나중에 조회한다 */
  async function settle(id: string, result: ChargeResult | LookupResult, at = clock()) {
    if (result.status === 'unknown') return;
    const after: After = [];
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
      if (p?.status !== 'PENDING') return;
      if (result.status === 'paid' && result.amount !== p.amount) {
        app.log.error({ order: p.orderId }, '결제 금액이 주문과 다릅니다. 직접 확인해야 합니다');
        return;
      }
      const reason = result.status === 'declined' ? result.message : '결제되지 않았습니다.';
      const [saved] = await tx
        .update(payments)
        .set(
          result.status === 'paid'
            ? {
                status: 'PAID',
                paymentKey: result.paymentKey,
                receiptUrl: result.receiptUrl,
                refundedAmount: result.refunded,
                failReason: '',
                paidAt: at,
              }
            : { status: 'FAILED', failReason: reason },
        )
        .where(eq(payments.id, p.id))
        .returning();

      const [s] = p.subscriptionId
        ? await tx
            .select()
            .from(subscriptions)
            .where(and(eq(subscriptions.id, p.subscriptionId), LIVE))
            .for('update')
        : [];
      if (!s) {
        // 확인하는 사이에 구독이 끝났으면 받지 말아야 할 돈이다
        if (result.status === 'paid')
          after.push(() => refund(p.id, p.amount - result.refunded, '끝난 구독의 결제', null));
        return;
      }
      if (result.status === 'paid') await applyPaid(tx, s, saved!, after);
      else await applyFailed(tx, s, p, result.status, reason, at, after);
    });
    for (const fn of after) await fn();
  }

  /** 결제가 될 때마다 보내는 구매 영수증 */
  const receipt = (s: Sub, p: Payment, text: { message: string; title: string; body: string }) =>
    tell(s.payerId, text.message, {
      tone: 'ok',
      tag: '구매 영수증',
      title: text.title,
      body: `${text.body} 해지는 구독·결제 화면에서 언제든 할 수 있습니다.`,
      payment: p,
      rows: [
        ...(p.credit
          ? ([['공제한 금액', `${won(p.credit)} (Pro 남은 기간)`]] satisfies Notice['rows'])
          : []),
        ['결제일', day(p.paidAt!)],
        ...(s.cardLabel ? ([['결제 카드', `끝자리 ${s.cardLabel}`]] satisfies Notice['rows']) : []),
        ['이용 기간', `${day(p.periodStart)} ~ ${day(p.periodEnd)}`],
        ['다음 결제일', day(p.periodEnd)],
      ],
      // 카드 매출전표는 결제사가 발행한다
      ...(p.receiptUrl ? { action: { label: '카드 영수증 보기', url: p.receiptUrl } } : {}),
    });

  async function applyPaid(tx: Tx, s: Sub, p: Payment, after: After) {
    const name = PLAN_NAME[s.plan];
    if (p.kind === 'FIRST') {
      await setSub(tx, s.id, { status: 'ACTIVE' });
      after.push(() =>
        receipt(s, p, {
          message: `${name} 구독을 시작했습니다.`,
          title: `${name} 구독을 시작했습니다`,
          body: `이제 ${name} 기능을 모두 쓸 수 있습니다. 아래는 첫 결제 영수증입니다.`,
        }),
      );
      if (s.teamId) await includePro(tx, s, s.teamId, after);
    } else if (p.kind === 'SEATS') {
      await setSub(tx, s.id, { seats: p.seats, nextSeats: null });
      after.push(() =>
        receipt(s, p, {
          message: `${name} 인원을 ${p.seats}명으로 늘리고 ${won(p.amount)}을 결제했습니다.`,
          title: `${name} 인원 추가 영수증`,
          body: `인원을 ${p.seats}명으로 늘리고 남은 기간만큼 결제했습니다.`,
        }),
      );
    } else {
      await setSub(tx, s.id, {
        status: 'ACTIVE',
        cycle: s.cycle + 1,
        seats: p.seats,
        nextSeats: null,
        failures: 0,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        nextAttemptAt: p.periodEnd,
      });
      after.push(() =>
        receipt(s, p, {
          message: `${name} 정기 결제 ${won(p.amount)}이 완료되었습니다.`,
          title: `${name} 정기 결제 영수증`,
          body: '등록한 카드로 정기 결제가 완료되었습니다.',
        }),
      );
    }
  }

  async function applyFailed(
    tx: Tx,
    s: Sub,
    p: Payment,
    status: 'declined' | 'none',
    reason: string,
    at: Date,
    after: After,
  ) {
    const name = PLAN_NAME[s.plan];
    if (p.kind === 'FIRST') {
      await setSub(tx, s.id, ended());
      after.push(() => forget(s));
    }
    if (p.kind !== 'RENEWAL') {
      // 거절은 화면에서 바로 보지만, 나중에 조회로 알게 된 것은 알려야 한다
      if (status === 'none')
        after.push(() =>
          tell(s.payerId, `${name} 결제가 되지 않았습니다. 다시 시도해 주세요.`, {
            tone: 'bad',
            tag: '결제 실패',
            title: '결제가 되지 않았습니다',
            payment: p,
          }),
        );
      return;
    }
    if (status === 'none') {
      // 청구가 결제사에 닿지 않았다. 실패로 세지 않고 다시 청구한다
      await setSub(tx, s.id, { nextAttemptAt: at });
      return;
    }
    const wait = RETRY_DAYS[s.failures];
    if (wait === undefined) {
      await setSub(tx, s.id, ended());
      after.push(
        () => forget(s),
        () =>
          tell(
            s.payerId,
            `결제가 계속 실패해 ${name} 구독이 끝났습니다. ERD는 그대로 남아 있습니다.`,
            {
              tone: 'bad',
              tag: '구독 종료',
              title: `${name} 구독이 끝났습니다`,
              payment: p,
              rows: [['실패 이유', reason]],
            },
          ),
      );
      return;
    }
    // 서버가 꺼져 있어 예정일이 지났더라도 잇달아 청구하지 않는다
    const next = Math.max(+addDays(s.periodEnd, wait), +addDays(at, 0.5));
    await setSub(tx, s.id, {
      status: 'PAST_DUE',
      failures: s.failures + 1,
      nextAttemptAt: new Date(next),
    });
    after.push(() =>
      tell(s.payerId, `${name} 정기 결제가 실패했습니다: ${reason} 카드를 확인해 주세요.`, {
        tone: 'bad',
        tag: '결제 실패',
        title: '정기 결제가 되지 않았습니다',
        body: `${name} 정기 결제가 실패했습니다. 카드를 확인해 주세요. 아래 날짜에 다시 결제하며, 그동안 ${name} 기능은 그대로 쓸 수 있습니다.`,
        payment: p,
        rows: [
          ['실패 이유', reason],
          ['다음 결제일', day(new Date(next))],
        ],
        action: { label: '카드 확인하기', url: `${app.opts.webOrigin}${PAGE}` },
      }),
    );
  }

  /** Team이 시작되면: 결제한 사람의 Pro는 끝내고(남은 금액은 이미 뺐다), 팀원의 Pro는 알리기만 한다 */
  async function includePro(tx: Tx, s: Sub, teamId: string, after: After) {
    const pros = await tx
      .select({ sub: subscriptions })
      .from(subscriptions)
      .innerJoin(
        teamMembers,
        and(
          eq(teamMembers.userId, subscriptions.userId),
          eq(teamMembers.teamId, teamId),
          eq(teamMembers.accepted, true),
        ),
      )
      .where(CURRENT);
    for (const { sub } of pros) {
      if (sub.userId === s.payerId) {
        await setSub(tx, sub.id, ended());
        after.push(() => forget(sub));
      } else if (!sub.cancelAtEnd) after.push(() => tellIncluded(sub.userId!));
    }
  }

  const tellIncluded = (userId: string) =>
    tell(userId, '속한 팀의 Team에 Pro가 포함되어 있습니다. 쓰던 Pro 구독은 해지해도 됩니다.', {
      tone: 'info',
      tag: '안내',
      title: 'Pro 구독을 해지해도 됩니다',
    });

  /** 팀에 들어온 사람이 Pro를 따로 내고 있으면 알린다(결제하는 사람이 달라 끊지는 않는다) */
  async function joinedTeam(userId: string, teamId: string) {
    const pro = await liveOf(eq(subscriptions.userId, userId));
    if (pro && !pro.cancelAtEnd && (await app.plans.ofTeam(teamId)) === 'TEAM')
      await tellIncluded(userId);
  }

  /** 예정된 정기 결제 하나(해지를 예약했으면 끝낸다) */
  async function renew(id: string, at: Date) {
    const job = await db.transaction(async (tx) => {
      const [s] = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.id, id), CURRENT, lte(subscriptions.nextAttemptAt, at)))
        .for('update');
      if (!s) return null;
      if (s.cancelAtEnd) {
        await setSub(tx, s.id, ended());
        return { s, p: null };
      }
      // 꺼 둔 결제 모듈이면 기록을 남기지 않고 여기서 멈춘다
      providerOf(s.provider);
      const outage = s.status === 'ACTIVE' && at > addDays(s.periodEnd, OUTAGE_DAYS);
      const periodStart = outage ? at : s.periodEnd;
      const anchorDay = outage ? dayOf(at) : s.anchorDay;
      if (outage) await setSub(tx, s.id, { anchorDay });
      const seats = s.nextSeats ?? s.seats;
      const fields = {
        status: 'PENDING' as const,
        provider: s.provider,
        amount: s.unitPrice * seats,
        seats,
        periodStart,
        periodEnd: nextMonth(periodStart, anchorDay),
        attemptedAt: at,
      };
      const [p] = await tx
        .insert(payments)
        .values({
          ...fields,
          subscriptionId: s.id,
          payerId: s.payerId,
          plan: s.plan,
          kind: 'RENEWAL',
          orderId: `${s.id}-${s.cycle + 1}`,
        })
        // 실패한 주문만 다시 시도한다. 확인 중이거나 이미 결제된 주문은 건드리지 않는다
        .onConflictDoUpdate({
          target: payments.orderId,
          set: { ...fields, attempt: sql`${payments.attempt} + 1` },
          setWhere: eq(payments.status, 'FAILED'),
        })
        .returning();
      return p ? { s, p } : null;
    });
    if (!job) return;
    const { s, p } = job;
    if (p) {
      await settle(p.id, await charge(p, keyOf(s), s.customerKey), at);
      return;
    }
    await forget(s);
    const name = PLAN_NAME[s.plan];
    await tell(s.payerId, `${name} 구독이 끝났습니다. ERD는 그대로 남아 있습니다.`, {
      tone: 'info',
      tag: '구독 종료',
      title: `${name} 구독이 끝났습니다`,
      body: '해지를 예약한 날이 되어 구독이 끝났습니다. ERD는 그대로 남아 있습니다.',
    });
  }

  let running = false;
  /** 1분마다: 확인 중인 결제 조회 → 환불 재시도 → 예정된 정기 결제 */
  async function run(at = clock()): Promise<void> {
    if (running) return;
    running = true;
    const each = async <T>(list: T[], fn: (x: T) => Promise<unknown>) => {
      for (const x of list) {
        // 하나가 실패해도 나머지는 계속
        await fn(x).catch((err: unknown) => app.log.error(err, '청구 작업 오류'));
      }
    };
    try {
      const unsure = await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.status, 'PENDING'),
            lt(payments.attemptedAt, new Date(+at - LOOKUP_AFTER_MS)),
          ),
        );
      await each(unsure, async (p) => {
        const r = await providerOf(p.provider).lookup(p.orderId);
        // 승인이 늦게 끝나는 경우가 있어 조금 지나야 "결제되지 않음"을 믿는다
        if (r.status === 'none' && +at - +p.attemptedAt < TRUST_NONE_MS) return;
        await settle(p.id, r, at);
      });

      const waiting = await db.select().from(refunds).where(eq(refunds.status, 'PENDING'));
      await each(waiting, sendRefund);

      const pending = db
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.subscriptionId, subscriptions.id), eq(payments.status, 'PENDING')));
      const due = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(CURRENT, lte(subscriptions.nextAttemptAt, at), notExists(pending)));
      await each(due, (s) => renew(s.id, at));
    } finally {
      running = false;
    }
  }

  // ───────── 해지·인원 ─────────

  /** 해지: 이미 낸 기간이 끝날 때까지 쓴다. 결제가 밀린 상태면 바로 끝난다 */
  async function cancel(userId: string, id: string) {
    const s = await mine(userId, id);
    await setSub(db, s.id, s.status === 'PAST_DUE' ? ended() : { cancelAtEnd: true });
    if (s.status === 'PAST_DUE') await forget(s);
  }

  async function resume(userId: string, id: string) {
    const s = await mine(userId, id);
    // 해지를 예약하고 소유권을 넘긴 뒤에는 되돌릴 수 없다
    if (s.teamId) await mustOwn(userId, s.teamId);
    await setSub(db, s.id, { cancelAtEnd: false });
  }

  async function seatsChange(userId: string, id: string, seats: number) {
    const s = await mine(userId, id);
    if (s.plan !== 'TEAM') throw notFound('팀 구독이 아닙니다.');
    if (s.status !== 'ACTIVE') throw conflict('밀린 결제를 먼저 처리해 주세요.');
    const members = await membersIn(s.teamId!);
    if (seats < members)
      throw new BillingError(
        400,
        'INVALID',
        `지금 팀 인원(초대 중 포함)이 ${members}명입니다. 먼저 팀원을 정리해 주세요.`,
      );
    const added = Math.max(seats - s.seats, 0);
    const cost = prorate(s.unitPrice * added, s.periodStart, s.periodEnd, clock());
    return { s, cost: cost < MIN_AMOUNT ? 0 : cost };
  }

  /** 인원을 바꾸면 지금 낼 금액과 다음 달부터 낼 금액 */
  async function seatsPreview(userId: string, id: string, seats: number) {
    const { s, cost } = await seatsChange(userId, id, seats);
    return { amount: cost, monthly: s.unitPrice * seats };
  }

  /**
   * 팀 인원 바꾸기. 늘리면 남은 기간만큼 바로 결제하고, 줄이면 다음 결제부터.
   * seen은 화면에서 본 금액으로, 그보다 많이 청구하지 않는다
   */
  async function setSeats(userId: string, id: string, seats: number, seen: number) {
    const { s, cost } = await seatsChange(userId, id, seats);
    if (cost > seen) throw conflict('금액이 바뀌었습니다. 다시 확인해 주세요.');
    if (!cost) {
      await setSub(db, s.id, seats < s.seats ? { nextSeats: seats } : { seats, nextSeats: null });
      return 'active';
    }
    const now = clock();
    const [p] = await db
      .insert(payments)
      .values({
        subscriptionId: s.id,
        payerId: userId,
        plan: 'TEAM',
        kind: 'SEATS',
        provider: s.provider,
        orderId: `${s.id}-s${randomUUID().slice(0, 8)}`,
        amount: cost,
        seats,
        periodStart: now,
        periodEnd: s.periodEnd,
        attemptedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!p) throw conflict('앞선 결제를 확인하는 중입니다. 잠시 뒤에 다시 시도해 주세요.');
    return finish(p, keyOf(s), s.customerKey);
  }

  /** 구독한 인원을 다 써서 더 초대할 수 없으면 안내 문구(관리자가 부여한 Team은 인원 제한이 없다) */
  async function seatsFull(teamId: string): Promise<string | null> {
    const s = await liveOf(and(eq(subscriptions.teamId, teamId), CURRENT)!);
    if (!s || (await app.plans.hasGrant(teamId))) return null;
    const seats = s.nextSeats ?? s.seats;
    return (await membersIn(teamId)) < seats
      ? null
      : `구독한 인원 ${seats}명을 모두 쓰고 있습니다. 팀 소유자가 구독 화면에서 인원을 늘려야 합니다.`;
  }

  // ───────── 환불 ─────────

  /** 환불을 기록하고 바로 보낸다. 결과를 모르면 1분마다 같은 멱등 키로 다시 보낸다 */
  async function refund(paymentId: string, amount: number, reason: string, by: string | null) {
    const r = await db.transaction(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
      if (p?.status !== 'PAID') throw notFound('환불할 수 있는 결제가 아닙니다.');
      const [{ waiting } = { waiting: 0 }] = await tx
        .select({ waiting: sql<number>`coalesce(sum(${refunds.amount}), 0)::int` })
        .from(refunds)
        .where(and(eq(refunds.paymentId, p.id), eq(refunds.status, 'PENDING')));
      const left = p.amount - p.refundedAmount - waiting;
      if (amount > left)
        throw new BillingError(
          400,
          'INVALID',
          `${left.toLocaleString()}원까지 환불할 수 있습니다.`,
        );
      const [row] = await tx
        .insert(refunds)
        .values({ paymentId: p.id, amount, reason, requestedBy: by })
        .returning();
      return row!;
    });
    return sendRefund(r);
  }

  async function sendRefund(
    r: typeof refunds.$inferSelect,
  ): Promise<'DONE' | 'FAILED' | 'PENDING'> {
    const [p] = await db.select().from(payments).where(eq(payments.id, r.paymentId));
    const result = await providerOf(p!.provider)
      .refund({
        paymentKey: p!.paymentKey!,
        amount: r.amount,
        reason: r.reason,
        idempotencyKey: r.id,
      })
      .catch((e: unknown) => ({ status: 'unknown' as const, message: String(e) }));
    if (result.status === 'unknown') {
      app.log.warn({ refund: r.id, message: result.message }, '환불 결과를 확인해야 합니다');
      return 'PENDING';
    }
    const done = result.status === 'done';
    const changed = await db.transaction(async (tx) => {
      const rows = await tx
        .update(refunds)
        .set(done ? { status: 'DONE' } : { status: 'FAILED', failReason: result.message })
        .where(and(eq(refunds.id, r.id), eq(refunds.status, 'PENDING')))
        .returning({ id: refunds.id });
      if (done && rows.length)
        await tx
          .update(payments)
          .set({ refundedAmount: result.refunded })
          .where(eq(payments.id, r.paymentId));
      return rows.length > 0;
    });
    if (!done) app.log.error({ refund: r.id, message: result.message }, '환불이 거절되었습니다');
    else if (changed)
      await tell(p!.payerId, `${won(r.amount)}을 환불했습니다.`, {
        tone: 'ok',
        tag: '환불 완료',
        title: `${won(r.amount)}을 환불했습니다`,
        body: '결제한 카드로 환불했습니다. 카드사에 따라 명세에 보이기까지 며칠 걸릴 수 있습니다.',
        payment: p!,
        rows: [['환불 금액', won(r.amount)]],
      });
    return done ? 'DONE' : 'FAILED';
  }

  /**
   * 화면에서 직접 하는 전액 환불은 요금제마다 한 사람(Team은 한 팀도)에 한 번이다.
   * 환불과 재구독을 되풀이해 공짜로 쓰는 것을 막는다. 그다음부터는 문의를 받아 관리자가 환불한다
   */
  async function hasWithdrawn(plan: Plan, payerId: string | null, teamId: string | null) {
    const [row] = await db
      .select({ id: refunds.id })
      .from(refunds)
      .innerJoin(payments, eq(payments.id, refunds.paymentId))
      .leftJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
      .where(
        and(
          eq(refunds.reason, WITHDRAW_REASON),
          isNull(refunds.requestedBy),
          ne(refunds.status, 'FAILED'),
          eq(payments.plan, plan),
          or(
            payerId ? eq(payments.payerId, payerId) : undefined,
            teamId ? eq(subscriptions.teamId, teamId) : undefined,
          ),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** 첫 결제 뒤 7일 안이면 그 첫 결제(아니면 null) */
  async function withdrawable(s: Sub): Promise<Payment | null> {
    if (s.cycle !== 1 || s.status !== 'ACTIVE') return null;
    const [first] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.subscriptionId, s.id), eq(payments.kind, 'FIRST')));
    if (!first?.paidAt || clock() >= addDays(first.paidAt, WITHDRAW_DAYS)) return null;
    return (await hasWithdrawn(s.plan, s.payerId, s.teamId)) ? null : first;
  }

  /** 청약철회: 바로 끝내고 이 구독으로 낸 돈과 Pro에서 뺐던 금액까지 모두 돌려준다 */
  async function withdraw(userId: string, id: string) {
    const s = await mine(userId, id);
    const first = await withdrawable(s);
    if (!first)
      throw conflict(
        `화면에서 하는 전액 환불은 첫 결제 뒤 ${WITHDRAW_DAYS}일 안에 한 번만 할 수 있습니다. 환불이 필요하면 문의해 주세요.`,
      );
    // 두 번 눌러도 먼저 끝낸 쪽만 환불한다
    const won = await db.transaction(async (tx) => {
      const rows = await tx
        .update(subscriptions)
        .set(ended())
        .where(and(eq(subscriptions.id, s.id), LIVE))
        .returning({ id: subscriptions.id });
      // 이 Pro의 남은 금액을 뺀 Team 결제가 진행 중이면 두 번 돌려주게 된다
      const using = await tx.$count(
        payments,
        and(eq(payments.creditPaymentId, first.id), eq(payments.status, 'PENDING')),
      );
      if (using) throw conflict('Team 결제를 확인하는 중입니다. 잠시 뒤에 다시 시도해 주세요.');
      return rows.length > 0;
    });
    if (!won) return;
    await forget(s);
    const paid = await db
      .select()
      .from(payments)
      .where(and(eq(payments.subscriptionId, s.id), eq(payments.status, 'PAID')));
    const list = paid.map((p) => ({ id: p.id, amount: p.amount - p.refundedAmount }));
    if (first.credit && first.creditPaymentId) {
      const [pro] = await db.select().from(payments).where(eq(payments.id, first.creditPaymentId));
      if (pro)
        list.push({ id: pro.id, amount: Math.min(first.credit, pro.amount - pro.refundedAmount) });
    }
    for (const r of list) if (r.amount > 0) await refund(r.id, r.amount, WITHDRAW_REASON, null);
  }

  // ───────── 탈퇴·팀 삭제 ─────────

  /**
   * 탈퇴·팀 삭제·소유권 이전 전에 해지해야 하면 안내 문구. 해지를 예약했으면 막지 않는다
   * (낸 기간이 남아 있다는 것을 알고 해지한 뒤에만 지우게 한다)
   */
  async function mustCancelFirst(target: Target): Promise<string | null> {
    const s = await liveOf(and(ofTarget(target), eq(subscriptions.cancelAtEnd, false))!);
    return s ? '구독 중입니다. 구독 화면에서 먼저 해지해 주세요.' : null;
  }

  /** 지우기 직전에 카드 정보를 폐기하고 끝낸다 */
  async function endAll(target: Target) {
    const list = await db
      .select()
      .from(subscriptions)
      .where(and(LIVE, ofTarget(target)));
    for (const s of list) {
      await setSub(db, s.id, ended());
      await forget(s);
    }
  }

  // ───────── 조회·웹훅 ─────────

  async function overview(userId: string) {
    const subs = await db
      .select({ s: subscriptions, teamName: teams.name })
      .from(subscriptions)
      .leftJoin(teams, eq(teams.id, subscriptions.teamId))
      .where(and(eq(subscriptions.payerId, userId), LIVE))
      .orderBy(subscriptions.createdAt);
    return {
      providers: providers.map((p) => ({ id: p.id, name: p.name })),
      prices: PRICES,
      plan: await app.plans.ofUser(userId),
      subscriptions: await Promise.all(
        subs.map(async ({ s, teamName }) => ({
          id: s.id,
          plan: s.plan,
          team: s.teamId ? { id: s.teamId, name: teamName ?? '' } : null,
          status: s.status,
          seats: s.seats,
          nextSeats: s.nextSeats,
          monthly: s.unitPrice * (s.nextSeats ?? s.seats),
          periodEnd: s.periodEnd.toISOString(),
          nextAttemptAt: s.nextAttemptAt.toISOString(),
          cancelAtEnd: s.cancelAtEnd,
          cardLabel: s.cardLabel,
          withdrawable: (await withdrawable(s)) !== null,
        })),
      ),
      payments: await paymentsOf(userId),
    };
  }

  async function paymentsOf(userId: string) {
    const rows = await db
      .select()
      .from(payments)
      .where(eq(payments.payerId, userId))
      .orderBy(desc(payments.createdAt))
      .limit(100);
    return rows.map((p) => ({
      id: p.id,
      orderId: p.orderId,
      plan: p.plan,
      kind: p.kind,
      status: p.status,
      amount: p.amount,
      refundedAmount: p.refundedAmount,
      seats: p.seats,
      receiptUrl: p.receiptUrl,
      failReason: p.failReason,
      at: (p.paidAt ?? p.attemptedAt).toISOString(),
    }));
  }

  /** 결제사가 보낸 알림: 어느 주문인지만 보고 실제 상태는 조회한다(대시보드에서 환불한 경우 등) */
  async function webhook(providerId: string, body: unknown) {
    const provider = providers.find((p) => p.id === providerId);
    const orderId = provider?.webhookOrderId(body);
    if (!provider || !orderId) return;
    const [p] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.provider, provider.id)));
    if (!p) return;
    const r = await provider.lookup(orderId);
    if (r.status !== 'paid') return;
    if (p.status === 'PENDING') await settle(p.id, r);
    else if (p.status === 'PAID')
      await db.update(payments).set({ refundedAmount: r.refunded }).where(eq(payments.id, p.id));
  }

  /** 거래 기록은 5년 보관한 뒤 지운다(개인정보처리방침 4번) */
  async function purge() {
    const limit = clock();
    limit.setFullYear(limit.getFullYear() - KEEP_YEARS);
    await db
      .delete(payments)
      .where(and(lt(payments.createdAt, limit), ne(payments.status, 'PENDING')));
  }

  /** 정지한 사람에게는 다음 달부터 청구하지 않는다 */
  async function stopRenewal(payerId: string) {
    await db
      .update(subscriptions)
      .set({ cancelAtEnd: true })
      .where(and(eq(subscriptions.payerId, payerId), LIVE));
  }

  return {
    /** 켜진 결제 모듈이 있는지(없으면 메뉴를 숨긴다) */
    enabled: providers.length > 0,
    checkout,
    confirm,
    cancel,
    resume,
    seatsPreview,
    setSeats,
    seatsFull,
    joinedTeam,
    refund,
    withdraw,
    run,
    webhook,
    overview,
    paymentsOf,
    mustCancelFirst,
    endAll,
    stopRenewal,
    purge,
  };
}

export type Billing = ReturnType<typeof createBilling>;
