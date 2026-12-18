import { randomUUID } from 'node:crypto';
import {
  ICHING_RULESET_VERSION,
  castAndReadHexagram,
  generateSixCoinLines,
  type CoinLine,
  type IChingCastResult,
} from '@iching/core';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { ichingReadings } from '@/db/schema';
import type { Actor } from './access/actor';
import { canManageReading } from './access/ownership';

export type IChingSessionStatus = 'casting' | 'casted' | 'interpreting' | 'ready' | 'failed';

export interface IChingInterpretation {
  summary: string;
  primaryMeaning: string;
  changingGuidance: string | null;
  realityChecks: string[];
  disclaimer: string;
}

export interface StoredIChingSession {
  id: string;
  userId: string | null;
  visitorTokenHash: string;
  idempotencyKey: string | null;
  questionText: string | null;
  status: IChingSessionStatus;
  revealedCount: number;
  rawLines: [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine];
  castSnapshot: IChingCastResult | null;
  interpretation: IChingInterpretation | null;
  rulesetVersion: string;
  deletedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

interface IChingMemDb {
  sessions: Map<string, StoredIChingSession>;
  idempIndex: Map<string, string>; // `${visitorTokenHash}:${idempotencyKey}` -> sessionId
}

const g = globalThis as unknown as { __ichingSessionMem?: IChingMemDb };
function imem(): IChingMemDb {
  if (!g.__ichingSessionMem) {
    g.__ichingSessionMem = { sessions: new Map(), idempIndex: new Map() };
  }
  return g.__ichingSessionMem;
}

export function __resetIChingMemoryForTests(): void {
  g.__ichingSessionMem = { sessions: new Map(), idempIndex: new Map() };
}

function mapRow(row: typeof ichingReadings.$inferSelect): StoredIChingSession {
  return {
    id: row.id,
    userId: row.userId ?? null,
    visitorTokenHash: row.visitorTokenHash,
    idempotencyKey: row.idempotencyKey,
    questionText: row.questionText,
    status: row.status as IChingSessionStatus,
    revealedCount: row.revealedCount,
    rawLines: row.rawLines as StoredIChingSession['rawLines'],
    castSnapshot: row.castSnapshot as IChingCastResult | null,
    interpretation: row.interpretation as IChingInterpretation | null,
    rulesetVersion: row.rulesetVersion,
    deletedAt: row.deletedAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}

export async function createOrReuseIChingSession(params: {
  userId?: string | null;
  visitorTokenHash: string;
  questionText: string;
  idempotencyKey?: string;
  fixedLinesForTest?: [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine];
}): Promise<{ session: StoredIChingSession; reused: boolean }> {
  const db = getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 3_600_000); // 30-day retention
  const ownerId = params.userId ?? null;
  const idempScopeKey = ownerId ? `u:${ownerId}:${params.idempotencyKey}` : `v:${params.visitorTokenHash}:${params.idempotencyKey}`;

  if (params.idempotencyKey) {
    if (db) {
      const scopeCond = ownerId
        ? eq(ichingReadings.userId, ownerId)
        : and(eq(ichingReadings.visitorTokenHash, params.visitorTokenHash), isNull(ichingReadings.userId));
      const existing = await db
        .select()
        .from(ichingReadings)
        .where(
          and(
            scopeCond,
            eq(ichingReadings.idempotencyKey, params.idempotencyKey),
            isNull(ichingReadings.deletedAt),
          ),
        )
        .limit(1);
      if (existing[0]) {
        return { session: mapRow(existing[0]), reused: true };
      }
    } else {
      const hitId = imem().idempIndex.get(idempScopeKey);
      if (hitId) {
        const hit = imem().sessions.get(hitId);
        if (hit && !hit.deletedAt) return { session: hit, reused: true };
      }
    }
  }

  const rawLines = params.fixedLinesForTest ?? generateSixCoinLines();
  if (db) {
    if (params.idempotencyKey) {
      const inserted = await db
        .insert(ichingReadings)
        .values({
          userId: ownerId,
          visitorTokenHash: params.visitorTokenHash,
          idempotencyKey: params.idempotencyKey,
          questionText: params.questionText,
          status: 'casting',
          revealedCount: 0,
          rawLines,
          rulesetVersion: ICHING_RULESET_VERSION,
          expiresAt,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted[0]) {
        return { session: mapRow(inserted[0]), reused: false };
      }
      const scopeCond = ownerId
        ? eq(ichingReadings.userId, ownerId)
        : and(eq(ichingReadings.visitorTokenHash, params.visitorTokenHash), isNull(ichingReadings.userId));
      const existing = await db
        .select()
        .from(ichingReadings)
        .where(
          and(
            scopeCond,
            eq(ichingReadings.idempotencyKey, params.idempotencyKey),
            isNull(ichingReadings.deletedAt),
          ),
        )
        .limit(1);
      if (existing[0]) {
        return { session: mapRow(existing[0]), reused: true };
      }
    }
    const [row] = await db
      .insert(ichingReadings)
      .values({
        userId: ownerId,
        visitorTokenHash: params.visitorTokenHash,
        idempotencyKey: params.idempotencyKey ?? null,
        questionText: params.questionText,
        status: 'casting',
        revealedCount: 0,
        rawLines,
        rulesetVersion: ICHING_RULESET_VERSION,
        expiresAt,
      })
      .returning();
    return { session: mapRow(row), reused: false };
  }

  const rec: StoredIChingSession = {
    id: randomUUID(),
    userId: ownerId,
    visitorTokenHash: params.visitorTokenHash,
    idempotencyKey: params.idempotencyKey ?? null,
    questionText: params.questionText,
    status: 'casting',
    revealedCount: 0,
    rawLines,
    castSnapshot: null,
    interpretation: null,
    rulesetVersion: ICHING_RULESET_VERSION,
    deletedAt: null,
    expiresAt,
    createdAt: now,
  };
  imem().sessions.set(rec.id, rec);
  if (params.idempotencyKey) {
    imem().idempIndex.set(idempScopeKey, rec.id);
  }
  return { session: rec, reused: false };
}

export async function getIChingSessionById(id: string): Promise<StoredIChingSession | null> {
  const db = getDb();
  if (db) {
    const rows = await db.select().from(ichingReadings).where(eq(ichingReadings.id, id)).limit(1);
    const row = rows[0];
    if (!row || row.deletedAt) return null;
    return mapRow(row);
  }
  const rec = imem().sessions.get(id);
  if (!rec || rec.deletedAt) return null;
  return rec;
}

/**
 * Idempotent per-line reveal (AC-25):
 * Submitting lineNumber === revealedCount + 1 advances by 1.
 * Re-submitting lineNumber <= revealedCount returns the already-revealed state without advancing.
 */
export async function revealIChingLine(
  sessionId: string,
  actor: Actor,
  lineNumber: number,
): Promise<{ ok: true; session: StoredIChingSession; idempotentReplay: boolean } | { ok: false; status: number; error: string }> {
  const session = await getIChingSessionById(sessionId);
  if (!session || !canManageReading(actor, session)) {
    return { ok: false, status: 404, error: 'Reading session not found.' };
  }
  if (lineNumber < 1 || lineNumber > 6 || !Number.isInteger(lineNumber)) {
    return { ok: false, status: 400, error: 'lineNumber must be an integer between 1 and 6.' };
  }
  if (lineNumber <= session.revealedCount) {
    return { ok: true, session, idempotentReplay: true };
  }
  if (lineNumber !== session.revealedCount + 1) {
    return {
      ok: false,
      status: 409,
      error: `Expected lineNumber ${session.revealedCount + 1}, got ${lineNumber}.`,
    };
  }

  const nextRevealed = lineNumber;
  let nextStatus: IChingSessionStatus = session.status;
  let nextCast = session.castSnapshot;
  if (nextRevealed === 6 && !nextCast) {
    nextCast = castAndReadHexagram(session.rawLines);
    nextStatus = 'casted';
  }

  const db = getDb();
  if (db) {
    const [row] = await db
      .update(ichingReadings)
      .set({
        revealedCount: nextRevealed,
        status: nextStatus,
        castSnapshot: nextCast as unknown as Record<string, unknown> | null,
      })
      .where(and(eq(ichingReadings.id, session.id), eq(ichingReadings.revealedCount, session.revealedCount)))
      .returning();
    if (!row) {
      const latest = await getIChingSessionById(session.id);
      if (latest && latest.revealedCount >= lineNumber) {
        return { ok: true, session: latest, idempotentReplay: true };
      }
      return { ok: false, status: 409, error: 'Concurrent reveal conflict.' };
    }
    return { ok: true, session: mapRow(row), idempotentReplay: false };
  }

  session.revealedCount = nextRevealed;
  session.status = nextStatus;
  session.castSnapshot = nextCast;
  return { ok: true, session, idempotentReplay: false };
}

export async function updateIChingInterpretationState(
  sessionId: string,
  status: IChingSessionStatus,
  interpretation: IChingInterpretation | null,
): Promise<StoredIChingSession | null> {
  const db = getDb();
  if (db) {
    const [row] = await db
      .update(ichingReadings)
      .set({
        status,
        interpretation: interpretation as unknown as Record<string, unknown> | null,
      })
      .where(eq(ichingReadings.id, sessionId))
      .returning();
    return row ? mapRow(row) : null;
  }
  const s = imem().sessions.get(sessionId);
  if (!s) return null;
  s.status = status;
  s.interpretation = interpretation;
  return s;
}

export async function deleteIChingSessionImmediately(sessionId: string, actor: Actor): Promise<boolean> {
  const s = await getIChingSessionById(sessionId);
  if (!s || !canManageReading(actor, s)) return false;
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(ichingReadings)
      .set({ deletedAt: now, questionText: null, interpretation: null })
      .where(eq(ichingReadings.id, sessionId));
    return true;
  }
  s.deletedAt = now;
  s.questionText = null;
  s.interpretation = null;
  return true;
}

export async function listUnownedReadingsByVisitor(
  visitorTokenHash: string,
): Promise<Array<{ id: string; status: IChingSessionStatus; createdAt: Date }>> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select({
        id: ichingReadings.id,
        status: ichingReadings.status,
        createdAt: ichingReadings.createdAt,
      })
      .from(ichingReadings)
      .where(
        and(
          eq(ichingReadings.visitorTokenHash, visitorTokenHash),
          isNull(ichingReadings.userId),
          isNull(ichingReadings.deletedAt),
        ),
      );
    return rows.map((r) => ({
      id: r.id,
      status: r.status as IChingSessionStatus,
      createdAt: r.createdAt,
    }));
  }
  const out: Array<{ id: string; status: IChingSessionStatus; createdAt: Date }> = [];
  for (const r of imem().sessions.values()) {
    if (r.visitorTokenHash === visitorTokenHash && r.userId === null && !r.deletedAt) {
      out.push({ id: r.id, status: r.status, createdAt: r.createdAt });
    }
  }
  return out;
}

