import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * 0. Core Auth Tables (Users, Multi-provider Identities, Sessions, Email OTP Challenges).
 */
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').unique(),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  role: text('role').default('user').notNull(), // 'user' | 'admin'
  locale: text('locale').default('en').notNull(), // 'en' | 'zh'
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(), // 'email_otp' | 'google' | 'apple'
    providerSubject: text('provider_subject').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('auth_identities_provider_subject_uq').on(t.provider, t.providerSubject)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('auth_sessions_token_hash_uq').on(t.tokenHash),
    index('auth_sessions_user_idx').on(t.userId),
  ],
);

export const emailOtpChallenges = pgTable(
  'email_otp_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: smallint('attempts').default(0).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('email_otp_challenges_email_created_idx').on(t.email, t.createdAt)],
);

/**
 * 1. Immutable per-submission birth chart record (user inputs strictly isolated per row;
 *    cache reuse is keyed by `chart_fingerprint`).
 */
export const baziCharts = pgTable(
  'bazi_charts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id),
    profileId: uuid('profile_id'),
    visitorTokenHash: text('visitor_token_hash').notNull(),
    chartFingerprint: text('chart_fingerprint').notNull(),
    inputSnapshot: jsonb('input_snapshot').$type<Record<string, unknown> | null>(),
    basisSnapshot: jsonb('basis_snapshot').$type<Record<string, unknown> | null>(),
    chartSnapshot: jsonb('chart_snapshot').$type<Record<string, unknown>>().notNull(),
    evidenceSnapshot: jsonb('evidence_snapshot').$type<Record<string, unknown>>().notNull(),
    sellability: text('sellability').notNull(),
    rulesetVersion: text('ruleset_version').notNull(),
    libVersions: jsonb('lib_versions').$type<Record<string, string>>().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('bazi_charts_fingerprint_idx').on(t.chartFingerprint),
    index('bazi_charts_visitor_idx').on(t.visitorTokenHash),
    index('bazi_charts_user_idx').on(t.userId),
    index('bazi_charts_profile_idx').on(t.profileId),
  ],
);

/**
 * 1b. Person Profiles (lean v1 baseline: links a person to their latest birth chart).
 */
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id),
    label: text('label').notNull(),
    relationType: text('relation_type').default('self').notNull(), // 'self' | 'partner' | 'family' | 'friend'
    gender: text('gender'), // 'male' | 'female' | 'unspecified' | null
    isPrimary: boolean('is_primary').default(false).notNull(),
    latestChartId: uuid('latest_chart_id').references(() => baziCharts.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('profiles_owner_idx').on(t.ownerUserId),
    uniqueIndex('profiles_owner_primary_uq')
      .on(t.ownerUserId)
      .where(sql`${t.isPrimary} = true AND ${t.deletedAt} IS NULL`),
  ],
);

/**
 * 2. Versioned Free Profile & Sample Chapter cache (contains zero PII).
 */
export const freeProfiles = pgTable(
  'free_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    chartFingerprint: text('chart_fingerprint').notNull(),
    promptVersion: text('prompt_version').notNull(),
    profileContent: jsonb('profile_content').$type<Record<string, unknown>>().notNull(),
    sampleChapter: jsonb('sample_chapter').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('free_profiles_fp_ver_uq').on(t.chartFingerprint, t.promptVersion),
  ],
);

/**
 * 3. Orders (locks `free_profile_id` seen prior to checkout, splits payment vs entitlement vs deletion).
 */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id),
    chartId: uuid('chart_id')
      .notNull()
      .references(() => baziCharts.id),
    freeProfileId: uuid('free_profile_id')
      .notNull()
      .references(() => freeProfiles.id),
    email: text('email').notNull(),
    orderSessionHash: text('order_session_hash').notNull(),
    orderSource: text('order_source').default('purchase').notNull(), // 'purchase' | 'redeem'
    productType: text('product_type').default('natal_blueprint').notNull(), // 'natal_blueprint' | 'timing_almanac'
    paymentProvider: text('payment_provider'), // 'paddle' | 'creem' | 'stripe' | 'demo' | NULL (redeem)
    providerCheckoutId: text('provider_checkout_id'),
    providerPaymentId: text('provider_payment_id'),
    stripeSessionId: text('stripe_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    amountCents: integer('amount_cents').notNull(),
    refundedCents: integer('refunded_cents').default(0).notNull(),
    currency: text('currency').default('usd').notNull(),
    paymentStatus: text('payment_status').default('unpaid').notNull(),
    entitlementStatus: text('entitlement_status').default('inactive').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    attribution: jsonb('attribution').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('orders_stripe_session_uq').on(t.stripeSessionId),
    uniqueIndex('orders_stripe_pi_uq').on(t.stripePaymentIntentId),
    uniqueIndex('orders_provider_checkout_uq')
      .on(t.paymentProvider, t.providerCheckoutId)
      .where(sql`${t.providerCheckoutId} IS NOT NULL`),
    uniqueIndex('orders_provider_payment_uq')
      .on(t.paymentProvider, t.providerPaymentId)
      .where(sql`${t.providerPaymentId} IS NOT NULL`),
    check(
      'orders_source_provider_chk',
      sql`(${t.orderSource} = 'purchase' AND ${t.paymentProvider} IN ('paddle', 'creem', 'stripe', 'demo')) OR (${t.orderSource} = 'redeem' AND ${t.paymentProvider} IS NULL)`,
    ),
    index('orders_user_idx').on(t.userId),
    index('orders_user_chart_product_idx').on(t.userId, t.chartId, t.productType),
  ],
);

