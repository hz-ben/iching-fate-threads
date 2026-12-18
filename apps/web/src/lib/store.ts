import { createHash, randomUUID } from 'node:crypto';
import type { BaziChartResult, BirthInput, InterpretationEvidence } from '@iching/core';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { analyticsEvents, baziCharts, freeProfiles, llmCallLogs } from '@/db/schema';

export const REDACTED_CHART_SNAPSHOT = { redacted: true } as unknown as BaziChartResult;
export const REDACTED_EVIDENCE_SNAPSHOT = { redacted: true } as unknown as InterpretationEvidence;

export interface StoredBaziChart {
  id: string;
  userId: string | null;
  profileId: string | null;
  visitorTokenHash: string;
  chartFingerprint: string;
  inputSnapshot: BirthInput | null;
  basisSnapshot: BaziChartResult['basis'] | null;
  chartSnapshot: BaziChartResult;
  evidenceSnapshot: InterpretationEvidence;
  sellability: BaziChartResult['sellability'];
  rulesetVersion: string;
  libVersions: BaziChartResult['libVersions'];
  deletedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

export interface FreeProfileContent {
  headline: string;
  dayMasterSummary: string;
  coreStrength: string;
  everydayTension: string;
  shareCardQuote: string;
  sampleChapterTitle: string;
  sampleChapterBody: string;
  hypotheticalScenarioNote: string;
}

export interface StoredFreeProfile {
  id: string;
  chartFingerprint: string;
  promptVersion: string;
  profileContent: FreeProfileContent;
  sampleChapter: { title: string; body: string; hypotheticalScenarioNote: string };
  createdAt: Date;
}

export interface LlmCallLogInput {
  refType: 'free' | 'paid' | 'iching';
  refId: string;
  section: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  status: 'ok' | 'error' | 'val_failed' | 'fallback';
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

// --- In-memory fallback store (for local dev / Vitest without DATABASE_URL) ---
interface MemoryDb {
  charts: Map<string, StoredBaziChart>;
  freeProfiles: Map<string, StoredFreeProfile>;
  llmLogs: Array<LlmCallLogInput & { id: string; createdAt: Date }>;
  analytics: Array<{
    id: string;
    eventName: string;
    visitorAnonId: string;
    chartId: string | null;
    properties: Record<string, unknown>;
    createdAt: Date;
  }>;
}

const g = globalThis as unknown as { __ichingMemDb?: MemoryDb };
function mem(): MemoryDb {
  if (!g.__ichingMemDb) {
    g.__ichingMemDb = {
      charts: new Map(),
      freeProfiles: new Map(),
      llmLogs: [],
      analytics: [],
    };
  }
  return g.__ichingMemDb;
}

export function __resetMemoryStoreForTests(): void {
  g.__ichingMemDb = {
    charts: new Map(),
    freeProfiles: new Map(),
    llmLogs: [],
    analytics: [],
  };
}

export function __getMemoryAnalyticsForTests() {
  return [...mem().analytics];
}

export function __getMemoryLlmLogsForTests() {
  return [...mem().llmLogs];
}

export async function insertBaziChart(params: {
  userId?: string | null;
  profileId?: string | null;
  visitorTokenHash: string;
  inputSnapshot: BirthInput;
  chart: BaziChartResult;
  evidence: InterpretationEvidence;
}): Promise<StoredBaziChart> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 3_600_000); // 30 days for unpurchased charts
  const db = getDb();

  if (db) {
    const [row] = await db
      .insert(baziCharts)
      .values({
        userId: params.userId ?? null,
        profileId: params.profileId ?? null,
        visitorTokenHash: params.visitorTokenHash,
        chartFingerprint: params.chart.chartFingerprint,
        inputSnapshot: params.inputSnapshot as unknown as Record<string, unknown>,
        basisSnapshot: params.chart.basis as unknown as Record<string, unknown>,
        chartSnapshot: params.chart as unknown as Record<string, unknown>,
        evidenceSnapshot: params.evidence as unknown as Record<string, unknown>,
        sellability: params.chart.sellability,
        rulesetVersion: params.chart.rulesetVersion,
        libVersions: params.chart.libVersions as unknown as Record<string, string>,
        expiresAt,
      })
      .returning();

    return {
      id: row.id,
      userId: row.userId ?? null,
      profileId: row.profileId ?? null,
      visitorTokenHash: row.visitorTokenHash,
      chartFingerprint: row.chartFingerprint,
      inputSnapshot: row.inputSnapshot as BirthInput | null,
      basisSnapshot: row.basisSnapshot as BaziChartResult['basis'] | null,
      chartSnapshot: row.chartSnapshot as unknown as BaziChartResult,
      evidenceSnapshot: row.evidenceSnapshot as unknown as InterpretationEvidence,
      sellability: row.sellability as BaziChartResult['sellability'],
      rulesetVersion: row.rulesetVersion,
      libVersions: row.libVersions as unknown as BaziChartResult['libVersions'],
      deletedAt: row.deletedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    };
  }

