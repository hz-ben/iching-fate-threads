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
    settlementMode: text('settlement_mode').default('legacy_fiat').notNull(), // 'legacy_fiat' | 'credits'
    productType: text('product_type').default('natal_blueprint').notNull(), // 'natal_blueprint' | 'timing_almanac'
    paymentProvider: text('payment_provider'), // 'paddle' | 'creem' | 'stripe' | 'demo' | NULL (redeem / credits-only)
    providerCheckoutId: text('provider_checkout_id'),
    providerPaymentId: text('provider_payment_id'),
    stripeSessionId: text('stripe_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    amountCents: integer('amount_cents').notNull(),
    priceCredits: integer('price_credits'),
    paidCreditsUsed: integer('paid_credits_used').default(0).notNull(),
    bonusCreditsUsed: integer('bonus_credits_used').default(0).notNull(),
    topupOrderId: uuid('topup_order_id'),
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
      sql`(${t.settlementMode} = 'credits' AND ${t.paymentProvider} IS NULL) OR (${t.orderSource} = 'purchase' AND ${t.paymentProvider} IN ('paddle', 'creem', 'stripe', 'demo')) OR (${t.orderSource} = 'redeem' AND ${t.paymentProvider} IS NULL)`,
    ),
    index('orders_user_idx').on(t.userId),
    index('orders_user_chart_product_idx').on(t.userId, t.chartId, t.productType),
    index('orders_topup_order_idx').on(t.topupOrderId),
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
    topupOrderIdHint: uuid('topup_order_id_hint'),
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
    orderId: uuid('order_id').references(() => orders.id),
    topupOrderId: uuid('topup_order_id').references(() => topupOrders.id),
    provider: text('provider').notNull(),
    providerRefundId: text('provider_refund_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('payment_refunds_provider_refund_uq').on(t.provider, t.providerRefundId),
    index('payment_refunds_order_idx').on(t.orderId),
    index('payment_refunds_topup_order_idx').on(t.topupOrderId),
    check('payment_refunds_ref_chk', sql`${t.orderId} IS NOT NULL OR ${t.topupOrderId} IS NOT NULL`),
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

/**
 * 11. Credits Accounts (1:1 per user summary & row-level lock anchor).
 */
export const creditAccounts = pgTable('credit_accounts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  paidBalance: integer('paid_balance').default(0).notNull(),
  bonusBalance: integer('bonus_balance').default(0).notNull(),
  lifetimePurchased: integer('lifetime_purchased').default(0).notNull(),
  lifetimeBonus: integer('lifetime_bonus').default(0).notNull(),
  lifetimeSpent: integer('lifetime_spent').default(0).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * 12. Credits Lots (per-grant buckets enabling FEFO expiration & precise refund/chargeback clawback).
 */
export const creditLots = pgTable(
  'credit_lots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    bucket: text('bucket').notNull(), // 'paid' | 'bonus'
    sourceType: text('source_type').notNull(), // 'topup_paid' | 'topup_bonus' | 'signup_bonus' | 'redemption_code' | 'order_refund' | 'ops_adjustment'
    sourceId: text('source_id').notNull(),
    initialCredits: integer('initial_credits').notNull(),
    remainingCredits: integer('remaining_credits').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    expiredAt: timestamp('expired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('credit_lots_user_rem_exp_idx').on(t.userId, t.remainingCredits, t.expiresAt),
    index('credit_lots_source_idx').on(t.sourceType, t.sourceId),
    index('credit_lots_due_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.remainingCredits} > 0 AND ${t.expiresAt} IS NOT NULL`),
    check('credit_lots_bucket_chk', sql`${t.bucket} IN ('paid', 'bonus')`),
    check('credit_lots_initial_pos_chk', sql`${t.initialCredits} > 0`),
    check('credit_lots_remaining_nonneg_chk', sql`${t.remainingCredits} >= 0`),
  ],
);

/**
 * 13. Immutable Append-Only Credits Ledger Entries.
 */
export const creditLedgerEntries = pgTable(
  'credit_ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    idempotencyKey: text('idempotency_key').notNull(),
    entryType: text('entry_type').notNull(),
    deltaPaid: integer('delta_paid').default(0).notNull(),
    deltaBonus: integer('delta_bonus').default(0).notNull(),
    paidBalanceAfter: integer('paid_balance_after').notNull(),
    bonusBalanceAfter: integer('bonus_balance_after').notNull(),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    lotAllocations: jsonb('lot_allocations').$type<
      Array<{ lotId: string; bucket: 'paid' | 'bonus'; amount: number; originalExpiresAt: string | null }> | null
    >(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('credit_ledger_idempotency_uq').on(t.idempotencyKey),
    index('credit_ledger_user_created_idx').on(t.userId, t.createdAt),
  ],
);

/**
 * 14. Fiat Top-up Orders (pack top-ups & direct_shortfall auto-purchase top-ups).
 */
export const topupOrders = pgTable(
  'topup_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    email: text('email').notNull(),
    kind: text('kind').notNull(), // 'pack' | 'direct_shortfall'
    packCode: text('pack_code'),
    paymentProvider: text('payment_provider').notNull(), // 'paddle' | 'creem' | 'stripe' | 'demo'
    providerCheckoutId: text('provider_checkout_id'),
    providerPaymentId: text('provider_payment_id'),
    amountCents: integer('amount_cents').notNull(),
    refundedCents: integer('refunded_cents').default(0).notNull(),
    currency: text('currency').default('usd').notNull(),
    baseCredits: integer('base_credits').notNull(),
    bonusCredits: integer('bonus_credits').default(0).notNull(),
    bonusExpiresInDays: integer('bonus_expires_in_days'),
    paymentStatus: text('payment_status').default('unpaid').notNull(),
    creditStatus: text('credit_status').default('pending').notNull(), // 'pending' | 'credited' | 'dispute_held' | 'partial_clawed_back' | 'clawed_back'
    targetOrderId: uuid('target_order_id'),
    fulfilledOrderId: uuid('fulfilled_order_id'),
    allowExistingBalance: boolean('allow_existing_balance').default(false).notNull(),
    autoPurchaseError: text('auto_purchase_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('topup_orders_provider_checkout_uq')
      .on(t.paymentProvider, t.providerCheckoutId)
      .where(sql`${t.providerCheckoutId} IS NOT NULL`),
    uniqueIndex('topup_orders_provider_payment_uq')
      .on(t.paymentProvider, t.providerPaymentId)
      .where(sql`${t.providerPaymentId} IS NOT NULL`),
    index('topup_orders_user_created_idx').on(t.userId, t.createdAt),
    index('topup_orders_target_order_idx').on(t.targetOrderId),
    check('topup_orders_kind_chk', sql`${t.kind} IN ('pack', 'direct_shortfall')`),
    check(
      'topup_orders_provider_chk',
      sql`${t.paymentProvider} IN ('paddle', 'creem', 'stripe', 'demo')`,
    ),
  ],
);

/**
 * 15. Redemption Code Batches, Codes & Claims.
 */
export const redemptionBatches = pgTable('redemption_batches', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  codeMode: text('code_mode').notNull(), // 'single_use' | 'multi_use'
  creditsAmount: integer('credits_amount').notNull(),
  expiresInDays: integer('expires_in_days'),
  maxClaimsPerUser: integer('max_claims_per_user').default(1).notNull(),
  validFrom: timestamp('valid_from', { withTimezone: true }),
  validUntil: timestamp('valid_until', { withTimezone: true }),
  status: text('status').default('active').notNull(), // 'active' | 'paused' | 'revoked'
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const redemptionCodes = pgTable(
  'redemption_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => redemptionBatches.id),
    codeNormalized: text('code_normalized').notNull(),
    maxRedemptions: integer('max_redemptions').default(1).notNull(),
    redeemedCount: integer('redeemed_count').default(0).notNull(),
    status: text('status').default('active').notNull(), // 'active' | 'exhausted' | 'revoked'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('redemption_codes_code_norm_uq').on(t.codeNormalized),
    index('redemption_codes_batch_idx').on(t.batchId),
  ],
);

export const redemptionClaims = pgTable(
  'redemption_claims',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    codeId: uuid('code_id')
      .notNull()
      .references(() => redemptionCodes.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => redemptionBatches.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    creditsGranted: integer('credits_granted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('redemption_claims_code_user_uq').on(t.codeId, t.userId),
    index('redemption_claims_batch_user_idx').on(t.batchId, t.userId),
  ],
);

/**
 * 16. Signup Bonus Claims (irreversible email_hash retained across account deletion to prevent bonus farming).
 */
export const signupBonusClaims = pgTable('signup_bonus_claims', {
  emailHash: text('email_hash').primaryKey(),
  userId: uuid('user_id'),
  creditsGranted: integer('credits_granted').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * 17. Report Follow-ups (P1-3: Ask Your Dossier — controlled Q&A anchored to delivered report snapshot).
 */
export const reportFollowups = pgTable(
  'report_followups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    userId: uuid('user_id').references(() => users.id),
    questionText: text('question_text').notNull(),
    answerJson: jsonb('answer_json').$type<Record<string, unknown>>(),
    locale: text('locale').default('en').notNull(),
    creditsCharged: integer('credits_charged').default(0).notNull(),
    billingMode: text('billing_mode').default('free_included').notNull(), // 'free_included' | 'credits'
    status: text('status').default('ready').notNull(), // 'pending' | 'ready' | 'failed'
    model: text('model').default('deterministic-template').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('report_followups_order_idx').on(t.orderId, t.createdAt),
    index('report_followups_user_idx').on(t.userId),
    uniqueIndex('report_followups_free_order_uq')
      .on(t.orderId)
      .where(sql`${t.billingMode} = 'free_included' AND ${t.status} IN ('pending', 'ready')`),
    check('report_followups_billing_mode_chk', sql`${t.billingMode} IN ('free_included', 'credits')`),
    check('report_followups_status_chk', sql`${t.status} IN ('pending', 'ready', 'failed')`),
    check('report_followups_credits_nonneg_chk', sql`${t.creditsCharged} >= 0`),
  ],
);

/**
 * 18. Site Contents (Notices, Knowledge Guides, Promotional Showcases).
 */
export const siteContents = pgTable(
  'site_contents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    contentType: text('content_type').notNull(), // 'notice' | 'guide' | 'promo'
    status: text('status').default('draft').notNull(), // 'draft' | 'published' | 'archived'
    category: text('category'),
    titleZh: text('title_zh'),
    titleEn: text('title_en'),
    summaryZh: text('summary_zh'),
    summaryEn: text('summary_en'),
    bodyZh: text('body_zh'),
    bodyEn: text('body_en'),
    coverImageUrl: text('cover_image_url'),
    videoUrl: text('video_url'),
    ctaLabelZh: text('cta_label_zh'),
    ctaLabelEn: text('cta_label_en'),
    ctaUrl: text('cta_url'),
    isPinned: boolean('is_pinned').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    expireAt: timestamp('expire_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('site_contents_slug_uq').on(t.slug),
    index('site_contents_type_status_idx').on(t.contentType, t.status, t.sortOrder),
    check('site_contents_type_chk', sql`${t.contentType} IN ('notice', 'guide', 'promo')`),
    check('site_contents_status_chk', sql`${t.status} IN ('draft', 'published', 'archived')`),
  ],
);