export async function claimReadingsForUser(
  userId: string,
  visitorTokenHash: string,
  readingIds?: string[],
): Promise<number> {
  if (readingIds && readingIds.length === 0) return 0;
  const db = getDb();
  if (db) {
    const conditions = [
      eq(ichingReadings.visitorTokenHash, visitorTokenHash),
      isNull(ichingReadings.userId),
      isNull(ichingReadings.deletedAt),
    ];
    if (readingIds) conditions.push(inArray(ichingReadings.id, readingIds));
    const updated = await db
      .update(ichingReadings)
      .set({ userId })
      .where(and(...conditions))
      .returning({ id: ichingReadings.id });
    return updated.length;
  }
  const allowedSet = readingIds ? new Set(readingIds) : null;
  let count = 0;
  for (const r of imem().sessions.values()) {
    if (
      r.visitorTokenHash === visitorTokenHash &&
      r.userId === null &&
      !r.deletedAt &&
      (!allowedSet || allowedSet.has(r.id))
    ) {
      r.userId = userId;
      if (r.idempotencyKey) {
        imem().idempIndex.delete(`v:${visitorTokenHash}:${r.idempotencyKey}`);
        imem().idempIndex.set(`u:${userId}:${r.idempotencyKey}`, r.id);
      }
      count += 1;
    }
  }
  return count;
}

