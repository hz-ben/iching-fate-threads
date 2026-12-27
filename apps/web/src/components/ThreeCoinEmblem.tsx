'use client';

import { useEffect, useId, useRef, useState } from 'react';

interface ThreeCoinEmblemProps {
  casting?: boolean;
  size?: number;
  interactive?: boolean;
  className?: string;
}

interface CoinConfig {
  x: number;
  y: number;
  r: number;
  floatClass: string;
  variant: 'yang' | 'yin';
}

const COINS: CoinConfig[] = [
  { x: 72, y: 51, r: 18, floatClass: 'coin-float-1', variant: 'yang' },
  { x: 51, y: 86, r: 17, floatClass: 'coin-float-2', variant: 'yin' },
  { x: 93, y: 86, r: 17, floatClass: 'coin-float-3', variant: 'yang' },
];

const CARDINAL_ANGLES = [0, 90, 180, 270];
const TICK_ANGLES = Array.from({ length: 12 }, (_, idx) => idx * 30);

/**
 * Original minimalist three-coin casting emblem in antique-brass & editorial ink style.
 * Pure SVG + CSS keyframes; zero external image assets.
 */
export function ThreeCoinEmblem({
  casting = false,
  size = 124,
  interactive = true,
  className = '',
}: ThreeCoinEmblemProps) {
  const gradId = useId();
  const [manualToss, setManualToss] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const isCasting = casting || manualToss;
  const ringDuration = isCasting ? '10s' : '68s';

  function handleTriggerToss() {
    if (!interactive || isCasting) return;
    setManualToss(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setManualToss(false);
    }, 1350);
  }

  const cx = 72;
  const cy = 72;

  const svg = (
    <svg
      viewBox="0 0 144 144"
      width={size}
      height={size}
      className={`overflow-visible select-none ${isCasting ? 'coins-casting' : ''}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f3e5c8" />
          <stop offset="52%" stopColor="#d8be8f" />
          <stop offset="100%" stopColor="#b59461" />
        </linearGradient>
      </defs>

      {/* Outer slow compass ring */}
      <g
        className="taiji-spin-ring"
        style={{
          transformOrigin: `${cx}px ${cy}px`,
          animation: `spin ${ringDuration} linear infinite`,
        }}
      >
        <circle cx={cx} cy={cy} r="68" fill="none" stroke="rgba(26, 29, 33, 0.16)" strokeWidth="0.85" />
        <circle
          cx={cx}
          cy={cy}
          r="60"
          fill="none"
          stroke="rgba(26, 29, 33, 0.13)"
          strokeWidth="0.75"
          strokeDasharray="2 5"
        />
        {TICK_ANGLES.map((angle) => (
          <line
            key={angle}
            x1={cx}
            y1={cy - 64}
            x2={cx}
            y2={cy - 68}
            stroke="rgba(26, 29, 33, 0.25)"
            strokeWidth="0.9"
            transform={`rotate(${angle} ${cx} ${cy})`}
          />
        ))}
      </g>

      {/* Inner static geometry with vermilion cardinal diamonds */}
      <g>
        <circle cx={cx} cy={cy} r="50.5" fill="none" stroke="rgba(26, 29, 33, 0.14)" strokeWidth="0.75" />
        <polygon
          points={`${cx},${cy - 50.5} ${cx + 50.5},${cy} ${cx},${cy + 50.5} ${cx - 50.5},${cy}`}
          fill="none"
          stroke="rgba(26, 29, 33, 0.08)"
          strokeWidth="0.75"
        />
        {CARDINAL_ANGLES.map((deg) => (
          <g key={deg} transform={`rotate(${deg} ${cx} ${cy})`}>
            <polygon
              points={`${cx},${cy - 54} ${cx + 2.4},${cy - 50.5} ${cx},${cy - 47} ${cx - 2.4},${cy - 50.5}`}
              fill="#a43d27"
              opacity="0.78"
            />
          </g>
        ))}
      </g>

      {/* Three square-hole traditional coins in a balanced triad */}
      {COINS.map((coin) => {
        const hole = coin.r * 0.34;
        const innerR = coin.r * 0.78;
        return (
          <g key={`${coin.x}-${coin.y}`} className={`coin-motion ${coin.floatClass}`}>
            <circle cx={coin.x + 0.8} cy={coin.y + 2.2} r={coin.r} fill="rgba(26, 29, 33, 0.12)" />
            <circle cx={coin.x} cy={coin.y} r={coin.r} fill={`url(#${gradId})`} stroke="#6d5232" strokeWidth="1.25" />
            <circle
              cx={coin.x}
              cy={coin.y}
              r={innerR}
              fill="none"
              stroke="rgba(109, 82, 50, 0.45)"
              strokeWidth="0.75"
            />

            {coin.variant === 'yang' ? (
              <>
                <line
                  x1={coin.x}
                  y1={coin.y - coin.r * 0.62}
                  x2={coin.x}
                  y2={coin.y - coin.r * 0.44}
                  stroke="#7a5c38"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                <line
                  x1={coin.x}
                  y1={coin.y + coin.r * 0.44}
                  x2={coin.x}
                  y2={coin.y + coin.r * 0.62}
                  stroke="#7a5c38"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                <line
                  x1={coin.x - coin.r * 0.62}
                  y1={coin.y}
                  x2={coin.x - coin.r * 0.44}
                  y2={coin.y}
                  stroke="#7a5c38"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                <line
                  x1={coin.x + coin.r * 0.44}
                  y1={coin.y}
                  x2={coin.x + coin.r * 0.62}
                  y2={coin.y}
                  stroke="#7a5c38"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <>
                <circle cx={coin.x} cy={coin.y - coin.r * 0.53} r="1.15" fill="#7a5c38" />
                <circle cx={coin.x} cy={coin.y + coin.r * 0.53} r="1.15" fill="#7a5c38" />
                <line
                  x1={coin.x - coin.r * 0.6}
                  y1={coin.y}
                  x2={coin.x - coin.r * 0.43}
                  y2={coin.y}
                  stroke="#7a5c38"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
                <line
                  x1={coin.x + coin.r * 0.43}
                  y1={coin.y}
                  x2={coin.x + coin.r * 0.6}
                  y2={coin.y}
                  stroke="#7a5c38"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
              </>
            )}

            <rect
              x={coin.x - hole / 2}
              y={coin.y - hole / 2}
              width={hole}
              height={hole}
              rx="0.8"
              fill="#fcfcfd"
              stroke="#5a4328"
              strokeWidth="1.15"
            />
          </g>
        );
      })}
    </svg>
  );

  if (!interactive) {
    return (
      <div className={`relative inline-flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
        {svg}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleTriggerToss}
      className={`relative inline-flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1a1d21]/40 cursor-pointer ${className}`}
      style={{ width: size, height: size }}
      aria-label="Three-coin casting emblem"
    >
      {svg}
    </button>
  );
}
