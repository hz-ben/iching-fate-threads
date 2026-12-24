import React from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * Orbital Taiji (天文准星太极) brand mark.
 * Crisp monochrome Taiji with a single vermilion dot, outer dashed celestial ring,
 * and 4 cardinal astronomical crosshair ticks.
 */
export function BrandLogo({ size = 30, className = '' }: BrandLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {/* Outer dashed orbital ring */}
      <circle
        cx="32"
        cy="32"
        r="25"
        stroke="#111111"
        strokeOpacity="0.32"
        strokeWidth="1.6"
        strokeDasharray="2.5 4.2"
      />

      {/* Four cardinal astronomical crosshair ticks */}
      <line x1="32" y1="3.5" x2="32" y2="9.5" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="32" y1="54.5" x2="32" y2="60.5" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="3.5" y1="32" x2="9.5" y2="32" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="54.5" y1="32" x2="60.5" y2="32" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />

      {/* Inner Taiji disc (white base) */}
      <circle cx="32" cy="32" r="18" fill="#FFFFFF" />

      {/* Black Yin half: left outer arc + lower white bulge + upper black bulge */}
      <path
        d="M 32 14 A 18 18 0 0 0 32 50 A 9 9 0 0 1 32 32 A 9 9 0 0 0 32 14 Z"
        fill="#111111"
      />

      {/* Single vermilion accent dot in upper Yin lobe */}
      <circle cx="32" cy="23" r="3.4" fill="#A43D27" />

      {/* Crisp Taiji outer border */}
      <circle cx="32" cy="32" r="18" stroke="#111111" strokeWidth="1.6" />
    </svg>
  );
}
