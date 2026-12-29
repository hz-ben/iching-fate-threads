import { describe, expect, it } from 'vitest';
import {
  castAndReadHexagram,
  getAllHexagramClassicalRefs,
  tossThreeCoinsLine,
} from '../src/index';

describe('M1 I Ching Exhaustive 4,096 Combinations & Three-Coin Probability (AC-06)', () => {
  it('verifies deterministic three-coin mapping produces exact 1/8, 3/8, 3/8, 1/8 distribution', () => {
    const counts: Record<number, number> = { 6: 0, 7: 0, 8: 0, 9: 0 };
    for (let b0 = 0 as 0 | 1; b0 <= 1; b0 = (b0 + 1) as 0 | 1) {
      for (let b1 = 0 as 0 | 1; b1 <= 1; b1 = (b1 + 1) as 0 | 1) {
        for (let b2 = 0 as 0 | 1; b2 <= 1; b2 = (b2 + 1) as 0 | 1) {
          const seq = [b0, b1, b2];
          let idx = 0;
          const val = tossThreeCoinsLine(() => seq[idx++]);
          counts[val]++;
        }
      }
    }
    expect(counts).toEqual({ 6: 1, 7: 3, 8: 3, 9: 1 });
  });

  it('enumerates all 4,096 six-line combinations with non-empty classical texts and Zhu Xi rules', () => {
    const vals = [6, 7, 8, 9] as const;
    const movingHistogram: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    let total = 0;

    for (const l0 of vals) {
      for (const l1 of vals) {
        for (const l2 of vals) {
          for (const l3 of vals) {
            for (const l4 of vals) {
              for (const l5 of vals) {
                const res = castAndReadHexagram([l0, l1, l2, l3, l4, l5]);
                total++;
                movingHistogram[res.movingCount]++;
                expect(res.readingRule.texts.length).toBeGreaterThan(0);
                for (const t of res.readingRule.texts) {
                  expect(t.text.trim().length).toBeGreaterThan(0);
                }
                if (res.movingCount === 0) {
                  expect(res.relatingHexagram).toBeNull();
                  expect(res.readingRule.source).toBe('primary');
                } else {
                  expect(res.relatingHexagram).not.toBeNull();
                }
              }
            }
          }
        }
      }
    }

    expect(total).toBe(4096);
    expect(movingHistogram).toEqual({ 0: 64, 1: 384, 2: 960, 3: 1280, 4: 960, 5: 384, 6: 64 });

    // Special 6-moving Qian (yong9) & Kun (yong6)
    const qian6 = castAndReadHexagram([9, 9, 9, 9, 9, 9]);
    expect(qian6.primaryHexagram.name).toBe('乾为天');
    expect(qian6.readingRule.special).toBe('yong9');

    const kun6 = castAndReadHexagram([6, 6, 6, 6, 6, 6]);
    expect(kun6.primaryHexagram.name).toBe('坤为地');
    expect(kun6.readingRule.special).toBe('yong6');
    expect(kun6.primaryHexagram.classicalRef?.leggeJudgment).toContain('Khwan');
    expect(kun6.relatingHexagram?.classicalRef?.leggeJudgment).toContain('Khien');
  });

  it('provides complete 64-hexagram classical English (Legge 1882) & bilingual imagery references', () => {
    const refs = getAllHexagramClassicalRefs();
    expect(refs).toHaveLength(64);
    expect(refs.map((r) => r.id)).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    for (const r of refs) {
      expect(r.leggeJudgment.length).toBeGreaterThan(15);
      expect(r.imageZh.length).toBeGreaterThan(6);
      expect(r.imageEn.length).toBeGreaterThan(15);
      expect(r.guidanceZh.length).toBeGreaterThan(12);
      expect(r.guidanceEn.length).toBeGreaterThan(20);
      expect(r.cautionZh.length).toBeGreaterThan(10);
      expect(r.cautionEn.length).toBeGreaterThan(15);
    }
  });
});
