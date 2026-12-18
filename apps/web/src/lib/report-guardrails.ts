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