/**
 * 4. Paid Report Generation Jobs (Fencing Token `lease_epoch` + section checkpoints).
 */
export const reportJobs = pgTable(
  'report_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    status: text('status').default('pending').notNull(),
    leaseOwner: text('lease_owner'),
    leaseEpoch: bigint('lease_epoch', { mode: 'number' }).default(0).notNull(),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    attemptCount: integer('attempt_count').default(0).notNull(),
    sectionCheckpoints: jsonb('section_checkpoints').$type<Record<string, unknown>>().default({}).notNull(),
    reportContent: jsonb('report_content').$type<Record<string, unknown> | null>(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('report_jobs_order_uq').on(t.orderId)],
);

/**
 * 5. Bearer Access Tokens (browser vs email channel, stored as SHA-256 hash).
 */
export const reportAccessTokens = pgTable(
  'report_access_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    tokenHash: text('token_hash').notNull(),
    channel: text('channel').notNull(), // 'browser' | 'email'
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastAccessedAt: timestamp('last_accessed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('report_access_tokens_hash_uq').on(t.tokenHash)],
);

/**
 * 6. Email Delivery Logs & Atomic Claim Lock (`status='sending'` + `claim_expires_at`).
 */
export const emailDeliveries = pgTable('email_deliveries', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id),
  kind: text('kind').notNull(), // 'report_ready' | 'magic_recovery'
  toEmail: text('to_email').notNull(),
  status: text('status').default('pending').notNull(), // pending | sending | sent | bounced | failed | cancelled
  claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
  providerMessageId: text('provider_message_id'),
  attemptCount: integer('attempt_count').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * 7. I Ching Casting & Reading Sessions (persisted immediately upon session creation).
 */
export const ichingReadings = pgTable(
  'iching_readings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id),
    visitorTokenHash: text('visitor_token_hash').notNull(),
    idempotencyKey: text('idempotency_key'),
    questionText: text('question_text'),
    status: text('status').default('casting').notNull(), // casting | casted | interpreting | ready | failed
    revealedCount: smallint('revealed_count').default(0).notNull(),
    rawLines: jsonb('raw_lines').$type<number[]>().notNull(),
    castSnapshot: jsonb('cast_snapshot').$type<Record<string, unknown> | null>(),
    interpretation: jsonb('interpretation').$type<Record<string, unknown> | null>(),
    rulesetVersion: text('ruleset_version').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('iching_readings_user_idx').on(t.userId),
    index('iching_readings_visitor_idx').on(t.visitorTokenHash),
    uniqueIndex('iching_readings_user_idemp_uq')
      .on(t.userId, t.idempotencyKey)
      .where(sql`${t.userId} IS NOT NULL AND ${t.idempotencyKey} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex('iching_readings_visitor_idemp_uq')
      .on(t.visitorTokenHash, t.idempotencyKey)
      .where(sql`${t.userId} IS NULL AND ${t.idempotencyKey} IS NOT NULL AND ${t.deletedAt} IS NULL`),
  ],
);

/**
 * 8. Stripe Webhook Event Deduplication & Out-of-Order Retry Queue.
 */
export const stripeEvents = pgTable('stripe_events', {
  eventId: text('event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  status: text('status').default('processed').notNull(), // processed | unmatched_retry | ignored
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * 8b. Multi-provider Payment Webhook Events & Unmatched Out-of-Order Retry Queue.
 */
export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    provider: text('provider').notNull(), // 'paddle' | 'creem' | 'stripe' | 'demo'
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    providerPaymentId: text('provider_payment_id'),
    orderIdHint: uuid('order_id_hint'),
    status: text('status').default('processed').notNull(), // processed | unmatched_retry | ignored | needs_review | dead_letter
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.eventId] }),
    index('payment_webhook_events_provider_status_idx').on(t.provider, t.status),
    index('payment_webhook_events_provider_pid_idx').on(t.provider, t.providerPaymentId),
  ],
);

/**
 * 8c. Confirmed Per-Refund Ledger (prevents partial refund double-counting & monotonic rollback).
 */
export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    provider: text('provider').notNull(),
    providerRefundId: text('provider_refund_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('payment_refunds_provider_refund_uq').on(t.provider, t.providerRefundId),
    index('payment_refunds_order_idx').on(t.orderId),
  ],
);

/**
 * 9. Per-call LLM Cost Accounting (includes failures and validator rejections).
 */
export const llmCallLogs = pgTable(
  'llm_call_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    refType: text('ref_type').notNull(), // 'free' | 'paid' | 'iching'
    refId: text('ref_id').notNull(),
    section: text('section').notNull(),
    model: text('model').notNull(),
    promptTokens: integer('prompt_tokens').default(0).notNull(),
    completionTokens: integer('completion_tokens').default(0).notNull(),
    costMicros: integer('cost_micros').default(0).notNull(),
    status: text('status').notNull(), // 'ok' | 'error' | 'val_failed' | 'fallback'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('llm_call_logs_ref_created_idx').on(t.refType, t.createdAt)],
);

/**
 * 10. Non-PII Commercial Funnel & Retention Analytics.
 */
export const analyticsEvents = pgTable(
  'analytics_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventName: text('event_name').notNull(),
    visitorAnonId: text('visitor_anon_id').notNull(),
    chartId: uuid('chart_id'),
    properties: jsonb('properties').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('analytics_events_name_created_idx').on(t.eventName, t.createdAt)],
);
