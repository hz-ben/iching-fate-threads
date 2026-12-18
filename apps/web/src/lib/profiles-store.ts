import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { baziCharts, profiles } from '@/db/schema';
import type { Actor } from '@/lib/access/actor';
import { canManageProfile, isOwner } from '@/lib/access/ownership';
import { getBaziChartById } from '@/lib/store';

export type ProfileRelationType = 'self' | 'partner' | 'family' | 'friend';
export type ProfileGender = 'male' | 'female' | 'unspecified';

export interface StoredProfile {
  id: string;
  ownerUserId: string;
  label: string;
  relationType: ProfileRelationType;
  gender: ProfileGender | null;
  isPrimary: boolean;
  latestChartId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProfileSummary extends StoredProfile {
  chartSummary: {
    dayMasterStemZh: string;
    dayMasterStemEn: string;
    lunarNewYearZodiac: string;
    liChunYearBranchAnimal: string;
    pillarCount: number;
    sellability: string;
  } | null;
}

const g = globalThis as unknown as { __ichingProfilesMem?: Map<string, StoredProfile> };
function pmem(): Map<string, StoredProfile> {
  if (!g.__ichingProfilesMem) g.__ichingProfilesMem = new Map();
  return g.__ichingProfilesMem;
}

export function __resetProfilesMemoryForTests(): void {
  g.__ichingProfilesMem = new Map();
}

function mapProfileRow(row: typeof profiles.$inferSelect): StoredProfile {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    label: row.label,
    relationType: row.relationType as ProfileRelationType,
    gender: (row.gender as ProfileGender | null) ?? null,
    isPrimary: row.isPrimary,
    latestChartId: row.latestChartId ?? null,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getProfileById(id: string): Promise<StoredProfile | null> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
      .limit(1);
    return rows[0] ? mapProfileRow(rows[0]) : null;
  }
  const rec = pmem().get(id);
  return rec && !rec.deletedAt ? rec : null;
}

export async function listProfilesByUser(userId: string): Promise<ProfileSummary[]> {
  const db = getDb();
  let list: StoredProfile[];
  if (db) {
    const rows = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.ownerUserId, userId), isNull(profiles.deletedAt)))
      .orderBy(desc(profiles.isPrimary), asc(profiles.createdAt));
    list = rows.map(mapProfileRow);
  } else {
    list = [...pmem().values()]
      .filter((p) => p.ownerUserId === userId && !p.deletedAt)
      .sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });
  }

  const summaries: ProfileSummary[] = [];
  for (const p of list) {
    let chartSummary: ProfileSummary['chartSummary'] = null;
    if (p.latestChartId) {
      const c = await getBaziChartById(p.latestChartId);
      if (c && c.userId === userId) {
        const snap = c.chartSnapshot;
        chartSummary = {
          dayMasterStemZh: snap.dayMaster?.stemZh ?? '',
          dayMasterStemEn: snap.dayMaster?.stemEn ?? '',
          lunarNewYearZodiac: snap.zodiac?.lunarNewYearZodiac ?? '',
          liChunYearBranchAnimal: snap.zodiac?.liChunYearBranchAnimal ?? '',
          pillarCount: snap.pillarCount,
          sellability: snap.sellability,
        };
      }
    }
    summaries.push({ ...p, chartSummary });
  }
  return summaries;
}

export async function createProfile(
  actor: Actor,
  input: {
    label: string;
    relationType?: ProfileRelationType;
    gender?: ProfileGender | null;
    isPrimary?: boolean;
    latestChartId?: string | null;
  },
): Promise<{ ok: true; profile: StoredProfile } | { ok: false; status: number; error: string }> {
  if (!actor.userId) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }
  const userId = actor.userId;

  if (input.latestChartId) {
    const chart = await getBaziChartById(input.latestChartId);
    if (!chart || !isOwner(actor, chart.userId)) {
      return { ok: false, status: 403, error: 'Chart does not belong to current account.' };
    }
  }

  const isPrimary = Boolean(input.isPrimary);
  const relationType = input.relationType ?? (isPrimary ? 'self' : 'family');
  const now = new Date();
  const db = getDb();

  if (db) {
    const created = await db.transaction(async (tx) => {
      if (isPrimary) {
        await tx
          .update(profiles)
          .set({ isPrimary: false, updatedAt: now })
          .where(
            and(
              eq(profiles.ownerUserId, userId),
              eq(profiles.isPrimary, true),
              isNull(profiles.deletedAt),
            ),
          );
      }
      const [row] = await tx
        .insert(profiles)
        .values({
          ownerUserId: userId,
          label: input.label.trim(),
          relationType,
          gender: input.gender ?? null,
          isPrimary,
          latestChartId: input.latestChartId ?? null,
        })
        .returning();
      if (input.latestChartId) {
        await tx
          .update(baziCharts)
          .set({ profileId: row.id })
          .where(and(eq(baziCharts.id, input.latestChartId), eq(baziCharts.userId, userId)));
      }
      return mapProfileRow(row);
    });
    return { ok: true, profile: created };
  }

  if (isPrimary) {
    for (const p of pmem().values()) {
      if (p.ownerUserId === userId && p.isPrimary && !p.deletedAt) {
        p.isPrimary = false;
        p.updatedAt = now;
      }
    }
  }
  const profile: StoredProfile = {
    id: randomUUID(),
    ownerUserId: userId,
    label: input.label.trim(),
    relationType,
    gender: input.gender ?? null,
    isPrimary,
    latestChartId: input.latestChartId ?? null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  pmem().set(profile.id, profile);
  if (input.latestChartId) {
    const chart = await getBaziChartById(input.latestChartId);
    if (chart && chart.userId === userId) {
      chart.profileId = profile.id;
    }
  }
  return { ok: true, profile };
}

