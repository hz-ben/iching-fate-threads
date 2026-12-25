import { useId } from 'react';

export function InkWashBackdrop() {
  const uid = useId().replace(/:/g, '');
  const blurId = `ink-smoke-blur-${uid}`;
  const grad1Id = `ink-ribbon-grad-1-${uid}`;
  const grad2Id = `ink-ribbon-grad-2-${uid}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none print:hidden"
    >
      {/* Drifting soft pale-ink clouds (moderate blur so silhouette and motion stay perceptible) */}
      <div
        className="ink-drift-a absolute -top-20 -left-16 w-[42rem] h-[18rem] rounded-full blur-2xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(64, 72, 84, 0.20) 0%, rgba(88, 98, 112, 0.10) 46%, transparent 74%)',
        }}
      />
      <div
        className="ink-drift-b absolute top-[20%] -right-16 w-[44rem] h-[19rem] rounded-full blur-2xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(76, 86, 98, 0.18) 0%, rgba(112, 122, 136, 0.09) 48%, transparent 74%)',
        }}
      />
      <div
        className="ink-drift-c absolute bottom-[-6%] left-[12%] w-[40rem] h-[17rem] rounded-full blur-2xl"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(72, 82, 94, 0.16) 0%, rgba(108, 118, 132, 0.08) 50%, transparent 75%)',
        }}
      />

      {/* Flowing translucent ink-smoke ribbons for unmistakable water-ink drift */}
      <svg
        viewBox="0 0 1440 720"
        preserveAspectRatio="xMidYMid slice"
        className="ink-ribbon-flow absolute inset-0 w-full h-full"
      >
        <defs>
          <filter id={blurId} x="-15%" y="-15%" width="130%" height="130%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
          <linearGradient id={grad1Id} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#4b5563" stopOpacity="0" />
            <stop offset="30%" stopColor="#4b5563" stopOpacity="0.16" />
            <stop offset="65%" stopColor="#6b7280" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#4b5563" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={grad2Id} x1="100%" y1="0%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#374151" stopOpacity="0" />
            <stop offset="35%" stopColor="#4b5563" stopOpacity="0.14" />
            <stop offset="72%" stopColor="#6b7280" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#374151" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g filter={`url(#${blurId})`}>
          <path
            d="M -120 210 C 160 110, 420 290, 740 185 C 1020 95, 1240 245, 1560 150 L 1560 270 C 1220 340, 980 210, 720 295 C 400 395, 160 225, -120 315 Z"
            fill={`url(#${grad1Id})`}
          />
          <path
            d="M -120 510 C 200 420, 460 575, 790 475 C 1080 390, 1280 540, 1560 445 L 1560 555 C 1260 635, 1030 505, 760 585 C 440 675, 190 525, -120 605 Z"
            fill={`url(#${grad2Id})`}
          />
        </g>
      </svg>
    </div>
  );
}