export async function clearUnownedReadingsByVisitor(visitorTokenHash: string): Promise<number> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(ichingReadings)
      .set({ deletedAt: now, questionText: null, interpretation: null })
      .where(
        and(
          eq(ichingReadings.visitorTokenHash, visitorTokenHash),
          isNull(ichingReadings.userId),
          isNull(ichingReadings.deletedAt),
        ),
      )
      .returning({ id: ichingReadings.id });
    return updated.length;
  }
  let count = 0;
  for (const r of imem().sessions.values()) {
    if (r.visitorTokenHash === visitorTokenHash && r.userId === null && !r.deletedAt) {
      r.deletedAt = now;
      r.questionText = null;
      r.interpretation = null;
      if (r.idempotencyKey) {
        imem().idempIndex.delete(`v:${visitorTokenHash}:${r.idempotencyKey}`);
      }
      count += 1;
    }
  }
  return count;
}

export async function listReadingsByUser(userId: string): Promise<StoredIChingSession[]> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(ichingReadings)
      .where(and(eq(ichingReadings.userId, userId), isNull(ichingReadings.deletedAt)))
      .orderBy(desc(ichingReadings.createdAt));
    return rows.map(mapRow);
  }
  const out: StoredIChingSession[] = [];
  for (const r of imem().sessions.values()) {
    if (r.userId === userId && !r.deletedAt) out.push(r);
  }
  out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return out;
}

export async function purgeReadingsByUser(userId: string): Promise<number> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(ichingReadings)
      .set({ deletedAt: now, questionText: null, interpretation: null })
      .where(and(eq(ichingReadings.userId, userId), isNull(ichingReadings.deletedAt)))
      .returning({ id: ichingReadings.id });
    return updated.length;
  }
  let count = 0;
  for (const r of imem().sessions.values()) {
    if (r.userId === userId && !r.deletedAt) {
      r.deletedAt = now;
      r.questionText = null;
      r.interpretation = null;
      if (r.idempotencyKey) {
        imem().idempIndex.delete(`u:${userId}:${r.idempotencyKey}`);
        imem().idempIndex.delete(`v:${r.visitorTokenHash}:${r.idempotencyKey}`);
      }
      count += 1;
    }
  }
  return count;
}

/** Public-facing serializer: hides unrevealed lines so client cannot peek ahead of step N. */
export function serializeIChingSessionForClient(s: StoredIChingSession) {
  return {
    id: s.id,
    status: s.status,
    revealedCount: s.revealedCount,
    revealedLines: s.rawLines.slice(0, s.revealedCount),
    questionText: s.questionText,
    castSnapshot: s.revealedCount === 6 ? s.castSnapshot : null,
    interpretation: s.interpretation,
    rulesetVersion: s.rulesetVersion,
  };
}
