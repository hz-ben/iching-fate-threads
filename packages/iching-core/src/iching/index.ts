import { cast, read, type LineValue } from 'iching-kit';
import { ICHING_RULESET_VERSION, LIB_VERSIONS } from '../constants';
import { getHexagramClassicalRef, type HexagramClassicalRef } from './hexagram-refs';

export { getAllHexagramClassicalRefs, getHexagramClassicalRef, type HexagramClassicalRef } from './hexagram-refs';

export type CoinLine = 6 | 7 | 8 | 9;

export interface IChingCastResult {
  rulesetVersion: string;
  ichingKitVersion: string;
  rawLines: [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine];
  movingLines: number[]; // 0-indexed from bottom (0..5)
  movingCount: number;
  primaryHexagram: {
    id: number;
    name: string;
    pinyin: string;
    keyword: string;
    binary: string;
    guaCi: string;
    yaoCi: string[];
    yong?: string;
    classicalRef?: HexagramClassicalRef;
  };
  relatingHexagram: {
    id: number;
    name: string;
    pinyin: string;
    keyword: string;
    binary: string;
    guaCi: string;
    classicalRef?: HexagramClassicalRef;
  } | null;
  readingRule: {
    source: string;
    guide: string;
    special?: string;
    primaryWeight?: number;
    lineNumbers: number[];
    texts: Array<{ source: string; type: string; line?: number; text: string }>;
  };
}

/**
 * Simulates tossing three fair coins for one line:
 * each coin is tails (2) or heads (3) with p=0.5 -> sum probabilities:
 * 6 (Old Yin): 1/8, 7 (Young Yang): 3/8, 8 (Young Yin): 3/8, 9 (Old Yang): 1/8.
 */
export function tossThreeCoinsLine(nextBit?: () => 0 | 1): CoinLine {
  const bit =
    nextBit ??
    (() => {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return (buf[0] & 1) as 0 | 1;
    });
  const sum = (bit() === 1 ? 3 : 2) + (bit() === 1 ? 3 : 2) + (bit() === 1 ? 3 : 2);
  return sum as CoinLine;
}

export function generateSixCoinLines(
  nextBit?: () => 0 | 1,
): [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine] {
  return [
    tossThreeCoinsLine(nextBit),
    tossThreeCoinsLine(nextBit),
    tossThreeCoinsLine(nextBit),
    tossThreeCoinsLine(nextBit),
    tossThreeCoinsLine(nextBit),
    tossThreeCoinsLine(nextBit),
  ];
}

export function castAndReadHexagram(rawLines: readonly number[]): IChingCastResult {
  if (rawLines.length !== 6 || !rawLines.every((n) => n === 6 || n === 7 || n === 8 || n === 9)) {
    throw new Error('rawLines must be an array of 6 values, each in {6, 7, 8, 9}.');
  }
  const typed = rawLines as unknown as [
    LineValue,
    LineValue,
    LineValue,
    LineValue,
    LineValue,
    LineValue,
  ];
  const castRes = cast(typed);
  const readRes = read(castRes);

  const hasMoving = castRes.moving.length > 0;
  const primaryRef = getHexagramClassicalRef(castRes.primary.id);
  const relatingRef = hasMoving && castRes.changed ? getHexagramClassicalRef(castRes.changed.id) : null;

  return {
    rulesetVersion: ICHING_RULESET_VERSION,
    ichingKitVersion: LIB_VERSIONS.ichingKit,
    rawLines: [...rawLines] as [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine],
    movingLines: [...castRes.moving],
    movingCount: castRes.moving.length,
    primaryHexagram: {
      id: castRes.primary.id,
      name: castRes.primary.name,
      pinyin: castRes.primary.pinyin,
      keyword: castRes.primary.keyword,
      binary: castRes.primary.binary,
      guaCi: castRes.primary.guaCi,
      yaoCi: [...castRes.primary.yaoCi],
      ...(castRes.primary.yong ? { yong: castRes.primary.yong } : {}),
      ...(primaryRef ? { classicalRef: primaryRef } : {}),
    },
    relatingHexagram:
      hasMoving && castRes.changed
        ? {
            id: castRes.changed.id,
            name: castRes.changed.name,
            pinyin: castRes.changed.pinyin,
            keyword: castRes.changed.keyword,
            binary: castRes.changed.binary,
            guaCi: castRes.changed.guaCi,
            ...(relatingRef ? { classicalRef: relatingRef } : {}),
          }
        : null,
    readingRule: {
      source: readRes.source,
      guide: readRes.guide,
      ...(readRes.special ? { special: readRes.special } : {}),
      ...(readRes.primaryWeight !== undefined ? { primaryWeight: readRes.primaryWeight } : {}),
      lineNumbers: [...readRes.lineNumbers],
      texts: readRes.texts.map((t) => ({
        source: t.source,
        type: t.type,
        ...(t.line !== undefined ? { line: t.line } : {}),
        text: t.text,
      })),
    },
  };
}
