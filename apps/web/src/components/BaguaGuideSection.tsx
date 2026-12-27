'use client';

import { useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';

interface TrigramItem {
  bits: string; // index 0 = bottom line (初爻), index 2 = top line (上爻)
  zhName: string;
  zhNature: string;
  pinyin: string;
  enNature: string;
  zhDesc: string;
  enDesc: string;
}

// Prior-Heaven (Fuxi) Bagua arranged clockwise from Top (South)
const TRIGRAMS: TrigramItem[] = [
  {
    bits: '111',
    zhName: '乾',
    zhNature: '天',
    pinyin: 'QIAN',
    enNature: 'Heaven',
    zhDesc: '象征主动、开创与持续推进的能量，提醒审时度势、刚健有节。',
    enDesc: 'Initiative, momentum, and creative drive—steady strength paired with timing.',
  },
  {
    bits: '011',
    zhName: '巽',
    zhNature: '风',
    pinyin: 'XUN',
    enNature: 'Wind',
    zhDesc: '象征顺势渗透与温和影响，宜循序渐进、以柔克刚。',
    enDesc: 'Gentle penetration and adaptability—progress through subtle, consistent alignment.',
  },
  {
    bits: '010',
    zhName: '坎',
    zhNature: '水',
    pinyin: 'KAN',
    enNature: 'Water',
    zhDesc: '象征险阻、深思与流动，提醒保持定力、在不确定中守正前行。',
    enDesc: 'Depth, challenge, and flow—staying centered and sincere through uncertainty.',
  },
  {
    bits: '001',
    zhName: '艮',
    zhNature: '山',
    pinyin: 'GEN',
    enNature: 'Mountain',
    zhDesc: '象征止息、边界与沉淀，提示当下宜暂停复盘、稳固根基。',
    enDesc: 'Stillness, boundaries, and restraint—knowing when to pause and consolidate.',
  },
  {
    bits: '000',
    zhName: '坤',
    zhNature: '地',
    pinyin: 'KUN',
    enNature: 'Earth',
    zhDesc: '象征承载、包容与配合，强调厚积薄发、顺应局势而为。',
    enDesc: 'Receptivity, support, and grounding—achieving clarity through patience and listening.',
  },
  {
    bits: '100',
    zhName: '震',
    zhNature: '雷',
    pinyin: 'ZHEN',
    enNature: 'Thunder',
    zhDesc: '象征震动、觉醒与破局，提示新变化已起，宜警醒果断应对。',
    enDesc: 'Awakening, shock, and fresh movement—responding decisively as a shift begins.',
  },
  {
    bits: '101',
    zhName: '离',
    zhNature: '火',
    pinyin: 'LI',
    enNature: 'Fire',
    zhDesc: '象征光明、洞察与依附，提醒看清事物本质并守住内在清明。',
    enDesc: 'Clarity, illumination, and discernment—seeing the situation clearly without haste.',
  },
  {
    bits: '110',
    zhName: '兑',
    zhNature: '泽',
    pinyin: 'DUI',
    enNature: 'Lake',
    zhDesc: '象征沟通、悦纳与交流，提示坦诚对话与开放协作能打开局面。',
    enDesc: 'Openness, exchange, and ease—creating alignment through honest communication.',
  },
];

const OUTER_TICKS = Array.from({ length: 24 }, (_, idx) => idx * 15);

function MiniTrigramSvg({ bits }: { bits: string }) {
  return (
    <svg viewBox="0 0 40 36" width={38} height={34} aria-hidden="true">
      {[0, 1, 2].map((i) => {
        const y = 26 - i * 9;
        if (bits[i] === '1') {
          return <rect key={i} x={4} y={y} width={32} height={4.2} rx={1.2} fill="#a43d27" />;
        }
        return (
          <g key={i}>
            <rect x={4} y={y} width={13.5} height={4.2} rx={1.2} fill="#a43d27" />
            <rect x={22.5} y={y} width={13.5} height={4.2} rx={1.2} fill="#a43d27" />
          </g>
        );
      })}
    </svg>
  );
}

interface BaguaGuideSectionProps {
  casting?: boolean;
}

export function BaguaGuideSection({ casting = false }: BaguaGuideSectionProps) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [activeBits, setActiveBits] = useState<string>('111');

  const activeTrigram = TRIGRAMS.find((t) => t.bits === activeBits) ?? TRIGRAMS[0];
  const cx = 200;
  const cy = 200;
  const mult = casting ? 0.24 : 1;
  const ink = '#1a1d21';
  const inkSoft = 'rgba(26, 29, 33, 0.52)';
  const inkFaint = 'rgba(26, 29, 33, 0.13)';
  const inkHair = 'rgba(26, 29, 33, 0.25)';
  const accent = '#a43d27';

  const steps = zh
    ? [
        { num: '01', title: '立念一事', desc: '聚焦一个具体处境或抉择，不泛问吉凶。' },
        { num: '02', title: '六次投币', desc: '三枚铜钱定阴阳与动静，自初爻至上爻成卦。' },
        { num: '03', title: '观象自省', desc: '对照本卦、动爻与变卦原典，理清行动节奏。' },
      ]
    : [
        { num: '01', title: 'Frame One Question', desc: 'Focus on a single real-world choice rather than fortune-telling.' },
        { num: '02', title: 'Cast Six Lines', desc: 'Three coins determine yin/yang and moving lines, bottom to top.' },
        { num: '03', title: 'Reflect Clearly', desc: 'Read the primary hexagram, moving lines, and relating shift.' },
      ];

  return (
    <section className="py-16 sm:py-20 px-6 sm:px-10 border-t border-[#1a1d21]/10">
      <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-10 md:gap-12 items-center">
        {/* Left: Option A Rotating Prior-Heaven Bagua Compass */}
        <div className="md:col-span-5 flex flex-col items-center">
          <svg
            viewBox="0 0 400 400"
            width={292}
            height={292}
            className="overflow-visible select-none max-w-full h-auto"
            role="img"
            aria-label={zh ? '先天八卦动态罗盘' : 'Prior-Heaven Bagua animated compass'}
          >
            {/* Outer 24-tick slow CCW ring */}
            <g
              className="taiji-spin-ring"
              style={{
                transformOrigin: `${cx}px ${cy}px`,
                animation: `spin ${(120 * mult).toFixed(1)}s linear infinite reverse`,
              }}
            >
              <circle cx={cx} cy={cy} r={192} fill="none" stroke={inkFaint} strokeWidth={0.9} />
              <circle
                cx={cx}
                cy={cy}
                r={176}
                fill="none"
                stroke={inkFaint}
                strokeWidth={0.8}
                strokeDasharray="2 6"
              />
              {OUTER_TICKS.map((angle, i) => {
                const major = i % 3 === 0;
                return (
                  <line
                    key={angle}
                    x1={cx}
                    y1={cy - (major ? 182 : 186)}
                    x2={cx}
                    y2={cy - 192}
                    stroke={major ? inkHair : inkFaint}
                    strokeWidth={major ? 1.15 : 0.8}
                    transform={`rotate(${angle} ${cx} ${cy})`}
                  />
                );
              })}
            </g>

            {/* Middle CW geometric Bagua ring */}
            <g
              className="taiji-spin-ring"
              style={{
                transformOrigin: `${cx}px ${cy}px`,
                animation: `spin ${(72 * mult).toFixed(1)}s linear infinite`,
              }}
            >
              <circle cx={cx} cy={cy} r={96} fill="none" stroke={inkHair} strokeWidth={0.9} />
              {TRIGRAMS.map((trigram, idx) => {
                const angle = idx * 45;
                const isActive = trigram.bits === activeBits;
                const barColor = isActive ? accent : ink;
                const barLen = 34;
                const barThick = 4.4;
                const barGap = 9.5;
                const gap = barLen * 0.18;
                const seg = (barLen - gap) / 2;
                const label = zh ? trigram.zhName : trigram.pinyin;

                return (
                  <g
                    key={trigram.bits}
                    className="cursor-pointer"
                    onMouseEnter={() => setActiveBits(trigram.bits)}
                    onClick={() => setActiveBits(trigram.bits)}
                  >
                    <path
                      d={`M ${cx} ${cy} L ${cx} ${cy - 178}`}
                      stroke="transparent"
                      strokeWidth={48}
                      transform={`rotate(${angle} ${cx} ${cy})`}
                    />
                    <g transform={`rotate(${angle} ${cx} ${cy})`}>
                      {[0, 1, 2].map((lineIdx) => {
                        const y = cy - 114 - lineIdx * barGap;
                        if (trigram.bits[lineIdx] === '1') {
                          return (
                            <rect
                              key={lineIdx}
                              x={cx - barLen / 2}
                              y={y - barThick / 2}
                              width={barLen}
                              height={barThick}
                              rx={barThick * 0.35}
                              fill={barColor}
                              className="transition-colors duration-150"
                            />
                          );
                        }
                        return (
                          <g key={lineIdx}>
                            <rect
                              x={cx - barLen / 2}
                              y={y - barThick / 2}
                              width={seg}
                              height={barThick}
                              rx={barThick * 0.35}
                              fill={barColor}
                              className="transition-colors duration-150"
                            />
                            <rect
                              x={cx + gap / 2}
                              y={y - barThick / 2}
                              width={seg}
                              height={barThick}
                              rx={barThick * 0.35}
                              fill={barColor}
                              className="transition-colors duration-150"
                            />
                          </g>
                        );
                      })}
                      <text
                        x={cx}
                        y={cy - 156}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={zh ? 13 : 10}
                        letterSpacing={zh ? '0' : '0.12em'}
                        fill={isActive ? accent : inkSoft}
                        className={zh ? 'font-serif-editorial transition-colors duration-150' : 'font-mono transition-colors duration-150'}
                      >
                        {label}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>

            {/* Inner breathing ring + Taiji */}
            <circle
              cx={cx}
              cy={cy}
              r={82}
              fill="none"
              stroke={casting ? accent : inkFaint}
              strokeWidth={1}
              className="bagua-pulse-ring"
            />
            <g
              className="taiji-spin-ring"
              style={{
                transformOrigin: `${cx}px ${cy}px`,
                animation: `spin ${(48 * mult).toFixed(1)}s linear infinite reverse`,
              }}
            >
              <circle cx={cx} cy={cy} r={64} fill="#ffffff" stroke={ink} strokeWidth={1.2} />
              <path
                d={`M ${cx} ${cy - 64} A 64 64 0 0 1 ${cx} ${cy + 64} A 32 32 0 0 1 ${cx} ${cy} A 32 32 0 0 0 ${cx} ${cy - 64} Z`}
                fill={ink}
              />
              <circle cx={cx} cy={cy - 32} r={9.2} fill="#ffffff" />
              <circle cx={cx} cy={cy + 32} r={9.2} fill={ink} />
            </g>
          </svg>
          <p className="mt-3 text-[11px] font-mono tracking-[0.14em] text-[#555d66]/80 text-center">
            {zh ? '悬停或点击任意一卦查看意象' : 'Hover or tap any trigram to explore'}
          </p>
        </div>

        {/* Right: Concise Guided Explanation + Live Trigram Inspector */}
        <div className="md:col-span-7 space-y-6">
          <div className="space-y-2">
            <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#555d66]">
              {zh ? '先天八卦 · 起卦导览' : 'PRIOR-HEAVEN BAGUA · HOW IT WORKS'}
            </div>
            <h2 className="font-serif-editorial text-2xl sm:text-3xl font-normal tracking-tight text-[#1a1d21]">
              {zh ? '八卦相重，六爻成象' : 'Eight Trigrams, Sixty-Four Perspectives'}
            </h2>
            <p className="text-sm text-[#4f565f] leading-[1.85]">
              {zh
                ? '《易经》以八经卦象征自然与处境的八种基本态势。每次起卦投掷六次铜钱，自下而上得内卦（下三爻）与外卦（上三爻），两卦相重即成六十四卦，帮助你从不同视角审视当下的抉择。'
                : 'The I Ching maps eight elemental archetypes—the Bagua. Six coin tosses build a lower (inner) and upper (outer) trigram from bottom to top, forming one of 64 hexagrams as a structured mirror for your decision.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            {steps.map((step) => (
              <div key={step.num} className="border border-[#1a1d21]/12 bg-[#fcfcfd]/80 p-3.5 space-y-1">
                <div className="text-[10px] font-mono tracking-[0.18em] text-[#a43d27]">{step.num}</div>
                <div className="text-xs font-medium text-[#1a1d21]">{step.title}</div>
                <p className="text-xs text-[#555d66] leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>

          <div className="border border-[#1a1d21]/15 bg-white/85 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-serif-editorial text-lg text-[#1a1d21]">
                    {zh
                      ? `${activeTrigram.zhName} · ${activeTrigram.zhNature}`
                      : `${activeTrigram.pinyin} · ${activeTrigram.enNature}`}
                  </span>
                  <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-0.5 bg-[#1a1d21]/6 text-[#555d66]">
                    {zh
                      ? `${activeTrigram.pinyin} · ${activeTrigram.enNature.toUpperCase()}`
                      : `${activeTrigram.zhName} (${activeTrigram.zhNature})`}
                  </span>
                </div>
                <p className="text-xs text-[#4f565f] leading-relaxed">
                  {zh ? activeTrigram.zhDesc : activeTrigram.enDesc}
                </p>
              </div>
              <div className="shrink-0">
                <MiniTrigramSvg bits={activeTrigram.bits} />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#1a1d21]/10">
              {TRIGRAMS.map((item) => {
                const active = item.bits === activeBits;
                return (
                  <button
                    key={item.bits}
                    type="button"
                    onClick={() => setActiveBits(item.bits)}
                    className={`px-2.5 py-1 text-[11px] font-mono border transition-colors cursor-pointer ${
                      active
                        ? 'border-[#a43d27] bg-[#a43d27] text-white'
                        : 'border-[#1a1d21]/15 text-[#555d66] hover:border-[#1a1d21]/40 hover:text-[#1a1d21]'
                    }`}
                  >
                    {zh ? `${item.zhName}·${item.zhNature}` : item.pinyin}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
