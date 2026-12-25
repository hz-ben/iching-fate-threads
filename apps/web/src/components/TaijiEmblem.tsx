'use client';

import React from 'react';

export type TaijiMode = 'still' | 'breathing' | 'casting';

interface TaijiEmblemProps {
  mode?: TaijiMode;
  size?: number;
  surface?: 'light' | 'dark';
  showTrigrams?: boolean;
  spinCore?: boolean;
  hoveredHalf?: 'yin' | 'yang' | null;
  className?: string;
}

const TRIGRAMS = ['☰', '☱', '☲', '☳', '☴', '☵', '☶', '☷'];

/**
 * High-contrast monochrome Taiji & Bagua geometric SVG.
 * Pure SVG with subtle CSS rotation; zero external image assets required.
 */
export function TaijiEmblem({
  mode = 'breathing',
  size = 240,
  surface = 'light',
  showTrigrams = true,
  spinCore = true,
  hoveredHalf = null,
  className = '',
}: TaijiEmblemProps) {
  const isLight = surface === 'light';
  const ringStroke = isLight ? 'rgba(17, 17, 17, 0.2)' : 'rgba(255, 255, 255, 0.2)';
  const glyphPrimary = isLight ? '#111111' : '#ffffff';
  const glyphSecondary = isLight ? 'rgba(17, 17, 17, 0.45)' : 'rgba(255, 255, 255, 0.45)';
  const rimStroke = isLight ? '#111111' : 'rgba(255, 255, 255, 0.85)';
  const yangFill = hoveredHalf === 'yang' ? '#f2f2ef' : '#ffffff';
  const yinFill = hoveredHalf === 'yin' ? '#262626' : '#111111';

  const spinDuration =
    mode === 'casting' ? '14s' : mode === 'breathing' ? '72s' : '0s';

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 320 320"
        width={size}
        height={size}
        className="overflow-visible"
      >
        <circle
          cx="160"
          cy="160"
          r="154"
          fill="none"
          stroke={ringStroke}
          strokeWidth="0.75"
          strokeDasharray="2 6"
        />
        <circle
          cx="160"
          cy="160"
          r="126"
          fill="none"
          stroke={ringStroke}
          strokeWidth="0.75"
        />

        {showTrigrams && (
          <g
            className="taiji-spin-ring"
            style={{
              transformOrigin: '160px 160px',
              animation:
                spinDuration !== '0s'
                  ? `spin ${spinDuration} linear infinite`
                  : undefined,
            }}
          >
            {TRIGRAMS.map((glyph, idx) => {
              const angleDeg = idx * 45 - 90;
              const rad = (angleDeg * Math.PI) / 180;
              const r = 140;
              const x = 160 + r * Math.cos(rad);
              const y = 160 + r * Math.sin(rad);
              return (
                <text
                  key={glyph}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="13"
                  fill={idx % 2 === 0 ? glyphPrimary : glyphSecondary}
                  style={{
                    transform: `rotate(${angleDeg + 90}deg)`,
                    transformOrigin: `${x}px ${y}px`,
                  }}
                >
                  {glyph}
                </text>
              );
            })}
          </g>
        )}

        <g
          className={spinCore ? 'taiji-spin-ring' : undefined}
          style={{
            transformOrigin: '160px 160px',
            animation:
              spinCore && mode === 'casting'
                ? 'spin 9s linear infinite reverse'
                : spinCore && mode === 'breathing'
                  ? 'spin 96s linear infinite reverse'
                  : undefined,
          }}
        >
          <circle
            cx="160"
            cy="160"
            r="88"
            fill={yinFill}
            stroke={rimStroke}
            strokeWidth="1.5"
            className="transition-colors duration-150"
          />
          <path
            d="M 160 72 A 88 88 0 0 1 160 248 A 44 44 0 0 1 160 160 A 44 44 0 0 0 160 72 Z"
            fill={yangFill}
            className="transition-colors duration-150"
          />
          <circle cx="160" cy="116" r="10.5" fill={yinFill} />
          <circle cx="160" cy="204" r="10.5" fill={yangFill} />
        </g>

        <line x1="160" y1="0" x2="160" y2="14" stroke={ringStroke} strokeWidth="1" />
        <line x1="160" y1="306" x2="160" y2="320" stroke={ringStroke} strokeWidth="1" />
        <line x1="0" y1="160" x2="14" y2="160" stroke={ringStroke} strokeWidth="1" />
        <line x1="306" y1="160" x2="320" y2="160" stroke={ringStroke} strokeWidth="1" />
      </svg>
    </div>
  );
}
