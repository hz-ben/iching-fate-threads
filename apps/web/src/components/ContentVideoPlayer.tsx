'use client';

import { parseVideoEmbed } from '@/lib/content-i18n';

export function ContentVideoPlayer({
  videoUrl,
  posterUrl,
  title,
  className = '',
}: {
  videoUrl: string;
  posterUrl?: string | null;
  title: string;
  className?: string;
}) {
  const parsed = parseVideoEmbed(videoUrl);
  if (!parsed) return null;

  if (parsed.kind === 'iframe') {
    return (
      <div className={`relative w-full aspect-video bg-black overflow-hidden border border-[#1a1d21]/12 ${className}`}>
        <iframe
          src={parsed.src}
          title={title}
          className="w-full h-full"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    );
  }

  return (
    <div className={`relative w-full aspect-video bg-black overflow-hidden border border-[#1a1d21]/12 ${className}`}>
      <video
        src={parsed.src}
        poster={posterUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        className="w-full h-full object-contain"
      >
        <track kind="captions" />
      </video>
    </div>
  );
}
