'use client';

import { useEffect, useRef } from 'react';

interface InkStrand {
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
  /** Core ink line width (px) */
  coreWidth: number;
  /** Soft ink diffusion halo width (px) */
  haloWidth: number;
  /** Peak opacity of the core ink line */
  coreAlpha: number;
  /** Peak opacity of the water-ink halo */
  haloAlpha: number;
  /** Horizontal span start/end ratio */
  xStart: number;
  xEnd: number;
}

const INK_STRANDS: InkStrand[] = [
  {
    yRatio: 0.16,
    amp1: 28,
    amp2: 12,
    freq1: 0.0032,
    freq2: 0.0071,
    speed1: 0.34,
    speed2: 0.21,
    phase: 0.2,
    coreWidth: 2.2,
    haloWidth: 22,
    coreAlpha: 0.16,
    haloAlpha: 0.045,
    xStart: -0.06,
    xEnd: 1.06,
  },
  {
    yRatio: 0.22,
    amp1: 20,
    amp2: 10,
    freq1: 0.0038,
    freq2: 0.0083,
    speed1: 0.27,
    speed2: -0.18,
    phase: 1.7,
    coreWidth: 1.4,
    haloWidth: 14,
    coreAlpha: 0.12,
    haloAlpha: 0.035,
    xStart: 0.04,
    xEnd: 0.98,
  },
  {
    yRatio: 0.46,
    amp1: 36,
    amp2: 14,
    freq1: 0.0026,
    freq2: 0.0062,
    speed1: 0.29,
    speed2: 0.19,
    phase: 3.1,
    coreWidth: 2.8,
    haloWidth: 30,
    coreAlpha: 0.15,
    haloAlpha: 0.042,
    xStart: -0.08,
    xEnd: 1.08,
  },
  {
    yRatio: 0.53,
    amp1: 24,
    amp2: 11,
    freq1: 0.0034,
    freq2: 0.0076,
    speed1: 0.23,
    speed2: -0.16,
    phase: 4.5,
    coreWidth: 1.6,
    haloWidth: 16,
    coreAlpha: 0.11,
    haloAlpha: 0.032,
    xStart: -0.02,
    xEnd: 1.02,
  },
  {
    yRatio: 0.78,
    amp1: 32,
    amp2: 13,
    freq1: 0.0029,
    freq2: 0.0068,
    speed1: 0.31,
    speed2: 0.17,
    phase: 5.4,
    coreWidth: 2.4,
    haloWidth: 26,
    coreAlpha: 0.14,
    haloAlpha: 0.04,
    xStart: -0.06,
    xEnd: 1.06,
  },
  {
    yRatio: 0.85,
    amp1: 18,
    amp2: 9,
    freq1: 0.0041,
    freq2: 0.0088,
    speed1: 0.25,
    speed2: -0.2,
    phase: 2.4,
    coreWidth: 1.3,
    haloWidth: 12,
    coreAlpha: 0.1,
    haloAlpha: 0.03,
    xStart: 0.08,
    xEnd: 0.96,
  },
];

export function InkWashBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const parent = canvas.parentElement;
    if (!parent) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let elapsed = 0;
    let lastNow = performance.now();

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resize() {
      if (!parent || !canvas || !ctx) return;
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawStrand(strand: InkStrand, t: number) {
      if (!ctx) return;
      const x0 = width * strand.xStart;
      const x1 = width * strand.xEnd;
      const baseY = height * strand.yRatio;
      const steps = Math.max(48, Math.min(110, Math.floor(width / 16)));
      const dx = (x1 - x0) / steps;

      const pts: Array<{ x: number; y: number }> = [];
      for (let i = 0; i <= steps; i++) {
        const x = x0 + i * dx;
        const y =
          baseY +
          Math.sin(x * strand.freq1 - t * strand.speed1 + strand.phase) * strand.amp1 +
          Math.sin(x * strand.freq2 + t * strand.speed2 + strand.phase * 1.3) * strand.amp2;
        pts.push({ x, y });
      }

      const tracePath = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) * 0.5;
          const midY = (pts[i].y + pts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
      };

      // Gently drifting ink density focal point along the strand
      const focusA = 0.25 + 0.12 * Math.sin(t * 0.28 + strand.phase);
      const focusB = 0.68 + 0.12 * Math.cos(t * 0.22 + strand.phase);

      // Pass 1: Soft water-ink diffusion halo
      const haloGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      haloGrad.addColorStop(0, 'rgba(38, 43, 50, 0)');
      haloGrad.addColorStop(Math.max(0.08, focusA), `rgba(46, 52, 60, ${strand.haloAlpha})`);
      haloGrad.addColorStop(Math.min(0.92, focusB), `rgba(74, 82, 92, ${strand.haloAlpha * 0.85})`);
      haloGrad.addColorStop(1, 'rgba(38, 43, 50, 0)');

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = haloGrad;
      ctx.lineWidth = strand.haloWidth;
      tracePath();
      ctx.stroke();

      // Pass 2: Crisp-soft gradient ink filament
      const coreGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      coreGrad.addColorStop(0, 'rgba(30, 34, 40, 0)');
      coreGrad.addColorStop(Math.max(0.1, focusA), `rgba(30, 34, 40, ${strand.coreAlpha})`);
      coreGrad.addColorStop(Math.min(0.9, focusB), `rgba(68, 75, 85, ${strand.coreAlpha * 0.72})`);
      coreGrad.addColorStop(1, 'rgba(30, 34, 40, 0)');

      ctx.strokeStyle = coreGrad;
      ctx.lineWidth = strand.coreWidth;
      tracePath();
      ctx.stroke();
      ctx.restore();
    }

    function render(now: number) {
      if (!ctx) return;
      const dt = Math.min(Math.max((now - lastNow) * 0.001, 0), 0.05);
      lastNow = now;
      elapsed += dt;

      ctx.clearRect(0, 0, width, height);
      for (const strand of INK_STRANDS) {
        drawStrand(strand, elapsed);
      }
      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(render);
      }
    }

    resize();
    render(lastNow);

    const observer = new ResizeObserver(() => {
      resize();
      if (reducedMotion) {
        render(lastNow);
      }
    });
    observer.observe(parent);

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
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full select-none print:hidden"
    />
  );
}
