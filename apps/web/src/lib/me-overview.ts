import type { Actor } from '@/lib/access/actor';
import { canReadDeliveredReport, isOrderEntitled } from '@/lib/access/entitlements';
import { canRefundOrder } from '@/lib/access/ownership';
import { getPendingAnonymousSummary } from '@/lib/auth/claim';
import { isGoogleOAuthEnabled } from '@/lib/auth/google';
import { getUserById } from '@/lib/auth/session';
import { getCreditBalanceSummary, type CreditBalanceSummary } from '@/lib/credits/ledger';
import { listTopupPacks, type TopupPackMeta } from '@/lib/credits/packs';
import { listReadingsByUser } from '@/lib/iching-store';
import { getOrderProductType, type ReportProductType } from '@/lib/products';
import { listProfilesByUser } from '@/lib/profiles-store';
import { listChartsByUser } from '@/lib/store';
import { getReportJobByOrderId, listOrdersByUser } from '@/lib/store-commercial';

export interface MeOverviewPayload {
  authenticated: boolean;
  googleAuthEnabled: boolean;
  user: {
    id: string;
    email: string | null;
    displayName: string | null;
    role: string;
    locale: string;
  } | null;
  pendingAnonymous: {
    chartCount: number;
    readingCount: number;
    charts: Array<{ id: string; sellability: string; createdAt: string }>;
    readings: Array<{ id: string; status: string; createdAt: string }>;
  };
  profiles: Array<{
    id: string;
    label: string;
    relationType: 'self' | 'partner' | 'family' | 'friend';
    gender: 'male' | 'female' | 'unspecified' | null;
    isPrimary: boolean;
    latestChartId: string | null;
    chartSummary: {
      dayMasterStemZh: string;
      dayMasterStemEn: string;
      lunarNewYearZodiac: string;
      liChunYearBranchAnimal: string;
      pillarCount: number;
      sellability: string;
    } | null;
    createdAt: string;
    updatedAt: string;
  }>;
  charts: Array<{
    id: string;
    profileId: string | null;
    sellability: string;
    pillarCount: number;
    dayMasterStemZh: string;
    dayMasterStemEn: string;
    lunarNewYearZodiac: string;
    createdAt: string;
  }>;
  orders: Array<{
    id: string;
    chartId: string;
    productType: ReportProductType;
    orderSource: string;
    settlementMode?: string;
    priceCredits?: number | null;
    paidCreditsUsed?: number;
    bonusCreditsUsed?: number;
    paymentProvider: string | null;
    amountCents: number;
    refundedCents: number;
    currency: string;
    paymentStatus: string;
    entitlementStatus: string;
    jobStatus: string | null;
    canReadReport: boolean;
    canSelfRefund: boolean;
    createdAt: string;
  }>;
  readings: Array<{
    id: string;
    status: string;
    revealedCount: number;
    questionText: string | null;
    createdAt: string;
  }>;
  credits: CreditBalanceSummary | null;
  topupPacks: TopupPackMeta[];
}

export async function buildMeOverview(actor: Actor): Promise<MeOverviewPayload> {
  const googleAuthEnabled = isGoogleOAuthEnabled();
  const pendingRaw = await getPendingAnonymousSummary(actor.visitorTokenHash);
  const topupPacks = listTopupPacks();
  const pendingAnonymous = {
    chartCount: pendingRaw.chartCount,
    readingCount: pendingRaw.readingCount,
    charts: pendingRaw.charts.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
    readings: pendingRaw.readings.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  };

  if (!actor.userId) {
    return {
      authenticated: false,
      googleAuthEnabled,
      user: null,
      pendingAnonymous,
      profiles: [],
      charts: [],
      orders: [],
      readings: [],
      credits: null,
      topupPacks,
    };
  }

  const [user, profiles, charts, orders, readings, credits] = await Promise.all([
    getUserById(actor.userId),
    listProfilesByUser(actor.userId),
    listChartsByUser(actor.userId),
    listOrdersByUser(actor.userId),
    listReadingsByUser(actor.userId),
    getCreditBalanceSummary(actor.userId),
  ]);

  if (!user) {
    return {
      authenticated: false,
      googleAuthEnabled,
      user: null,
      pendingAnonymous,
      profiles: [],
      charts: [],
      orders: [],
      readings: [],
      credits: null,
      topupPacks,
    };
  }

  const orderItems = await Promise.all(
    orders.map(async (o) => {
      const job = await getReportJobByOrderId(o.id);
      return {
        id: o.id,
        chartId: o.chartId,
        productType: getOrderProductType(o),
        orderSource: o.orderSource,
        settlementMode: o.settlementMode,
        priceCredits: o.priceCredits,
        paidCreditsUsed: o.paidCreditsUsed,
        bonusCreditsUsed: o.bonusCreditsUsed,
        paymentProvider: o.paymentProvider,
        amountCents: o.amountCents,
        refundedCents: o.refundedCents,
        currency: o.currency,
        paymentStatus: o.paymentStatus,
        entitlementStatus: o.entitlementStatus,
        jobStatus: job?.status ?? null,
        canReadReport: canReadDeliveredReport(actor, o, job, false),
        canSelfRefund:
          isOrderEntitled(o) &&
          (o.orderSource === 'purchase' || o.settlementMode === 'credits') &&
          o.paymentStatus !== 'refund_requested' &&
          canRefundOrder(actor, o, job, false, false),
        createdAt: o.createdAt.toISOString(),
      };
    }),
  );

  return {
    authenticated: true,
    googleAuthEnabled,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
    },
    pendingAnonymous,
    profiles: profiles.map((p) => ({
      id: p.id,
      label: p.label,
      relationType: p.relationType,
      gender: p.gender,
      isPrimary: p.isPrimary,
      latestChartId: p.latestChartId,
      chartSummary: p.chartSummary,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    })),
    charts: charts.map((c) => ({
      id: c.id,
      profileId: c.profileId,
      sellability: c.sellability,
      pillarCount: c.chartSnapshot.pillarCount,
      dayMasterStemZh: c.chartSnapshot.dayMaster?.stemZh ?? '',
      dayMasterStemEn: c.chartSnapshot.dayMaster?.stemEn ?? '',
      lunarNewYearZodiac: c.chartSnapshot.zodiac?.lunarNewYearZodiac ?? '',
      createdAt: c.createdAt.toISOString(),
    })),
    orders: orderItems,
    readings: readings.map((r) => ({
      id: r.id,
      status: r.status,
      revealedCount: r.revealedCount,
      questionText: r.questionText,
      createdAt: r.createdAt.toISOString(),
    })),
    credits,
    topupPacks,
  };
}
