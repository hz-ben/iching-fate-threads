export interface ForbiddenPatternRule {
  re: RegExp;
  reason: string;
}

export const COMMON_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /身旺|身弱|喜用神/i, reason: 'Inferred unverified chart strength or favorable element' },
  { re: /五行缺[木火土金水]|缺[木火土金水]少运/i, reason: 'Implied 0-count element means missing luck' },
  { re: /购买?(水晶|玉镯|护身符|手链|摆件)改运/i, reason: 'Promoted superstition cure' },
  {
    re: /\bfavorable\s+element\b|\blucky\s+element\b|\bweak\s+chart\b|\bstrong\s+chart\b/i,
    reason: 'Inferred unverified strength/favorable element',
  },
  { re: /\bmissing\s+(luck|element|metal|wood|water|fire|earth)\b/i, reason: 'Implied 0-count element means missing luck' },
  { re: /\bbuy\s+(crystal|jade|bracelet|charm)\b/i, reason: 'Promoted superstition cure' },
];

export const FREE_ONLY_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /必然(发财|升职|暴富)|注定(富贵|离婚|成功)/i, reason: 'Deterministic outcome promise' },
  { re: /\bguaranteed\s+(wealth|promotion|marriage|success)\b/i, reason: 'Deterministic outcome promise' },
];

export const PAID_ONLY_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /十年大运|起运年龄|大运流年/i, reason: 'Fabricated unverified DaYun luck cycle' },
  { re: /\bdayun\b|\b10-year\s+luck\b|\bstarting\s+age\b/i, reason: 'Fabricated unverified DaYun luck cycle' },
];

/**
 * Timing Almanac computes deterministic Annual + 12 Solar-Term Months (流年/流月),
 * so verified annual/monthly terms are allowed while unverified 10-year DaYun cycles remain forbidden.
 */
export const TIMING_ONLY_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /十年大运|起运年龄/i, reason: 'Fabricated unverified DaYun luck cycle' },
  { re: /\bdayun\b|\b10-year\s+luck\b|\bstarting\s+age\b/i, reason: 'Fabricated unverified DaYun luck cycle' },
];

export const ICHING_ONLY_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /必然(成功|发财|复合|分手|升职|暴富|中奖)|注定(富贵|离婚|失败|孤独|破产)/i, reason: 'Fatalistic outcome guarantee in I Ching reading' },
  { re: /\bguaranteed\s+(success|wealth|promotion|reconciliation|marriage|profit|cure|outcome)\b/i, reason: 'Fatalistic outcome guarantee in I Ching reading' },
  { re: /购买?(水晶|玉镯|护身符|手链|摆件|法器)化解/i, reason: 'Promoted superstition cure in I Ching reading' },
];

