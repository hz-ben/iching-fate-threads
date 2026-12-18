import type { StoredBaziChart } from '@/lib/store';
import type { StoredIChingSession } from '@/lib/iching-store';
import type { StoredOrder, StoredReportJob } from '@/lib/store-commercial';
import type { Actor } from './actor';

/**
 * Core ownership guard: nullable identity fields MUST verify actor.userId !== null first
 * so two anonymous entities (null === null) never match (P1-1).
 */
export function isOwner(actor: Actor, ownerUserId: string | null | undefined): boolean {
  return actor.userId !== null && actor.userId === (ownerUserId ?? null);
}

/**
 * Anonymous visitor ownership applies ONLY when the asset has not yet been claimed by an account.
 */
export function isAnonymousAssetOwner(
  actor: Actor,
  ownerUserId: string | null | undefined,
  assetVisitorTokenHash: string | null | undefined,
): boolean {
  if ((ownerUserId ?? null) !== null) return false;
  return (
    actor.visitorTokenHash !== null &&
    actor.visitorTokenHash === (assetVisitorTokenHash ?? null)
  );
}

export function canReadChart(
  actor: Actor,
  chart: Pick<StoredBaziChart, 'userId' | 'visitorTokenHash' | 'deletedAt'>,
): boolean {
  if (chart.deletedAt) return false;
  return (
    isOwner(actor, chart.userId) ||
    isAnonymousAssetOwner(actor, chart.userId, chart.visitorTokenHash)
  );
}

export function canReadReading(
  actor: Actor,
  reading: Pick<StoredIChingSession, 'userId' | 'visitorTokenHash' | 'deletedAt'>,
): boolean {
  if (reading.deletedAt) return false;
  return (
    isOwner(actor, reading.userId) ||
    isAnonymousAssetOwner(actor, reading.userId, reading.visitorTokenHash)
  );
}

export function canManageReading(
  actor: Actor,
  reading: Pick<StoredIChingSession, 'userId' | 'visitorTokenHash' | 'deletedAt'>,
): boolean {
  return canReadReading(actor, reading);
}

export function canManageProfile(
  actor: Actor,
  profile: { ownerUserId: string | null; deletedAt?: Date | null },
): boolean {
  if (profile.deletedAt) return false;
  return isOwner(actor, profile.ownerUserId);
}

export function canReadOrder(
  actor: Actor,
  order: Pick<StoredOrder, 'userId' | 'deletedAt'>,
  validOrderSession: boolean,
  validReportToken: boolean,
): boolean {
  if (order.deletedAt) return false;
  return isOwner(actor, order.userId) || validOrderSession || validReportToken;
}

export function canRefundOrder(
  actor: Actor,
  order: Pick<StoredOrder, 'userId' | 'deletedAt'>,
  job: Pick<StoredReportJob, 'status'> | null,
  validOrderSession: boolean,
  isOpsAdmin: boolean,
): boolean {
  if (order.deletedAt) return false;
  if (isOpsAdmin) return true;
  return (isOwner(actor, order.userId) || validOrderSession) && job?.status === 'failed_terminal';
}
