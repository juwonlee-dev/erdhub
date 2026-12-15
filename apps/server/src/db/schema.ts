import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const WHEEL_MODES = ['SCROLL', 'ZOOM'] as const;
export type WheelMode = (typeof WHEEL_MODES)[number];

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 공개 프로필 주소 /u/:publicId. 소문자 */
    publicId: text('public_id').notNull().unique(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    about: text('about').notNull().default(''),
    /** Google 프로필 사진 URL(로그인할 때마다 갱신) */
    avatarUrl: text('avatar_url'),
    wheelMode: text('wheel_mode', { enum: WHEEL_MODES }).notNull().default('SCROLL'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** 관리자가 정지한 시각(정지 중이면 로그인·API 사용 불가) */
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspendReason: text('suspend_reason').notNull().default(''),
  },
  (t) => [check('wheel_mode_check', sql`${t.wheelMode} in ('SCROLL', 'ZOOM')`)],
);

/** 로그인 수단. 지금은 google뿐이지만 다른 제공자를 붙일 수 있게 분리 */
export const userIdentities = pgTable(
  'user_identities',
  {
    provider: text('provider').notNull(),
    subject: text('subject').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] }), index().on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** 쿠키 토큰의 SHA-256(hex). 토큰 원문은 저장하지 않는다 */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    /** 마지막으로 쓴 시각(관리자 기기 목록용, 5분 단위로 갱신) */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.userId), index().on(t.expiresAt)],
);

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength),
  fromDriver: (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength),
});

/** 일반 액세스: 초대된 사람만 / 링크가 있는 사람 / 라이브러리 공개(팀 접근은 diagrams.team_id) */
export const GENERAL_ACCESS = ['RESTRICTED', 'LINK', 'PUBLIC'] as const;
export type GeneralAccess = (typeof GENERAL_ACCESS)[number];
/** 공유받은 사람의 역할(소유자는 diagrams.owner_id) */
export const SHARE_ROLES = ['VIEWER', 'COMMENTER', 'EDITOR'] as const;
export type ShareRole = (typeof SHARE_ROLES)[number];

// ───────── 팀 ─────────

export const TEAM_ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /** 팀 홈페이지(http/https만) */
  url: text('url').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 팀원과 초대(accepted=false). 소유자는 팀마다 정확히 한 명 */
export const teamMembers = pgTable(
  'team_members',
  {
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: TEAM_ROLES }).notNull(),
    accepted: boolean('accepted').notNull().default(false),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index().on(t.userId),
    check('team_role_check', sql`${t.role} in ('OWNER', 'ADMIN', 'MEMBER')`),
  ],
);

export const diagrams = pgTable(
  'diagrams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    generalAccess: text('general_access', { enum: GENERAL_ACCESS }).notNull().default('RESTRICTED'),
    /** 링크 접근 시 역할(VIEWER/COMMENTER). PUBLIC은 항상 VIEWER */
    generalRole: text('general_role', { enum: SHARE_ROLES }).notNull().default('VIEWER'),
    /** 팀 ERD면 팀 id. 팀이 지워지면 개인 ERD로 돌아간다 */
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    /** 팀원(관리자 제외)의 역할. 팀 소유자·관리자는 최소 편집자 */
    teamRole: text('team_role', { enum: SHARE_ROLES }).notNull().default('EDITOR'),
    /** 문서를 저장할 때 Y.Doc에서 갱신(목록·검색용) */
    entityCount: integer('entity_count').notNull().default(0),
    /** 다른 사람이 연 횟수(라이브러리 인기순) */
    viewCount: integer('view_count').notNull().default(0),
    /** 저장된 문서 크기(바이트, 관리자 화면·용량 확인용) */
    docSize: integer('doc_size').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.ownerId, t.updatedAt),
    index().on(t.teamId),
    index().on(t.generalAccess, t.viewCount),
    check('team_role_check', sql`${t.teamRole} in ('VIEWER', 'COMMENTER', 'EDITOR')`),
    check('general_access_check', sql`${t.generalAccess} in ('RESTRICTED', 'LINK', 'PUBLIC')`),
    check('general_role_check', sql`${t.generalRole} in ('VIEWER', 'COMMENTER')`),
  ],
);

