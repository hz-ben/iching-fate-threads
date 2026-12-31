import { GuidesCatalogClient } from '@/components/GuidesCatalogClient';
import { listActiveSiteContents } from '@/lib/content-store';

export const dynamic = 'force-dynamic';

export default async function GuidesPage() {
  const items = await listActiveSiteContents({ limit: 100 }).catch(() => []);
  return <GuidesCatalogClient guides={items} />;
}
