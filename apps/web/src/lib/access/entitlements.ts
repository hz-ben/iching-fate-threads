import {
  findActiveOrderForChartProduct,
  type StoredOrder,
  type StoredReportJob,
} from '@/lib/store-commercial';
import type { ReportProductType } from '@/lib/products';
import type { Actor } from './actor';
import { isOwner } from './ownership';

export function isOrderEntitled(
  order: Pick<StoredOrder, 'deletedAt' | 'entitlementStatus'>,
): boolean {
  return !order.deletedAt && order.entitlementStatus === 'active';
}

export function canReadReport(
  actor: Actor,
  order: Pick<StoredOrder, 'userId' | 'deletedAt' | 'entitlementStatus'>,
  validReportToken: boolean,
): boolean {
  if (!isOrderEntitled(order)) return false;
  return isOwner(actor, order.userId) || validReportToken;
}

export function canReadDeliveredReport(
  actor: Actor,
  order: Pick<StoredOrder, 'userId' | 'deletedAt' | 'entitlementStatus'>,
  job: Pick<StoredReportJob, 'status'> | null,
  validReportToken: boolean,
): boolean {
  return job?.status === 'ready' && canReadReport(actor, order, validReportToken);
}

export async function hasReportAccess(
  actor: Actor,
  chartId: string,
  productType: ReportProductType,
): Promise<boolean> {
  if (!actor.userId) return false;
  const order = await findActiveOrderForChartProduct(actor.userId, chartId, productType);
  return order !== null;
}
