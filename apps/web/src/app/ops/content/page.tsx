import { OpsContentManager } from '@/components/OpsContentManager';
import { isOpsAdminFromCookies } from '@/lib/ops-content-auth';

export const dynamic = 'force-dynamic';

export default async function OpsContentPage() {
  const authorized = await isOpsAdminFromCookies();
  return <OpsContentManager initialAuthorized={authorized} />;
}