  const record: StoredBaziChart = {
    id: randomUUID(),
    userId: params.userId ?? null,
    profileId: params.profileId ?? null,
    visitorTokenHash: params.visitorTokenHash,
    chartFingerprint: params.chart.chartFingerprint,
    inputSnapshot: structuredClone(params.inputSnapshot),
    basisSnapshot: structuredClone(params.chart.basis),
    chartSnapshot: structuredClone(params.chart),
    evidenceSnapshot: structuredClone(params.evidence),
    sellability: params.chart.sellability,
    rulesetVersion: params.chart.rulesetVersion,
    libVersions: { ...params.chart.libVersions },
    deletedAt: null,
    expiresAt,
    createdAt: now,
  };
  mem().charts.set(record.id, record);
  return record;
}

export async function getBaziChartById(id: string): Promise<StoredBaziChart | null> {
  const db = getDb();
  if (db) {
    const rows = await db.select().from(baziCharts).where(eq(baziCharts.id, id)).limit(1);
    const row = rows[0];
    if (!row || row.deletedAt) return null;
    return {
      id: row.id,
      userId: row.userId ?? null,
      profileId: row.profileId ?? null,
      visitorTokenHash: row.visitorTokenHash,
      chartFingerprint: row.chartFingerprint,
      inputSnapshot: row.inputSnapshot as BirthInput | null,
      basisSnapshot: row.basisSnapshot as BaziChartResult['basis'] | null,
      chartSnapshot: row.chartSnapshot as unknown as BaziChartResult,
      evidenceSnapshot: row.evidenceSnapshot as unknown as InterpretationEvidence,
      sellability: row.sellability as BaziChartResult['sellability'],
      rulesetVersion: row.rulesetVersion,
      libVersions: row.libVersions as unknown as BaziChartResult['libVersions'],
      deletedAt: row.deletedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    };
  }
  const rec = mem().charts.get(id);
  if (!rec || rec.deletedAt) return null;
  return rec;
}

export async function listUnownedChartsByVisitor(
  visitorTokenHash: string,
): Promise<Array<{ id: string; sellability: BaziChartResult['sellability']; createdAt: Date }>> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select({
        id: baziCharts.id,
        sellability: baziCharts.sellability,
        createdAt: baziCharts.createdAt,
      })
      .from(baziCharts)
      .where(
        and(
          eq(baziCharts.visitorTokenHash, visitorTokenHash),
          isNull(baziCharts.userId),
          isNull(baziCharts.deletedAt),
        ),
      );
    return rows.map((r) => ({
      id: r.id,
      sellability: r.sellability as BaziChartResult['sellability'],
      createdAt: r.createdAt,
    }));
  }
  const out: Array<{ id: string; sellability: BaziChartResult['sellability']; createdAt: Date }> = [];
  for (const c of mem().charts.values()) {
    if (c.visitorTokenHash === visitorTokenHash && c.userId === null && !c.deletedAt) {
      out.push({ id: c.id, sellability: c.sellability, createdAt: c.createdAt });
    }
  }
  return out;
}

export async function claimChartsForUser(
  userId: string,
  visitorTokenHash: string,
  chartIds?: string[],
): Promise<number> {
  if (chartIds && chartIds.length === 0) return 0;
  const db = getDb();
  if (db) {
    const conditions = [
      eq(baziCharts.visitorTokenHash, visitorTokenHash),
      isNull(baziCharts.userId),
      isNull(baziCharts.deletedAt),
    ];
    if (chartIds) conditions.push(inArray(baziCharts.id, chartIds));
    const updated = await db
      .update(baziCharts)
      .set({ userId })
      .where(and(...conditions))
      .returning({ id: baziCharts.id });
    return updated.length;
  }
  const allowedSet = chartIds ? new Set(chartIds) : null;
  let count = 0;
  for (const c of mem().charts.values()) {
    if (
      c.visitorTokenHash === visitorTokenHash &&
      c.userId === null &&
      !c.deletedAt &&
      (!allowedSet || allowedSet.has(c.id))
    ) {
      c.userId = userId;
      count += 1;
    }
  }
  return count;
}

