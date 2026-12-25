import { SettingClient } from '@/components/SettingClient';
import { resolveActorFromNextCookies } from '@/lib/access/actor';
import { buildMeOverview } from '@/lib/me-overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export default async function ProfilesPage() {
  const actor = await resolveActorFromNextCookies();
  const initialOverview = await buildMeOverview(actor);
  return <SettingClient initialOverview={initialOverview} view="profiles" />;
}
