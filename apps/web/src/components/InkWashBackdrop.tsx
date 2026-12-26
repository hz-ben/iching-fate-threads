'use client';

import { useEffect, useRef } from 'react';

interface InkPlume {
  /** Relative vertical anchor (0..1 of container height) */
  yRatio: number;
  /** Primary wave amplitude (px) */
  amp1: number;
  /** Secondary harmonic amplitude (px) */
  amp2: number;
  /** Primary spatial frequency */
  freq1: number;
  /** Secondary spatial frequency */
  freq2: number;
  /** Traveling wave speed (rad/sec) */
  speed1: number;
  /** Secondary wave speed (rad/sec) */
  speed2: number;
  /** Phase offset */
  phase: number;
  /** Base half-thickness of the outer diffused ink cloud (px) */
  baseRadius: number;
  /** How much the thickness swells/pinches along the plume (0..1) */
  swellRatio: number;
  /** Spatial frequency of thickness swelling */
  swellFreq: number;
  /** Peak opacity of the outer water-ink diffusion */
  outerAlpha: number;
  /** Peak opacity of the inner deeper ink heart */
  innerAlpha: number;
  /** Horizontal span start/end ratio */
  xStart: number;
  xEnd: number;
}

const INK_PLUMES: InkPlume[] = [
  {
    yRatio: 0.17,
    amp1: 30,
    amp2: 14,
    freq1: 0.0029,
    freq2: 0.0067,
    speed1: 0.32,
    speed2: 0.19,
    phase: 0.3,
    baseRadius: 34,
    swellRatio: 0.55,
    swellFreq: 0.0042,
    outerAlpha: 0.055,
    innerAlpha: 0.075,
    xStart: -0.08,
    xEnd: 1.08,
  },
  {
    yRatio: 0.28,
    amp1: 22,
    amp2: 11,
    freq1: 0.0036,
    freq2: 0.0079,
    speed1: 0.25,
    speed2: -0.17,
    phase: 1.9,
    baseRadius: 24,
    swellRatio: 0.6,
    swellFreq: 0.0051,
    outerAlpha: 0.045,
    innerAlpha: 0.06,
    xStart: 0.02,
    xEnd: 1.0,
  },
  {
    yRatio: 0.48,
    amp1: 38,
    amp2: 15,
    freq1: 0.0025,
    freq2: 0.0059,
    speed1: 0.28,
    speed2: 0.18,
    phase: 3.2,
    baseRadius: 42,
    swellRatio: 0.58,
    swellFreq: 0.0038,
    outerAlpha: 0.058,
    innerAlpha: 0.08,
    xStart: -0.1,
    xEnd: 1.1,
  },
  {
    yRatio: 0.58,
    amp1: 26,
    amp2: 12,
    freq1: 0.0033,
    freq2: 0.0072,
    speed1: 0.22,
    speed2: -0.15,
    phase: 4.6,
    baseRadius: 28,
    swellRatio: 0.62,
    swellFreq: 0.0049,
    outerAlpha: 0.042,
    innerAlpha: 0.058,
    xStart: -0.04,
    xEnd: 1.04,
  },
  {
    yRatio: 0.8,
    amp1: 34,
    amp2: 14,
    freq1: 0.0028,
    freq2: 0.0064,
    speed1: 0.3,
    speed2: 0.16,
    phase: 5.5,
    baseRadius: 36,
    swellRatio: 0.56,
    swellFreq: 0.0044,
    outerAlpha: 0.052,
    innerAlpha: 0.072,
    xStart: -0.08,
    xEnd: 1.08,
  },
];