export const diagramShares = pgTable(
  'diagram_shares',
  {
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: SHARE_ROLES }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.diagramId, t.userId] }),
    index().on(t.userId),
    check('share_role_check', sql`${t.role} in ('VIEWER', 'COMMENTER', 'EDITOR')`),
  ],
);

/** Yjs 문서 전체 상태(업데이트를 합친 것) */
export const diagramDocs = pgTable('diagram_docs', {
  diagramId: uuid('diagram_id')
    .primaryKey()
    .references(() => diagrams.id, { onDelete: 'cascade' }),
  state: bytea('state').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 목록 카드에 보이는 미리보기(편집기가 PNG로 만들어 올린다) */
export const diagramThumbnails = pgTable('diagram_thumbnails', {
  diagramId: uuid('diagram_id')
    .primaryKey()
    .references(() => diagrams.id, { onDelete: 'cascade' }),
  image: bytea('image').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const SNAPSHOT_KINDS = ['MANUAL', 'AUTO'] as const;

/** 스냅샷(사용자가 만든 것)과 자동 체크포인트(저장 중 주기적으로). 문서 상태를 통째로 보관 */
export const diagramSnapshots = pgTable(
  'diagram_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: SNAPSHOT_KINDS }).notNull(),
    name: text('name').notNull().default(''),
    state: bytea('state').notNull(),
    entityCount: integer('entity_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** 자동 버전: 직전 버전 이후 고친 사람들(버전 기록에 표시) */
    editors: uuid('editors')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.diagramId, t.kind, t.createdAt),
    check('snapshot_kind_check', sql`${t.kind} in ('MANUAL', 'AUTO')`),
  ],
);

// ───────── 알림 ─────────

export const NOTIFICATION_KINDS = [
  'TEAM_INVITE',
  'TEAM_DECLINED',
  'TEAM_REMOVED',
  'TEAM_LEFT',
  'TEAM_DELETED',
  'MENTION',
  'REPLY',
  'DIAGRAM_SHARED',
  'DIAGRAM_ROLE_CHANGED',
  'BILLING',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** 앱 내 알림(이메일 없음). 문구는 보낼 때 만들어 둔다 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFICATION_KINDS }).notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    // 팀이 지워져도 "팀이 삭제됨" 알림은 남긴다
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    diagramId: uuid('diagram_id').references(() => diagrams.id, { onDelete: 'cascade' }),
    message: text('message').notNull(),
    /** 누르면 갈 주소(같은 사이트 경로) */
    link: text('link').notNull().default(''),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

// ───────── 댓글·채팅 ─────────

/** 댓글을 붙이는 대상. diagram이면 ERD 전체(targetId = ''). column은 'entityId:columnId' */
export const COMMENT_TARGETS = [
  'diagram',
  'entity',
  'column',
  'relation',
  'memo',
  'connector',
] as const;
export type CommentTarget = (typeof COMMENT_TARGETS)[number];

export const commentThreads = pgTable(
  'comment_threads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    targetType: text('target_type', { enum: COMMENT_TARGETS }).notNull(),
    targetId: text('target_id').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.diagramId, t.createdAt)],
);

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => commentThreads.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    mentions: uuid('mentions')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [index().on(t.threadId, t.createdAt)],
);

/** ERD 채팅(가벼운 대화). 댓글과 달리 대상이 없다 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.diagramId, t.createdAt)],
);

/** 사용자가 ERD 채팅을 마지막으로 읽은 시각(읽지 않은 수 배지). 기기가 달라도 같다 */
export const chatReads = pgTable(
  'chat_reads',
  {
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.diagramId, t.userId] })],
);

