import { notFound } from 'next/navigation';
import { GuideDetailClient } from '@/components/GuideDetailClient';
import { getActiveSiteContentBySlug, listActiveSiteContents } from '@/lib/content-store';

export const dynamic = 'force-dynamic';

export default async function GuideDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const decodedSlug = decodeURIComponent(slug);
  const [guide, relatedGuides] = await Promise.all([
    getActiveSiteContentBySlug(decodedSlug),
    listActiveSiteContents({ contentType: 'guide', limit: 6 }).catch(() => []),
  ]);

  if (!guide) {
    notFound();
  }

  return <GuideDetailClient guide={guide} relatedGuides={relatedGuides} />;
}