export function InkWashBackdrop({ fixed = true }: { fixed?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const parent = fixed ? null : canvas.parentElement;
    if (!fixed && !parent) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let elapsed = 0;
    let lastNow = performance.now();

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resize() {
      if (!canvas || !ctx) return;
      if (fixed) {
        width = Math.max(1, window.innerWidth + 48);
        height = Math.max(1, window.innerHeight + 48);
      } else if (parent) {
        const rect = parent.getBoundingClientRect();
        width = Math.max(1, Math.floor(rect.width) + 48);
        height = Math.max(1, Math.floor(rect.height) + 48);
      }
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawOrganicRibbon(
      pts: Array<{ x: number; y: number; r: number }>,
      radiusScale: number,
      fillStyle: CanvasGradient,
    ) {
      if (!ctx || pts.length < 2) return;
      ctx.beginPath();

      // Upper contour (left -> right)
      ctx.moveTo(pts[0].x, pts[0].y - pts[0].r * radiusScale);
      for (let i = 1; i < pts.length - 1; i++) {
        const xMid = (pts[i].x + pts[i + 1].x) * 0.5;
        const yMid =
          (pts[i].y - pts[i].r * radiusScale + (pts[i + 1].y - pts[i + 1].r * radiusScale)) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y - pts[i].r * radiusScale, xMid, yMid);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y - last.r * radiusScale);

      // Lower contour (right -> left)
      ctx.lineTo(last.x, last.y + last.r * radiusScale);
      for (let i = pts.length - 2; i >= 1; i--) {
        const xMid = (pts[i].x + pts[i - 1].x) * 0.5;
        const yMid =
          (pts[i].y + pts[i].r * radiusScale + (pts[i - 1].y + pts[i - 1].r * radiusScale)) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y + pts[i].r * radiusScale, xMid, yMid);
      }
      ctx.lineTo(pts[0].x, pts[0].y + pts[0].r * radiusScale);
      ctx.closePath();

      ctx.fillStyle = fillStyle;
      ctx.fill();
    }

    function drawPlume(plume: InkPlume, t: number) {
      if (!ctx) return;
      const x0 = width * plume.xStart;
      const x1 = width * plume.xEnd;
      const baseY = height * plume.yRatio;
      const steps = Math.max(44, Math.min(96, Math.floor(width / 18)));
      const dx = (x1 - x0) / steps;

      const pts: Array<{ x: number; y: number; r: number }> = [];
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const x = x0 + i * dx;
        const y =
          baseY +
          Math.sin(x * plume.freq1 - t * plume.speed1 + plume.phase) * plume.amp1 +
          Math.sin(x * plume.freq2 + t * plume.speed2 + plume.phase * 1.3) * plume.amp2;

        // Smooth taper to 0 at both ends + organic swelling/pinching like ink in water
        const edgeFade = Math.sin(frac * Math.PI);
        const swell =
          1 + plume.swellRatio * Math.sin(x * plume.swellFreq - t * (plume.speed1 * 0.72) + plume.phase * 2.1);
        const r = Math.max(2, plume.baseRadius * edgeFade * swell);
        pts.push({ x, y, r });
      }

      // Drifting ink density focal stops along the plume
      const focusA = 0.24 + 0.14 * Math.sin(t * 0.26 + plume.phase);
      const focusB = 0.70 + 0.14 * Math.cos(t * 0.21 + plume.phase);

      // Layer 1: Wide outer ink-water diffusion cloud (deep sumi-e ink diluted in water)
      const outerGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      outerGrad.addColorStop(0, 'rgba(18, 22, 28, 0)');
      outerGrad.addColorStop(Math.max(0.08, focusA), `rgba(20, 24, 30, ${plume.outerAlpha})`);
      outerGrad.addColorStop(Math.min(0.92, focusB), `rgba(38, 44, 52, ${plume.outerAlpha * 0.8})`);
      outerGrad.addColorStop(1, 'rgba(18, 22, 28, 0)');
      drawOrganicRibbon(pts, 1.35, outerGrad);

      // Layer 2: Mid-body diffusing ink plume
      const midGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      midGrad.addColorStop(0, 'rgba(14, 17, 22, 0)');
      midGrad.addColorStop(Math.max(0.1, focusA + 0.04), `rgba(14, 17, 22, ${plume.innerAlpha * 0.65})`);
      midGrad.addColorStop(Math.min(0.9, focusB - 0.04), `rgba(28, 33, 40, ${plume.innerAlpha * 0.5})`);
      midGrad.addColorStop(1, 'rgba(14, 17, 22, 0)');
      drawOrganicRibbon(pts, 0.75, midGrad);

      // Layer 3: Soft concentrated ink heart (swelling cloud core, never a hard wire line)
      const heartGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      heartGrad.addColorStop(0, 'rgba(10, 12, 16, 0)');
      heartGrad.addColorStop(Math.max(0.12, focusA), `rgba(10, 12, 16, ${plume.innerAlpha})`);
      heartGrad.addColorStop(Math.min(0.88, focusB), `rgba(22, 26, 32, ${plume.innerAlpha * 0.72})`);
      heartGrad.addColorStop(1, 'rgba(10, 12, 16, 0)');
      drawOrganicRibbon(pts, 0.36, heartGrad);
    }

    function render(now: number) {
      if (!ctx) return;
      const dt = Math.min(Math.max((now - lastNow) * 0.001, 0), 0.05);
      lastNow = now;
      elapsed += dt;

      ctx.clearRect(0, 0, width, height);
      for (const plume of INK_PLUMES) {
        drawPlume(plume, elapsed);
      }
      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(render);
      }
    }

    resize();
    render(lastNow);

    const handleResize = () => {
      resize();
      if (reducedMotion) {
        render(lastNow);
      }
    };

    let observer: ResizeObserver | null = null;
    if (fixed) {
      window.addEventListener('resize', handleResize);
    } else if (parent) {
      observer = new ResizeObserver(handleResize);
      observer.observe(parent);
    }

    function handleVisibilityChange() {
      if (reducedMotion) return;
      if (document.hidden) {
        window.cancelAnimationFrame(rafId);
      } else {
        lastNow = performance.now();
        rafId = window.requestAnimationFrame(render);
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (fixed) {
        window.removeEventListener('resize', handleResize);
      }
      observer?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [fixed]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        fixed
          ? 'pointer-events-none fixed -inset-6 z-0 w-[calc(100vw+3rem)] h-[calc(100vh+3rem)] blur-[14px] select-none print:hidden'
          : 'pointer-events-none absolute -inset-6 w-[calc(100%+3rem)] h-[calc(100%+3rem)] blur-[14px] select-none print:hidden'
      }
    />
  );
}