export async function clearUnownedChartsByVisitor(visitorTokenHash: string): Promise<number> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(baziCharts)
      .set({
        deletedAt: now,
        inputSnapshot: null,
        basisSnapshot: null,
        chartSnapshot: REDACTED_CHART_SNAPSHOT as unknown as Record<string, unknown>,
        evidenceSnapshot: REDACTED_EVIDENCE_SNAPSHOT as unknown as Record<string, unknown>,
      })
      .where(
        and(
          eq(baziCharts.visitorTokenHash, visitorTokenHash),
          isNull(baziCharts.userId),
          isNull(baziCharts.deletedAt),
        ),
      )
      .returning({ id: baziCharts.id });
    return updated.length;
  }
  let count = 0;
  for (const c of mem().charts.values()) {
    if (c.visitorTokenHash === visitorTokenHash && c.userId === null && !c.deletedAt) {
      c.deletedAt = now;
      c.inputSnapshot = null;
      c.basisSnapshot = null;
      c.chartSnapshot = REDACTED_CHART_SNAPSHOT;
      c.evidenceSnapshot = REDACTED_EVIDENCE_SNAPSHOT;
      count += 1;
    }
  }
  return count;
}

export async function listChartsByUser(userId: string): Promise<StoredBaziChart[]> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(baziCharts)
      .where(and(eq(baziCharts.userId, userId), isNull(baziCharts.deletedAt)))
      .orderBy(desc(baziCharts.createdAt));
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId ?? null,
      profileId: row.profileId ?? null,
      visitorTokenHash: row.visitorTokenHash,
      chartFingerprint: row.chartFingerprint,
      inputSnapshot: row.inputSnapshot as BirthInput | null,
      basisSnapshot: row.basisSnapshot as BaziChartResult['basis'] | null,
      chartSnapshot: row.chartSnapshot as unknown as BaziChartResult,
      evidenceSnapshot: row.evidenceSnapshot as unknown as InterpretationEvidence,
      sellability: row.sellability as BaziChartResult['sellability'],
      rulesetVersion: row.rulesetVersion,
      libVersions: row.libVersions as unknown as BaziChartResult['libVersions'],
      deletedAt: row.deletedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    }));
  }
  const out: StoredBaziChart[] = [];
  for (const c of mem().charts.values()) {
    if (c.userId === userId && !c.deletedAt) out.push(c);
  }
  out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return out;
}

export async function purgeChartsByUser(userId: string): Promise<number> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(baziCharts)
      .set({
        deletedAt: now,
        inputSnapshot: null,
        basisSnapshot: null,
        chartSnapshot: REDACTED_CHART_SNAPSHOT as unknown as Record<string, unknown>,
        evidenceSnapshot: REDACTED_EVIDENCE_SNAPSHOT as unknown as Record<string, unknown>,
      })
      .where(and(eq(baziCharts.userId, userId), isNull(baziCharts.deletedAt)))
      .returning({ id: baziCharts.id });
    return updated.length;
  }
  let count = 0;
  for (const c of mem().charts.values()) {
    if (c.userId === userId && !c.deletedAt) {
      c.deletedAt = now;
      c.inputSnapshot = null;
      c.basisSnapshot = null;
      c.chartSnapshot = REDACTED_CHART_SNAPSHOT;
      c.evidenceSnapshot = REDACTED_EVIDENCE_SNAPSHOT;
      count += 1;
    }
  }
  return count;
}

export async function getCachedFreeProfile(
  chartFingerprint: string,
  promptVersion: string,
): Promise<StoredFreeProfile | null> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(freeProfiles)
      .where(and(eq(freeProfiles.chartFingerprint, chartFingerprint), eq(freeProfiles.promptVersion, promptVersion)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      chartFingerprint: row.chartFingerprint,
      promptVersion: row.promptVersion,
      profileContent: row.profileContent as unknown as FreeProfileContent,
      sampleChapter: row.sampleChapter as StoredFreeProfile['sampleChapter'],
      createdAt: row.createdAt,
    };
  }
  return mem().freeProfiles.get(`${chartFingerprint}:${promptVersion}`) ?? null;
}