export const REPORT_REASONS = ['SPAM', 'ABUSE', 'COPYRIGHT', 'PRIVACY', 'OTHER'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const;

/** 공개 ERD 신고 */
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    diagramId: uuid('diagram_id')
      .notNull()
      .references(() => diagrams.id, { onDelete: 'cascade' }),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: REPORT_REASONS }).notNull(),
    detail: text('detail').notNull().default(''),
    status: text('status', { enum: REPORT_STATUSES }).notNull().default('OPEN'),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.status, t.createdAt),
    index().on(t.diagramId),
    check(
      'report_reason_check',
      sql`${t.reason} in ('SPAM', 'ABUSE', 'COPYRIGHT', 'PRIVACY', 'OTHER')`,
    ),
    check('report_status_check', sql`${t.status} in ('OPEN', 'RESOLVED', 'DISMISSED')`),
  ],
);

/** 서비스 설정(점검 모드 등). key 하나에 JSON 값 */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 관리자가 한 일 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    detail: jsonb('detail').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.createdAt)],
);

/* ───────── 요금제 ───────── */

/** 낮은 것부터 */
export const PLANS = ['FREE', 'PRO', 'TEAM'] as const;
export type Plan = (typeof PLANS)[number];

/** 관리자가 무상으로 준 요금제. 사람에게는 PRO, 팀에는 TEAM을 하나씩만 */
export const planGrants = pgTable(
  'plan_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id')
      .unique()
      .references(() => teams.id, { onDelete: 'cascade' }),
    plan: text('plan', { enum: PLANS }).notNull(),
    /** null이면 무기한 */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    note: text('note').notNull().default(''),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'plan_grant_target_check',
      sql`(${t.userId} is not null and ${t.teamId} is null and ${t.plan} = 'PRO')
        or (${t.userId} is null and ${t.teamId} is not null and ${t.plan} = 'TEAM')`,
    ),
  ],
);

/** PENDING: 첫 결제 확인 중, PAST_DUE: 정기 결제 실패로 다시 시도하는 중(요금제는 유지) */
export const SUBSCRIPTION_STATUSES = ['PENDING', 'ACTIVE', 'PAST_DUE', 'ENDED'] as const;

/** 구독. PRO는 사람(user_id), TEAM은 팀(team_id)에 붙고 돈은 payer가 낸다 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    plan: text('plan', { enum: PLANS }).notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    payerId: uuid('payer_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status', { enum: SUBSCRIPTION_STATUSES }).notNull().default('PENDING'),
    /** 1인당 월 금액(부가세 포함). 가입할 때 값으로 고정해 가격을 올려도 동의 없이 바뀌지 않는다 */
    unitPrice: integer('unit_price').notNull(),
    seats: integer('seats').notNull().default(1),
    /** 다음 결제부터 바뀔 인원(줄일 때) */
    nextSeats: integer('next_seats'),
    /** 결제 모듈 id */
    provider: text('provider').notNull(),
    customerKey: text('customer_key').notNull(),
    /** 암호화한 빌링키. 끝나면 지운다 */
    billingKey: text('billing_key'),
    /** 카드 끝자리(화면 표시용) */
    cardLabel: text('card_label').notNull().default(''),
    /** 지금까지 결제한 기간 수. 주문번호에 쓴다 */
    cycle: integer('cycle').notNull().default(1),
    /** 매달 결제하는 날(한국 시간) */
    anchorDay: integer('anchor_day').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    /** 다음에 청구(또는 종료)할 시각 */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    /** 이번 정기 결제에서 실패한 횟수 */
    failures: integer('failures').notNull().default(0),
    cancelAtEnd: boolean('cancel_at_end').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    // 한 사람·한 팀에 살아 있는 구독은 하나
    uniqueIndex('subscriptions_user_live')
      .on(t.userId)
      .where(sql`status <> 'ENDED'`),
    uniqueIndex('subscriptions_team_live')
      .on(t.teamId)
      .where(sql`status <> 'ENDED'`),
    index().on(t.payerId),
    check(
      'subscription_target_check',
      sql`(${t.plan} = 'PRO' and ${t.userId} is not null and ${t.teamId} is null)
        or (${t.plan} = 'TEAM' and ${t.teamId} is not null and ${t.userId} is null)`,
    ),
  ],
);