export async function updateProfile(
  actor: Actor,
  profileId: string,
  patch: {
    label?: string;
    relationType?: ProfileRelationType;
    gender?: ProfileGender | null;
    isPrimary?: boolean;
    latestChartId?: string | null;
  },
): Promise<{ ok: true; profile: StoredProfile } | { ok: false; status: number; error: string }> {
  const existing = await getProfileById(profileId);
  if (!existing || !canManageProfile(actor, existing)) {
    return { ok: false, status: 404, error: 'Profile not found.' };
  }
  const userId = actor.userId!;

  if (patch.latestChartId) {
    const chart = await getBaziChartById(patch.latestChartId);
    if (!chart || !isOwner(actor, chart.userId)) {
      return { ok: false, status: 403, error: 'Chart does not belong to current account.' };
    }
  }

  const now = new Date();
  const db = getDb();

  if (db) {
    const updated = await db.transaction(async (tx) => {
      if (patch.isPrimary === true && !existing.isPrimary) {
        await tx
          .update(profiles)
          .set({ isPrimary: false, updatedAt: now })
          .where(
            and(
              eq(profiles.ownerUserId, userId),
              eq(profiles.isPrimary, true),
              isNull(profiles.deletedAt),
            ),
          );
      }
      const [row] = await tx
        .update(profiles)
        .set({
          ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
          ...(patch.relationType !== undefined ? { relationType: patch.relationType } : {}),
          ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
          ...(patch.isPrimary !== undefined ? { isPrimary: patch.isPrimary } : {}),
          ...(patch.latestChartId !== undefined ? { latestChartId: patch.latestChartId } : {}),
          updatedAt: now,
        })
        .where(eq(profiles.id, profileId))
        .returning();
      if (patch.latestChartId) {
        await tx
          .update(baziCharts)
          .set({ profileId })
          .where(and(eq(baziCharts.id, patch.latestChartId), eq(baziCharts.userId, userId)));
      }
      return mapProfileRow(row);
    });
    return { ok: true, profile: updated };
  }

  if (patch.isPrimary === true && !existing.isPrimary) {
    for (const p of pmem().values()) {
      if (p.ownerUserId === userId && p.isPrimary && !p.deletedAt) {
        p.isPrimary = false;
        p.updatedAt = now;
      }
    }
  }
  if (patch.label !== undefined) existing.label = patch.label.trim();
  if (patch.relationType !== undefined) existing.relationType = patch.relationType;
  if (patch.gender !== undefined) existing.gender = patch.gender;
  if (patch.isPrimary !== undefined) existing.isPrimary = patch.isPrimary;
  if (patch.latestChartId !== undefined) existing.latestChartId = patch.latestChartId;
  existing.updatedAt = now;

  if (patch.latestChartId) {
    const chart = await getBaziChartById(patch.latestChartId);
    if (chart && chart.userId === userId) {
      chart.profileId = profileId;
    }
  }
  return { ok: true, profile: existing };
}

export async function deleteProfile(
  actor: Actor,
  profileId: string,
): Promise<{ ok: true } | { ok: false; status: number; code?: string; error: string }> {
  const existing = await getProfileById(profileId);
  if (!existing || !canManageProfile(actor, existing)) {
    return { ok: false, status: 404, error: 'Profile not found.' };
  }
  if (existing.isPrimary) {
    return {
      ok: false,
      status: 400,
      code: 'PRIMARY_PROFILE_PROTECTED',
      error: 'Primary profile cannot be deleted.',
    };
  }

  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(profiles)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(profiles.id, profileId));
    return { ok: true };
  }
  existing.deletedAt = now;
  existing.updatedAt = now;
  return { ok: true };
}

export async function purgeProfilesByUser(userId: string): Promise<number> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(profiles)
      .set({ deletedAt: now, isPrimary: false, latestChartId: null, updatedAt: now })
      .where(and(eq(profiles.ownerUserId, userId), isNull(profiles.deletedAt)))
      .returning({ id: profiles.id });
    return updated.length;
  }
  let count = 0;
  for (const p of pmem().values()) {
    if (p.ownerUserId === userId && !p.deletedAt) {
      p.deletedAt = now;
      p.isPrimary = false;
      p.latestChartId = null;
      p.updatedAt = now;
      count += 1;
    }
  }
  return count;
}
