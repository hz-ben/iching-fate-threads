/**
 * Deterministic quantitative content-quality metrics for the Golden Eval Harness:
 * 1. Guardrail & Grounding Pass Rate (0..1)
 * 2. Cross-Case Uniqueness / Anti-Barnum Score via locale-aware n-gram Jaccard distance (0..1)
 * 3. Intra-Report Cross-Chapter Advice Deduplication Score (0..1)
 * 4. Classical Knowledge Card / Legge Reference Coverage Rate (0..1)
 */

function toFeatureSet(text: string, locale: 'zh' | 'en'): Set<string> {
  const set = new Set<string>();
  if (locale === 'zh') {
    const normalized = text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
    if (normalized.length < 3) {
      if (normalized.length > 0) set.add(normalized);
      return set;
    }
    for (let i = 0; i <= normalized.length - 3; i++) {
      set.add(normalized.slice(i, i + 3));
    }
    return set;
  }

  // For English prose, use word bigrams so shared letter sequences ("the", "ing")
  // do not artificially depress uniqueness compared to CJK trigrams.
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2) {
    if (words[0]) set.add(words[0]);
    return set;
  }
  for (let i = 0; i < words.length - 1; i++) {
    set.add(`${words[i]} ${words[i + 1]}`);
  }
  return set;
}

export function trigramJaccardDistance(a: string, b: string, locale: 'zh' | 'en' = 'en'): number {
  const setA = toFeatureSet(a, locale);
  const setB = toFeatureSet(b, locale);
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  for (const g of setA) {
    if (setB.has(g)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : 1 - intersection / union;
}

/**
 * Average pairwise locale-aware n-gram Jaccard distance across distinct samples.
 * Higher = more differentiated (lower Barnum boilerplate overlap).
 */
export function computeCrossCaseUniqueness(samples: string[], locale: 'zh' | 'en' = 'en'): number {
  if (samples.length < 2) return 1;
  let totalDist = 0;
  let pairs = 0;
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      totalDist += trigramJaccardDistance(samples[i], samples[j], locale);
      pairs++;
    }
  }
  return pairs === 0 ? 1 : totalDist / pairs;
}

/**
 * Computes deduplication score across chapter-level actionable advice arrays within a single report.
 * 1.0 = zero near-duplicate advice across chapters.
 */
export function computeCrossChapterAdviceDedup(
  chapterAdvices: string[][],
  locale: 'zh' | 'en' = 'en',
): number {
  const flat: Array<{ ch: number; text: string }> = [];
  chapterAdvices.forEach((list, idx) => {
    for (const item of list) {
      if (item.trim()) flat.push({ ch: idx + 1, text: item.trim() });
    }
  });
  if (flat.length < 2) return 1;

  let crossPairs = 0;
  let duplicatePairs = 0;
  for (let i = 0; i < flat.length; i++) {
    for (let j = i + 1; j < flat.length; j++) {
      if (flat[i].ch === flat[j].ch) continue;
      crossPairs++;
      const dist = trigramJaccardDistance(flat[i].text, flat[j].text, locale);
      if (dist < 0.35) {
        duplicatePairs++;
      }
    }
  }
  return crossPairs === 0 ? 1 : 1 - duplicatePairs / crossPairs;
}

export function formatPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}