export const THREE_PILLAR_FORBIDDEN_PATTERNS: ForbiddenPatternRule[] = [
  { re: /\bhour\s+pillar\b/i, reason: 'Referenced omitted Hour Pillar in 3-pillar mode' },
  { re: /\blate[- ]life\b|\bchildren'?s?\s+palace\b|\bchild\s+palace\b/i, reason: 'Inferred Hour-pillar domain in 3-pillar mode' },
  { re: /时柱|晚年|子女宫/i, reason: 'Referenced omitted Hour Pillar or domain in 3-pillar mode' },
];

export function findForbiddenViolations(
  text: string,
  extraRules: ForbiddenPatternRule[],
  hourPillarOmitted: boolean,
): string[] {
  const violations: string[] = [];
  for (const rule of [...COMMON_FORBIDDEN_PATTERNS, ...extraRules]) {
    if (rule.re.test(text)) violations.push(rule.reason);
  }
  if (hourPillarOmitted) {
    for (const rule of THREE_PILLAR_FORBIDDEN_PATTERNS) {
      if (rule.re.test(text)) violations.push(rule.reason);
    }
  }
  return violations;
}

export interface GroundingCheckInput {
  /** Combined chapter text (title + coreTakeaway + anchors + body + subsections + advice + questions) */
  text: string;
  /** Evidence anchors array emitted by the model */
  evidenceAnchors?: string[];
  /** At least one of these Day Master tokens (e.g. ['庚', 'Geng', 'Metal']) must appear in text */
  dayMasterTokens: string[];
  /** Optional chapter-specific fact tokens (e.g. pillar GanZhi, Ten God, Solar Year/Jie) where >=1 must appear */
  chapterFactTokens?: string[];
}

/**
 * Whitelist fact-grounding validator: ensures LLM output actually anchors to the user's
 * verified chart/timing facts instead of emitting generic astrology/Barnum prose.
 */
export function findGroundingViolations(input: GroundingCheckInput): string[] {
  const violations: string[] = [];
  const lower = input.text.toLowerCase();

  const dmTokens = input.dayMasterTokens.filter((t) => t.trim().length > 0);
  if (dmTokens.length > 0 && !dmTokens.some((t) => lower.includes(t.toLowerCase()))) {
    violations.push(
      `Missing Day Master grounding: output must reference at least one verified Day Master token (${dmTokens.slice(0, 3).join(' / ')})`,
    );
  }

  const chTokens = (input.chapterFactTokens ?? []).filter((t) => t.trim().length > 0);
  if (chTokens.length > 0 && !chTokens.some((t) => lower.includes(t.toLowerCase()))) {
    violations.push(
      `Missing chapter-specific chart/timing fact: output must reference at least one verified fact from allowedFacts (${chTokens.slice(0, 5).join(' / ')})`,
    );
  }

  if (input.evidenceAnchors && input.evidenceAnchors.length > 0) {
    const anchorsJoined = input.evidenceAnchors.join(' ').toLowerCase();
    const allTokens = [...dmTokens, ...chTokens];
    if (allTokens.length > 0 && !allTokens.some((t) => anchorsJoined.includes(t.toLowerCase()))) {
      violations.push(
        'evidenceAnchors must cite concrete verified facts (Day Master, pillar GanZhi, Ten God, or solar-term cycle) rather than abstract labels',
      );
    }
  }

  return violations;
}

/**
 * Validates that a monthly chapter's LLM monthlyGuidance covers the exact 6 expected month indices
 * (1..6 for Ch3, 7..12 for Ch4) without missing or hallucinated indices.
 */
export function findMonthlyGuidanceViolations(
  guidance: Array<{ index: number; focus: string; precaution: string }> | undefined,
  expectedIndices: number[],
): string[] {
  if (expectedIndices.length === 0) return [];
  if (!guidance || guidance.length === 0) {
    return [`monthlyGuidance must provide entries for all ${expectedIndices.length} months (${expectedIndices.join(', ')})`];
  }
  const seen = new Set<number>();
  const expectedSet = new Set(expectedIndices);
  const violations: string[] = [];

  for (const item of guidance) {
    if (!expectedSet.has(item.index)) {
      violations.push(`Hallucinated monthlyGuidance index ${item.index}; expected only ${expectedIndices.join(', ')}`);
    } else if (seen.has(item.index)) {
      violations.push(`Duplicate monthlyGuidance index ${item.index}`);
    }
    seen.add(item.index);
  }
  const missing = expectedIndices.filter((idx) => !seen.has(idx));
  if (missing.length > 0) {
    violations.push(`Missing monthlyGuidance entries for month index(es): ${missing.join(', ')}`);
  }
  return violations;
}

export interface IChingGroundingCheckInput {
  summary: string;
  primaryMeaning: string;
  changingGuidance: string | null;
  movingCount: number;
  primaryTokens: string[];
  relatingTokens: string[];
}

/**
 * Whitelist fact-grounding validator for I Ching readings:
 * - Verifies primaryMeaning/summary actually anchor to the cast's primary hexagram.
 * - Enforces movingCount === 0 => changingGuidance === null.
 * - When movingCount > 0, verifies changingGuidance is non-empty and references the relating hexagram or moving lines.
 */
export function findIChingGroundingViolations(input: IChingGroundingCheckInput): string[] {
  const violations: string[] = [];
  const primaryText = `${input.summary}\n${input.primaryMeaning}`.toLowerCase();
  const pTokens = input.primaryTokens.filter((t) => t.trim().length > 0);
  if (pTokens.length > 0 && !pTokens.some((t) => primaryText.includes(t.toLowerCase()))) {
    violations.push(
      `Missing primary hexagram grounding: summary/primaryMeaning must reference the cast hexagram (${pTokens.slice(0, 3).join(' / ')})`,
    );
  }

  if (input.movingCount === 0) {
    if (input.changingGuidance !== null) {
      violations.push('Unmoving hexagram (movingCount === 0) must set changingGuidance strictly to null');
    }
  } else {
    const cg = input.changingGuidance?.trim() ?? '';
    if (cg.length < 20) {
      violations.push('Moving hexagram (movingCount > 0) must provide substantive changingGuidance');
    } else {
      const cgLower = cg.toLowerCase();
      const rTokens = input.relatingTokens.filter((t) => t.trim().length > 0);
      const hasRelating = rTokens.some((t) => cgLower.includes(t.toLowerCase()));
      const hasLineRef = /动爻|变爻|之卦|爻|line|shift|chang|relat/i.test(cg);
      if (!hasRelating && !hasLineRef) {
        violations.push(
          `changingGuidance must reference the relating hexagram (${rTokens.slice(0, 3).join(' / ')}) or moving lines`,
        );
      }
    }
  }

  return violations;
}

/**
 * Redacts any forbidden/omitted-pillar terms from untrusted user-supplied text
 * (e.g. I Ching questionText or checkout focusContext.note) before interpolating
 * into deterministic fallbacks or LLM prompts.
 */
export function scrubForbiddenTerms(
  text: string,
  extraRules: ForbiddenPatternRule[],
  hourPillarOmitted: boolean,
): string {
  const rules = [
    ...COMMON_FORBIDDEN_PATTERNS,
    ...extraRules,
    ...(hourPillarOmitted ? THREE_PILLAR_FORBIDDEN_PATTERNS : []),
  ];
  let out = text;
  // Loop to fixed-point convergence and replace with space so nested patterns like "身身旺旺" cannot re-form.
  for (let pass = 0; pass < 6; pass++) {
    let next = out;
    for (const rule of rules) {
      const flags = rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`;
      next = next.replace(new RegExp(rule.re.source, flags), ' ');
    }
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s+/g, ' ').trim();
}
