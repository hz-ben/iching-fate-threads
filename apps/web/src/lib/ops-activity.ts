import { timingSafeEqual } from 'node:crypto';
import { and, desc, gte, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { getDb, getDbDriverMode, type DbDriverMode } from '@/db/client';
import {
  baziCharts,
  creditAccounts,
  ichingReadings,
  llmCallLogs,
  orders,
  reportJobs,
  users,
} from '@/db/schema';
import type { AuthMemDb } from '@/lib/auth/session';
import type { StoredIChingSession } from '@/lib/iching-store';
import type { LlmCallLogInput, StoredBaziChart } from '@/lib/store';

export function isOpsAuthorized(req: Request): boolean {
  const opsSecret = process.env.OPS_ADMIN_SECRET?.trim();
  const provided = req.headers.get('x-ops-secret')?.trim();
  if (!opsSecret || !provided) return false;
  const a = Buffer.from(opsSecret, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface OpsRecentActivityParams {
  limit: number;
  days?: number | null;
  email?: string | null;
}

export interface OpsRecentUser {
  id: string;
  email: string | null;
  displayName: string | null;
  role: string;
  locale: string;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  creditBalance: {
    paidBalance: number;
    bonusBalance: number;
    lifetimeSpent: number;
  } | null;
}

export interface OpsRecentChart {
  id: string;
  userId: string | null;
  profileId: string | null;
  sellability: string;
  rulesetVersion: string;
  inputMode: string | null;
  dayMasterStemEn: string | null;
  hasInputSnapshot: boolean;
  deletedAt: string | null;
  createdAt: string;
}

export interface OpsRecentIchingReading {
  id: string;
  userId: string | null;
  questionText: string | null;
  status: string;
  revealedCount: number;
  primaryHexagram: string | null;
  hasInterpretation: boolean;
  deletedAt: string | null;
  createdAt: string;
}

export interface OpsRecentOrder {
  id: string;
  userId: string | null;
  chartId: string;
  email: string;
  productType: string;
  orderSource: string;
  settlementMode: string;
  paymentProvider: string | null;
  amountCents: number;
  priceCredits: number | null;
  paymentStatus: string;
  entitlementStatus: string;
  reportJobStatus: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface OpsRecentLlmCall {
  id: string;
  refType: string;
  refId: string;
  section: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  status: string;
  createdAt: string;
}

export interface OpsRecentActivityResult {
  generatedAt: string;
  driverMode: DbDriverMode;
  filters: {
    limit: number;
    days: number | null;
    email: string | null;
  };
  counts: {
    users: number;
    baziCharts: number;
    ichingReadings: number;
    orders: number;
    llmCalls: number;
  };
  recentUsers: OpsRecentUser[];
  recentCharts: OpsRecentChart[];
  recentIchingReadings: OpsRecentIchingReading[];
  recentOrders: OpsRecentOrder[];
  recentLlmCalls: OpsRecentLlmCall[];
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function extractChartMeta(
  chartSnapshot: Record<string, unknown> | null | undefined,
  basisSnapshot: Record<string, unknown> | null | undefined,
): { inputMode: string | null; dayMasterStemEn: string | null } {
  const basis =
    (basisSnapshot && typeof basisSnapshot === 'object' ? basisSnapshot : null) ??
    (chartSnapshot && typeof chartSnapshot.basis === 'object' && chartSnapshot.basis !== null
      ? (chartSnapshot.basis as Record<string, unknown>)
      : null);
  const inputMode = typeof basis?.inputMode === 'string' ? basis.inputMode : null;
  const dm =
    chartSnapshot && typeof chartSnapshot.dayMaster === 'object' && chartSnapshot.dayMaster !== null
      ? (chartSnapshot.dayMaster as Record<string, unknown>)
      : null;
  const dayMasterStemEn = typeof dm?.stemEn === 'string' ? dm.stemEn : null;
  return { inputMode, dayMasterStemEn };
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function extractPrimaryHexagram(castSnapshot: Record<string, unknown> | null | undefined): string | null {
  if (!castSnapshot || typeof castSnapshot !== 'object') return null;
  const primary = castSnapshot.primaryHexagram as Record<string, unknown> | undefined;
  if (!primary || typeof primary !== 'object') return null;
  const id = primary.id;
  const name = typeof primary.name === 'string' ? primary.name : null;
  const pinyin = typeof primary.pinyin === 'string' ? primary.pinyin : null;
  const keyword = typeof primary.keyword === 'string' ? primary.keyword : null;
  const label = [name, pinyin, keyword].filter(Boolean).join(' · ');
  if (typeof id === 'number' && label) {
    return `#${id} ${label}`;
  }
  return label || null;
}

export async function getOpsRecentActivity(
  params: OpsRecentActivityParams,
): Promise<OpsRecentActivityResult> {
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit)));
  const days = params.days ?? null;
  const emailFilter = params.email?.trim().toLowerCase() || null;
  const cutoff = days ? new Date(Date.now() - days * 86_400_000) : null;
  const db = getDb();
  const driverMode = getDbDriverMode();
  const generatedAt = new Date().toISOString();

  if (db) {
    const userConds = [];
    if (cutoff) userConds.push(gte(users.createdAt, cutoff));
    if (emailFilter) userConds.push(ilike(users.email, `%${escapeLikePattern(emailFilter)}%`));

    const [
      userCountRows,
      chartCountRows,
      ichingCountRows,
      orderCountRows,
      llmCountRows,
      userRows,
    ] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(and(isNull(users.deletedAt), ...(cutoff ? [gte(users.createdAt, cutoff)] : []))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(baziCharts)
        .where(and(isNull(baziCharts.deletedAt), ...(cutoff ? [gte(baziCharts.createdAt, cutoff)] : []))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(ichingReadings)
        .where(and(isNull(ichingReadings.deletedAt), ...(cutoff ? [gte(ichingReadings.createdAt, cutoff)] : []))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(orders)
        .where(and(isNull(orders.deletedAt), ...(cutoff ? [gte(orders.createdAt, cutoff)] : []))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(llmCallLogs)
        .where(cutoff ? gte(llmCallLogs.createdAt, cutoff) : undefined),
      db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          locale: users.locale,
          deletedAt: users.deletedAt,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        })
        .from(users)
        .where(userConds.length > 0 ? and(...userConds) : undefined)
        .orderBy(desc(users.createdAt))
        .limit(limit),
    ]);

    const matchedUserIds = userRows.map((u) => u.id);

    const creditRows =
      matchedUserIds.length > 0
        ? await db
            .select({
              userId: creditAccounts.userId,
              paidBalance: creditAccounts.paidBalance,
              bonusBalance: creditAccounts.bonusBalance,
              lifetimeSpent: creditAccounts.lifetimeSpent,
            })
            .from(creditAccounts)
            .where(inArray(creditAccounts.userId, matchedUserIds))
        : [];
    const creditByUserId = new Map(creditRows.map((c) => [c.userId, c]));

    const chartConds = [];
    if (cutoff) chartConds.push(gte(baziCharts.createdAt, cutoff));
    if (emailFilter) {
      if (matchedUserIds.length === 0) {
        chartConds.push(sql`false`);
      } else {
        chartConds.push(inArray(baziCharts.userId, matchedUserIds));
      }
    }

    const ichingConds = [];
    if (cutoff) ichingConds.push(gte(ichingReadings.createdAt, cutoff));
    if (emailFilter) {
      if (matchedUserIds.length === 0) {
        ichingConds.push(sql`false`);
      } else {
        ichingConds.push(inArray(ichingReadings.userId, matchedUserIds));
      }
    }

    const orderConds = [];
    if (cutoff) orderConds.push(gte(orders.createdAt, cutoff));
    if (emailFilter) orderConds.push(ilike(orders.email, `%${escapeLikePattern(emailFilter)}%`));

    const [chartRows, ichingRows, orderRows, llmRows] = await Promise.all([
      db
        .select({
          id: baziCharts.id,
          userId: baziCharts.userId,
          profileId: baziCharts.profileId,
          sellability: baziCharts.sellability,
          rulesetVersion: baziCharts.rulesetVersion,
          inputSnapshot: baziCharts.inputSnapshot,
          basisSnapshot: baziCharts.basisSnapshot,
          chartSnapshot: baziCharts.chartSnapshot,
          deletedAt: baziCharts.deletedAt,
          createdAt: baziCharts.createdAt,
        })
        .from(baziCharts)
        .where(chartConds.length > 0 ? and(...chartConds) : undefined)
        .orderBy(desc(baziCharts.createdAt))
        .limit(limit),
      db
        .select({
          id: ichingReadings.id,
          userId: ichingReadings.userId,
          questionText: ichingReadings.questionText,
          status: ichingReadings.status,
          revealedCount: ichingReadings.revealedCount,
          castSnapshot: ichingReadings.castSnapshot,
          interpretation: ichingReadings.interpretation,
          deletedAt: ichingReadings.deletedAt,
          createdAt: ichingReadings.createdAt,
        })
        .from(ichingReadings)
        .where(ichingConds.length > 0 ? and(...ichingConds) : undefined)
        .orderBy(desc(ichingReadings.createdAt))
        .limit(limit),
      db
        .select({
          id: orders.id,
          userId: orders.userId,
          chartId: orders.chartId,
          email: orders.email,
          productType: orders.productType,
          orderSource: orders.orderSource,
          settlementMode: orders.settlementMode,
          paymentProvider: orders.paymentProvider,
          amountCents: orders.amountCents,
          priceCredits: orders.priceCredits,
          paymentStatus: orders.paymentStatus,
          entitlementStatus: orders.entitlementStatus,
          deletedAt: orders.deletedAt,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(orderConds.length > 0 ? and(...orderConds) : undefined)
        .orderBy(desc(orders.createdAt))
        .limit(limit),
      db
        .select({
          id: llmCallLogs.id,
          refType: llmCallLogs.refType,
          refId: llmCallLogs.refId,
          section: llmCallLogs.section,
          model: llmCallLogs.model,
          promptTokens: llmCallLogs.promptTokens,
          completionTokens: llmCallLogs.completionTokens,
          costMicros: llmCallLogs.costMicros,
          status: llmCallLogs.status,
          createdAt: llmCallLogs.createdAt,
        })
        .from(llmCallLogs)
        .where(cutoff ? gte(llmCallLogs.createdAt, cutoff) : undefined)
        .orderBy(desc(llmCallLogs.createdAt))
        .limit(limit),
    ]);

    const orderIds = orderRows.map((o) => o.id);
    const jobRows =
      orderIds.length > 0
        ? await db
            .select({ orderId: reportJobs.orderId, status: reportJobs.status })
            .from(reportJobs)
            .where(inArray(reportJobs.orderId, orderIds))
        : [];
    const jobStatusByOrderId = new Map(jobRows.map((j) => [j.orderId, j.status]));

    return {
      generatedAt,
      driverMode,
      filters: { limit, days, email: emailFilter },
      counts: {
        users: userCountRows[0]?.count ?? 0,
        baziCharts: chartCountRows[0]?.count ?? 0,
        ichingReadings: ichingCountRows[0]?.count ?? 0,
        orders: orderCountRows[0]?.count ?? 0,
        llmCalls: llmCountRows[0]?.count ?? 0,
      },
      recentUsers: userRows.map((u) => {
        const bal = creditByUserId.get(u.id);
        return {
          id: u.id,
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          locale: u.locale,
          deletedAt: toIso(u.deletedAt),
          createdAt: toIso(u.createdAt)!,
          updatedAt: toIso(u.updatedAt)!,
          creditBalance: bal
            ? {
                paidBalance: bal.paidBalance,
                bonusBalance: bal.bonusBalance,
                lifetimeSpent: bal.lifetimeSpent,
              }
            : null,
        };
      }),
      recentCharts: chartRows.map((c) => {
        const meta = extractChartMeta(c.chartSnapshot, c.basisSnapshot);
        return {
          id: c.id,
          userId: c.userId,
          profileId: c.profileId,
          sellability: c.sellability,
          rulesetVersion: c.rulesetVersion,
          inputMode: meta.inputMode,
          dayMasterStemEn: meta.dayMasterStemEn,
          hasInputSnapshot: c.inputSnapshot !== null,
          deletedAt: toIso(c.deletedAt),
          createdAt: toIso(c.createdAt)!,
        };
      }),
      recentIchingReadings: ichingRows.map((r) => ({
        id: r.id,
        userId: r.userId,
        questionText: r.questionText,
        status: r.status,
        revealedCount: r.revealedCount,
        primaryHexagram: extractPrimaryHexagram(r.castSnapshot),
        hasInterpretation: r.interpretation !== null,
        deletedAt: toIso(r.deletedAt),
        createdAt: toIso(r.createdAt)!,
      })),
      recentOrders: orderRows.map((o) => ({
        id: o.id,
        userId: o.userId,
        chartId: o.chartId,
        email: o.email,
        productType: o.productType,
        orderSource: o.orderSource,
        settlementMode: o.settlementMode,
        paymentProvider: o.paymentProvider,
        amountCents: o.amountCents,
        priceCredits: o.priceCredits,
        paymentStatus: o.paymentStatus,
        entitlementStatus: o.entitlementStatus,
        reportJobStatus: jobStatusByOrderId.get(o.id) ?? null,
        deletedAt: toIso(o.deletedAt),
        createdAt: toIso(o.createdAt)!,
      })),
      recentLlmCalls: llmRows.map((l) => ({
        id: l.id,
        refType: l.refType,
        refId: l.refId,
        section: l.section,
        model: l.model,
        promptTokens: l.promptTokens,
        completionTokens: l.completionTokens,
        costMicros: l.costMicros,
        status: l.status,
        createdAt: toIso(l.createdAt)!,
      })),
    };
  }

  // --- In-memory fallback (Vitest / local dev without DATABASE_URL) ---
  const g = globalThis as unknown as {
    __ichingAuthMemDb?: AuthMemDb;
    __ichingMemDb?: {
      charts: Map<string, StoredBaziChart>;
      llmLogs: Array<LlmCallLogInput & { id: string; createdAt: Date }>;
    };
    __ichingSessionMem?: {
      sessions: Map<string, StoredIChingSession>;
    };
    __ichingCommMemDb?: {
      orders: Map<
        string,
        {
          id: string;
          userId: string | null;
          chartId: string;
          email: string;
          productType?: string;
          orderSource?: string;
          settlementMode?: string;
          paymentProvider?: string | null;
          amountCents: number;
          priceCredits?: number | null;
          paymentStatus: string;
          entitlementStatus: string;
          deletedAt: Date | null;
          createdAt: Date;
        }
      >;
      jobs: Map<string, { orderId: string; status: string }>;
    };
    __ichingCreditsMemDb?: {
      accounts: Map<
        string,
        { paidBalance: number; bonusBalance: number; lifetimeSpent: number }
      >;
    };
  };

  const byDescDate = <T extends { createdAt: Date }>(arr: T[]) =>
    [...arr].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const inWindow = (d: Date) => !cutoff || d.getTime() >= cutoff.getTime();

  const allUsers = [...(g.__ichingAuthMemDb?.users.values() ?? [])];
  const allCharts = [...(g.__ichingMemDb?.charts.values() ?? [])];
  const allIching = [...(g.__ichingSessionMem?.sessions.values() ?? [])];
  const allOrders = [...(g.__ichingCommMemDb?.orders.values() ?? [])];
  const allLlm = [...(g.__ichingMemDb?.llmLogs ?? [])];
  const creditAccountsMap = g.__ichingCreditsMemDb?.accounts;
  const jobsMap = g.__ichingCommMemDb?.jobs;

  const filteredUsers = byDescDate(
    allUsers.filter(
      (u) =>
        inWindow(u.createdAt) &&
        (!emailFilter || (u.email?.toLowerCase().includes(emailFilter) ?? false)),
    ),
  ).slice(0, limit);
  const matchedUserIdSet = new Set(filteredUsers.map((u) => u.id));

  const filteredCharts = byDescDate(
    allCharts.filter(
      (c) =>
        inWindow(c.createdAt) &&
        (!emailFilter || (c.userId !== null && matchedUserIdSet.has(c.userId))),
    ),
  ).slice(0, limit);

  const filteredIching = byDescDate(
    allIching.filter(
      (r) =>
        inWindow(r.createdAt) &&
        (!emailFilter || (r.userId !== null && matchedUserIdSet.has(r.userId))),
    ),
  ).slice(0, limit);

  const filteredOrders = byDescDate(
    allOrders.filter(
      (o) =>
        inWindow(o.createdAt) &&
        (!emailFilter || o.email.toLowerCase().includes(emailFilter)),
    ),
  ).slice(0, limit);

  const filteredLlm = byDescDate(allLlm.filter((l) => inWindow(l.createdAt))).slice(0, limit);

  return {
    generatedAt,
    driverMode,
    filters: { limit, days, email: emailFilter },
    counts: {
      users: allUsers.filter((u) => !u.deletedAt && inWindow(u.createdAt)).length,
      baziCharts: allCharts.filter((c) => !c.deletedAt && inWindow(c.createdAt)).length,
      ichingReadings: allIching.filter((r) => !r.deletedAt && inWindow(r.createdAt)).length,
      orders: allOrders.filter((o) => !o.deletedAt && inWindow(o.createdAt)).length,
      llmCalls: allLlm.filter((l) => inWindow(l.createdAt)).length,
    },
    recentUsers: filteredUsers.map((u) => {
      const bal = creditAccountsMap?.get(u.id);
      return {
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        locale: u.locale,
        deletedAt: toIso(u.deletedAt),
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
        creditBalance: bal
          ? {
              paidBalance: bal.paidBalance,
              bonusBalance: bal.bonusBalance,
              lifetimeSpent: bal.lifetimeSpent,
            }
          : null,
      };
    }),
    recentCharts: filteredCharts.map((c) => {
      const meta = extractChartMeta(
        c.chartSnapshot as unknown as Record<string, unknown>,
        c.basisSnapshot as unknown as Record<string, unknown> | null,
      );
      return {
        id: c.id,
        userId: c.userId,
        profileId: c.profileId,
        sellability: c.sellability,
        rulesetVersion: c.rulesetVersion,
        inputMode: meta.inputMode,
        dayMasterStemEn: meta.dayMasterStemEn,
        hasInputSnapshot: c.inputSnapshot !== null,
        deletedAt: toIso(c.deletedAt),
        createdAt: c.createdAt.toISOString(),
      };
    }),
    recentIchingReadings: filteredIching.map((r) => ({
      id: r.id,
      userId: r.userId,
      questionText: r.questionText,
      status: r.status,
      revealedCount: r.revealedCount,
      primaryHexagram: extractPrimaryHexagram(
        r.castSnapshot as unknown as Record<string, unknown> | null,
      ),
      hasInterpretation: r.interpretation !== null,
      deletedAt: toIso(r.deletedAt),
      createdAt: r.createdAt.toISOString(),
    })),
    recentOrders: filteredOrders.map((o) => ({
      id: o.id,
      userId: o.userId,
      chartId: o.chartId,
      email: o.email,
      productType: o.productType ?? 'natal_blueprint',
      orderSource: o.orderSource ?? 'purchase',
      settlementMode: o.settlementMode ?? 'legacy_fiat',
      paymentProvider: o.paymentProvider ?? null,
      amountCents: o.amountCents,
      priceCredits: o.priceCredits ?? null,
      paymentStatus: o.paymentStatus,
      entitlementStatus: o.entitlementStatus,
      reportJobStatus: jobsMap?.get(o.id)?.status ?? null,
      deletedAt: toIso(o.deletedAt),
      createdAt: o.createdAt.toISOString(),
    })),
    recentLlmCalls: filteredLlm.map((l) => ({
      id: l.id,
      refType: l.refType,
      refId: l.refId,
      section: l.section,
      model: l.model,
      promptTokens: l.promptTokens,
      completionTokens: l.completionTokens,
      costMicros: l.costMicros,
      status: l.status,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}