/** 카드 등록을 시작하고 돌아오기를 기다리는 것. 확정할 때 지워서 한 번만 쓴다 */
export const checkouts = pgTable('checkouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  customerKey: uuid('customer_key').notNull().defaultRandom(),
  /** 있으면 카드 바꾸기, 없으면 새 구독 */
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id, {
    onDelete: 'cascade',
  }),
  plan: text('plan', { enum: PLANS }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
  seats: integer('seats').notNull().default(1),
  /** 화면에 보여 준 금액. 그대로 청구한다 */
  amount: integer('amount').notNull().default(0),
  credit: integer('credit').notNull().default(0),
  creditPaymentId: uuid('credit_payment_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** FIRST: 첫 결제, RENEWAL: 정기 결제, SEATS: 인원 추가 */
export const PAYMENT_KINDS = ['FIRST', 'RENEWAL', 'SEATS'] as const;

/** 결제 기록. 탈퇴·팀 삭제 뒤에도 거래 기록으로 남는다(사람·팀과의 연결은 끊긴다) */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    payerId: uuid('payer_id').references(() => users.id, { onDelete: 'set null' }),
    plan: text('plan', { enum: PLANS }).notNull(),
    kind: text('kind', { enum: PAYMENT_KINDS }).notNull(),
    status: text('status', { enum: ['PENDING', 'PAID', 'FAILED'] })
      .notNull()
      .default('PENDING'),
    provider: text('provider').notNull(),
    /** 구독 + 기간으로 정해져 같은 달을 두 번 청구할 수 없다 */
    orderId: text('order_id').notNull().unique(),
    amount: integer('amount').notNull(),
    refundedAmount: integer('refunded_amount').notNull().default(0),
    /** Pro의 남은 금액을 뺀 만큼과, 그 돈이 들어 있는 결제(청약철회 때 함께 돌려준다) */
    credit: integer('credit').notNull().default(0),
    creditPaymentId: uuid('credit_payment_id'),
    seats: integer('seats').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    attempt: integer('attempt').notNull().default(1),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull(),
    paymentKey: text('payment_key'),
    receiptUrl: text('receipt_url'),
    failReason: text('fail_reason').notNull().default(''),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 구독 하나에서 확인 중인 결제는 하나
    uniqueIndex('payments_one_pending')
      .on(t.subscriptionId)
      .where(sql`status = 'PENDING'`),
    index().on(t.payerId, t.createdAt),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    /** 결제사에 보내는 멱등 키로도 쓴다 */
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    amount: integer('amount').notNull(),
    reason: text('reason').notNull(),
    status: text('status', { enum: ['PENDING', 'DONE', 'FAILED'] })
      .notNull()
      .default('PENDING'),
    failReason: text('fail_reason').notNull().default(''),
    /** 처리한 관리자(본인 청약철회·자동 환불이면 null) */
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.paymentId)],
);

/** 한도에 걸린 횟수(날짜별 합계). 누구인지는 남기지 않는다 */
export const planLimitHits = pgTable(
  'plan_limit_hits',
  {
    day: date('day')
      .notNull()
      .default(sql`current_date`),
    plan: text('plan', { enum: PLANS }).notNull(),
    limitKey: text('limit_key').notNull(),
    hits: integer('hits').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.day, t.plan, t.limitKey] })],
);

/* ───────── AI 연결(MCP) ───────── */

/** 개인 액세스 토큰. 원문은 발급할 때 한 번만 보여 주고 SHA-256만 저장한다 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** null이면 무제한(폐기할 때까지) */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index().on(t.userId)],
);

/** 동적 등록(RFC 7591)한 공개 클라이언트(비밀값 없음, PKCE 필수) */
export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 인가 코드(10분, 한 번만 사용) */
export const oauthCodes = pgTable('oauth_codes', {
  codeHash: text('code_hash').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  resource: text('resource'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/**
 * 사용자가 허락한 앱의 토큰 한 벌(액세스 1시간 + 리프레시 30일).
 * 갱신할 때마다 두 토큰을 새로 바꾼다. 한 사용자·앱에 여러 벌이 있을 수 있다(기기마다 로그인)
 */
export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessHash: text('access_hash').notNull().unique(),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
    refreshHash: text('refresh_hash').notNull().unique(),
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index().on(t.userId), index().on(t.refreshExpiresAt)],
);