export async function getFreeProfileById(id: string): Promise<StoredFreeProfile | null> {
  const db = getDb();
  if (db) {
    const rows = await db.select().from(freeProfiles).where(eq(freeProfiles.id, id)).limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      chartFingerprint: row.chartFingerprint,
      promptVersion: row.promptVersion,
      profileContent: row.profileContent as unknown as FreeProfileContent,
      sampleChapter: row.sampleChapter as StoredFreeProfile['sampleChapter'],
      createdAt: row.createdAt,
    };
  }
  for (const fp of mem().freeProfiles.values()) {
    if (fp.id === id) return fp;
  }
  return null;
}

export async function upsertFreeProfile(params: {
  chartFingerprint: string;
  promptVersion: string;
  content: FreeProfileContent;
}): Promise<StoredFreeProfile> {
  const sampleChapter = {
    title: params.content.sampleChapterTitle,
    body: params.content.sampleChapterBody,
    hypotheticalScenarioNote: params.content.hypotheticalScenarioNote,
  };
  const db = getDb();
  if (db) {
    const [row] = await db
      .insert(freeProfiles)
      .values({
        chartFingerprint: params.chartFingerprint,
        promptVersion: params.promptVersion,
        profileContent: params.content as unknown as Record<string, unknown>,
        sampleChapter: sampleChapter as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing()
      .returning();
    if (row) {
      return {
        id: row.id,
        chartFingerprint: row.chartFingerprint,
        promptVersion: row.promptVersion,
        profileContent: row.profileContent as unknown as FreeProfileContent,
        sampleChapter: row.sampleChapter as StoredFreeProfile['sampleChapter'],
        createdAt: row.createdAt,
      };
    }
    const existing = await getCachedFreeProfile(params.chartFingerprint, params.promptVersion);
    if (existing) return existing;
  }

  const key = `${params.chartFingerprint}:${params.promptVersion}`;
  const existing = mem().freeProfiles.get(key);
  if (existing) return existing;
  const rec: StoredFreeProfile = {
    id: randomUUID(),
    chartFingerprint: params.chartFingerprint,
    promptVersion: params.promptVersion,
    profileContent: params.content,
    sampleChapter,
    createdAt: new Date(),
  };
  mem().freeProfiles.set(key, rec);
  return rec;
}

export async function recordLlmCall(log: LlmCallLogInput): Promise<void> {
  const db = getDb();
  if (db) {
    await db.insert(llmCallLogs).values(log);
    return;
  }
  mem().llmLogs.push({ ...log, id: randomUUID(), createdAt: new Date() });
}

export async function getTodayFreeLlmCostMicros(): Promise<number> {
  const startOfUtcDay = new Date();
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  const db = getDb();
  if (db) {
    const rows = await db
      .select({ total: sql<number>`coalesce(sum(${llmCallLogs.costMicros}), 0)` })
      .from(llmCallLogs)
      .where(and(eq(llmCallLogs.refType, 'free'), gte(llmCallLogs.createdAt, startOfUtcDay)));
    return Number(rows[0]?.total ?? 0);
  }
  let sum = 0;
  for (const item of mem().llmLogs) {
    if (item.refType === 'free' && item.createdAt >= startOfUtcDay) sum += item.costMicros;
  }
  return sum;
}

export async function recordAnalyticsEvent(params: {
  eventName: string;
  visitorAnonId: string;
  chartId?: string | null;
  properties?: Record<string, unknown>;
}): Promise<void> {
  const safeProps = { ...(params.properties ?? {}) };
  // Never store PII or raw I Ching question text in analytics_events
  for (const banned of ['email', 'questionText', 'question_text', 'birthDate', 'civilDateTime', 'city']) {
    delete safeProps[banned];
  }
  const db = getDb();
  if (db) {
    await db.insert(analyticsEvents).values({
      eventName: params.eventName,
      visitorAnonId: params.visitorAnonId,
      chartId: params.chartId ?? null,
      properties: safeProps,
    });
    return;
  }
  mem().analytics.push({
    id: randomUUID(),
    eventName: params.eventName,
    visitorAnonId: params.visitorAnonId,
    chartId: params.chartId ?? null,
    properties: safeProps,
    createdAt: new Date(),
  });
}
