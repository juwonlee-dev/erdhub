import { and, desc, eq, gte, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { payments, refunds, subscriptions, users } from '../db/schema.js';
import { addDays } from './period.js';

const MONTHS = 12;
const DAYS = 30;
const RECENT = 100;
/** 이보다 오래 결과를 모르는 결제는 사람이 봐야 한다(보통은 몇 분 안에 조회로 끝난다) */
const STUCK_MS = 30 * 60_000;

/** 관리자 매출 화면: 지금 구독, 달별·일별 매출(한국 시간), 확인할 것, 최근 결제 */
export async function salesOf(db: Db, now: Date) {
  const at = now.toISOString();
  const [active] = await db.execute<{
    pro: number;
    team: number;
    seats: number;
    monthly: number;
    past_due: number;
    cancelling: number;
  }>(sql`
    select
      count(*) filter (where plan = 'PRO')::int as pro,
      count(*) filter (where plan = 'TEAM')::int as team,
      coalesce(sum(seats) filter (where plan = 'TEAM'), 0)::int as seats,
      coalesce(sum(unit_price * coalesce(next_seats, seats)) filter (where not cancel_at_end), 0)::float8 as monthly,
      count(*) filter (where status = 'PAST_DUE')::int as past_due,
      count(*) filter (where cancel_at_end)::int as cancelling
    from ${subscriptions} where status in ('ACTIVE', 'PAST_DUE')`);

  // 환불은 환불한 달이 아니라 그 돈을 결제한 달에서 뺀다
  const months = await db.execute<{
    month: string;
    count: number;
    paid: number;
    refunded: number;
    pro: number;
    team: number;
    started: number;
    ended: number;
  }>(sql`
    with months as (
      select generate_series(
        date_trunc('month', ${at}::timestamptz at time zone 'Asia/Seoul') - make_interval(months => ${MONTHS - 1}),
        date_trunc('month', ${at}::timestamptz at time zone 'Asia/Seoul'),
        '1 month') as month
    )
    select to_char(m.month, 'YYYY-MM') as month,
      count(p.id)::int as count,
      coalesce(sum(p.amount), 0)::float8 as paid,
      coalesce(sum(p.refunded_amount), 0)::float8 as refunded,
      coalesce(sum(p.amount - p.refunded_amount) filter (where p.plan = 'PRO'), 0)::float8 as pro,
      coalesce(sum(p.amount - p.refunded_amount) filter (where p.plan = 'TEAM'), 0)::float8 as team,
      count(p.id) filter (where p.kind = 'FIRST')::int as started,
      -- 첫 결제가 실패해 시작하지 못한 구독은 세지 않는다
      (select count(*)::int from ${subscriptions} s
        where date_trunc('month', s.ended_at at time zone 'Asia/Seoul') = m.month
          and exists (select 1 from ${payments} f
            where f.subscription_id = s.id and f.kind = 'FIRST' and f.status = 'PAID')) as ended
    from months m
    left join ${payments} p on p.status = 'PAID'
      and date_trunc('month', p.paid_at at time zone 'Asia/Seoul') = m.month
    group by m.month order by m.month`);

  const days = await db.execute<{ day: string; net: number }>(sql`
    with days as (
      select generate_series(
        date_trunc('day', ${at}::timestamptz at time zone 'Asia/Seoul') - make_interval(days => ${DAYS - 1}),
        date_trunc('day', ${at}::timestamptz at time zone 'Asia/Seoul'),
        '1 day') as day
    )
    select to_char(d.day, 'YYYY-MM-DD') as day,
      coalesce(sum(p.amount - p.refunded_amount), 0)::float8 as net
    from days d
    left join ${payments} p on p.status = 'PAID'
      and date_trunc('day', p.paid_at at time zone 'Asia/Seoul') = d.day
    group by d.day order by d.day`);

  const row = {
    id: payments.id,
    orderId: payments.orderId,
    plan: payments.plan,
    kind: payments.kind,
    status: payments.status,
    amount: payments.amount,
    refundedAmount: payments.refundedAmount,
    seats: payments.seats,
    receiptUrl: payments.receiptUrl,
    failReason: payments.failReason,
    at: sql<string>`coalesce(${payments.paidAt}, ${payments.attemptedAt})`,
    payerId: payments.payerId,
    /** 탈퇴했으면 null */
    payer: users.name,
  };
  type Row = { at: string };
  const view = <T extends Row>(r: T) => ({ ...r, at: new Date(r.at).toISOString() });

  const recent = await db
    .select(row)
    .from(payments)
    .leftJoin(users, eq(users.id, payments.payerId))
    .orderBy(desc(sql`coalesce(${payments.paidAt}, ${payments.attemptedAt})`))
    .limit(RECENT);
  const stuck = await db
    .select(row)
    .from(payments)
    .leftJoin(users, eq(users.id, payments.payerId))
    .where(and(eq(payments.status, 'PENDING'), lt(payments.attemptedAt, new Date(+now - STUCK_MS))))
    .orderBy(payments.attemptedAt)
    .limit(RECENT);
  // 거절된 환불은 나중에 다시 환불했으면(남은 금액이 모자라면) 빼고 보여 준다
  const badRefunds = await db
    .select({
      id: refunds.id,
      orderId: payments.orderId,
      amount: refunds.amount,
      reason: refunds.reason,
      status: refunds.status,
      failReason: refunds.failReason,
      at: refunds.createdAt,
      payerId: payments.payerId,
      payer: users.name,
    })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .leftJoin(users, eq(users.id, payments.payerId))
    .where(
      and(
        ne(refunds.status, 'DONE'),
        or(
          eq(refunds.status, 'PENDING'),
          and(
            gte(refunds.createdAt, addDays(now, -90)),
            sql`${payments.amount} - ${payments.refundedAmount} >= ${refunds.amount}`,
          ),
        ),
      ),
    )
    .orderBy(desc(refunds.createdAt))
    .limit(RECENT);

  const { past_due: pastDue, ...counts } = active!;
  return {
    active: { ...counts, pastDue },
    months: [...months],
    days: [...days],
    stuck: stuck.map(view),
    refunds: badRefunds.map((r) => ({ ...r, at: r.at.toISOString() })),
    recent: recent.map(view),
  };
}
