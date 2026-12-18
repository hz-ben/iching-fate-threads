import {
  claimReadingsForUser,
  clearUnownedReadingsByVisitor,
  listUnownedReadingsByVisitor,
  type IChingSessionStatus,
} from '@/lib/iching-store';
import {
  claimChartsForUser,
  clearUnownedChartsByVisitor,
  listUnownedChartsByVisitor,
} from '@/lib/store';
import type { BaziChartResult } from '@iching/core';

export interface PendingAnonymousSummary {
  chartCount: number;
  readingCount: number;
  charts: Array<{ id: string; sellability: BaziChartResult['sellability']; createdAt: Date }>;
  readings: Array<{ id: string; status: IChingSessionStatus; createdAt: Date }>;
}

/**
 * Returns ONLY sanitized metadata (IDs, timestamps, status/sellability) —
 * strictly omits questionText, birth date/time, and city (P2-2).
 */
export async function getPendingAnonymousSummary(
  visitorTokenHash: string | null,
): Promise<PendingAnonymousSummary> {
  if (!visitorTokenHash) {
    return { chartCount: 0, readingCount: 0, charts: [], readings: [] };
  }
  const [charts, readings] = await Promise.all([
    listUnownedChartsByVisitor(visitorTokenHash),
    listUnownedReadingsByVisitor(visitorTokenHash),
  ]);
  return {
    chartCount: charts.length,
    readingCount: readings.length,
    charts,
    readings,
  };
}

export async function claimAnonymousAssetsForUser(
  userId: string,
  visitorTokenHash: string | null,
  selection?: { chartIds?: string[]; readingIds?: string[] },
): Promise<{ claimedCharts: number; claimedReadings: number }> {
  if (!visitorTokenHash) {
    return { claimedCharts: 0, claimedReadings: 0 };
  }
  const [claimedCharts, claimedReadings] = await Promise.all([
    claimChartsForUser(userId, visitorTokenHash, selection?.chartIds),
    claimReadingsForUser(userId, visitorTokenHash, selection?.readingIds),
  ]);
  return { claimedCharts, claimedReadings };
}

export async function clearAnonymousAssetsForVisitor(
  visitorTokenHash: string | null,
): Promise<{ clearedCharts: number; clearedReadings: number }> {
  if (!visitorTokenHash) {
    return { clearedCharts: 0, clearedReadings: 0 };
  }
  const [clearedCharts, clearedReadings] = await Promise.all([
    clearUnownedChartsByVisitor(visitorTokenHash),
    clearUnownedReadingsByVisitor(visitorTokenHash),
  ]);
  return { clearedCharts, clearedReadings };
}
