import { EarthBranch, EightChar, HeavenStem, HideHeavenStemType, SixtyCycle, SolarTime } from 'tyme4ts';
import type { ElementEn, HiddenStemFact, PillarFact, WallParts } from '../types';

export const STEM_META: Record<string, { pinyin: string; polarity: 'Yang' | 'Yin'; element: ElementEn; imagery: string }> = {
  甲: { pinyin: 'Jia', polarity: 'Yang', element: 'Wood', imagery: 'A tall, upright tree growing steadily toward the light' },
  乙: { pinyin: 'Yi', polarity: 'Yin', element: 'Wood', imagery: 'Flexible vines and wildflowers thriving through adaptation' },
  丙: { pinyin: 'Bing', polarity: 'Yang', element: 'Fire', imagery: 'The open midday sun radiating warmth and visibility' },
  丁: { pinyin: 'Ding', polarity: 'Yin', element: 'Fire', imagery: 'A steady hearth or lantern flame offering focused light' },
  戊: { pinyin: 'Wu', polarity: 'Yang', element: 'Earth', imagery: 'A solid mountain ridge providing stability and shelter' },
  己: { pinyin: 'Ji', polarity: 'Yin', element: 'Earth', imagery: 'Rich garden soil nurturing growth quietly beneath the surface' },
  庚: { pinyin: 'Geng', polarity: 'Yang', element: 'Metal', imagery: 'Unforged steel or a sharp axe shaped by decisive action' },
  辛: { pinyin: 'Xin', polarity: 'Yin', element: 'Metal', imagery: 'Refined jewelry or precision craft forged through detail' },
  壬: { pinyin: 'Ren', polarity: 'Yang', element: 'Water', imagery: 'A wide, fast-moving river finding its way around obstacles' },
  癸: { pinyin: 'Gui', polarity: 'Yin', element: 'Water', imagery: 'Morning rain or mist nourishing roots gently over time' },
};

export const BRANCH_META: Record<string, { pinyin: string; animal: string; element: ElementEn }> = {
  子: { pinyin: 'Zi', animal: 'Rat', element: 'Water' },
  丑: { pinyin: 'Chou', animal: 'Ox', element: 'Earth' },
  寅: { pinyin: 'Yin', animal: 'Tiger', element: 'Wood' },
  卯: { pinyin: 'Mao', animal: 'Rabbit', element: 'Wood' },
  辰: { pinyin: 'Chen', animal: 'Dragon', element: 'Earth' },
  巳: { pinyin: 'Si', animal: 'Snake', element: 'Fire' },
  午: { pinyin: 'Wu', animal: 'Horse', element: 'Fire' },
  未: { pinyin: 'Wei', animal: 'Goat', element: 'Earth' },
  申: { pinyin: 'Shen', animal: 'Monkey', element: 'Metal' },
  酉: { pinyin: 'You', animal: 'Rooster', element: 'Metal' },
  戌: { pinyin: 'Xu', animal: 'Dog', element: 'Earth' },
  亥: { pinyin: 'Hai', animal: 'Pig', element: 'Water' },
};

export const TEN_GOD_EN: Record<string, string> = {
  比肩: 'Friend (Companion)',
  劫财: 'Rob Wealth (Peer Rival)',
  食神: 'Eating God (Gentle Expression)',
  伤官: 'Hurting Officer (Bold Expression)',
  偏财: 'Indirect Wealth (Dynamic Opportunity)',
  正财: 'Direct Wealth (Steady Stewardship)',
  七杀: 'Seven Killings (Decisive Pressure)',
  正官: 'Direct Officer (Structure & Duty)',
  偏印: 'Indirect Resource (Unconventional Insight)',
  正印: 'Direct Resource (Support & Study)',
  日主: 'Day Master (Self)',
};

const ZODIAC_ZH_TO_EN: Record<string, string> = {
  鼠: 'Rat',
  牛: 'Ox',
  虎: 'Tiger',
  兔: 'Rabbit',
  龙: 'Dragon',
  蛇: 'Snake',
  马: 'Horse',
  羊: 'Goat',
  猴: 'Monkey',
  鸡: 'Rooster',
  狗: 'Dog',
  猪: 'Pig',
};

const HIDE_ROLE_MAP: Record<number, 'MAIN' | 'MIDDLE' | 'RESIDUAL'> = {
  [HideHeavenStemType.MAIN]: 'MAIN',
  [HideHeavenStemType.MIDDLE]: 'MIDDLE',
  [HideHeavenStemType.RESIDUAL]: 'RESIDUAL',
};

/** Computes Year & Month pillars solely from absolute UTC instant (via Beijing UTC+8 solar terms). */
export function calcSolarTermYearMonth(utcMs: number): {
  year: SixtyCycle;
  month: SixtyCycle;
  lunarNewYearZodiacEn: string;
  liChunYearBranchAnimalEn: string;
} {
  const bj = new Date(utcMs + 8 * 3_600_000);
  const bjSolar = SolarTime.fromYmdHms(
    bj.getUTCFullYear(),
    bj.getUTCMonth() + 1,
    bj.getUTCDate(),
    bj.getUTCHours(),
    bj.getUTCMinutes(),
    bj.getUTCSeconds(),
  );
  const bjEc = bjSolar.getLunarHour().getEightChar();
  const lnyZodiacZh = bjSolar
    .getSolarDay()
    .getLunarDay()
    .getLunarMonth()
    .getLunarYear()
    .getSixtyCycle()
    .getEarthBranch()
    .getZodiac()
    .getName();
  const liChunAnimalEn = BRANCH_META[bjEc.getYear().getEarthBranch().getName()].animal;
  return {
    year: bjEc.getYear(),
    month: bjEc.getMonth(),
    lunarNewYearZodiacEn: ZODIAC_ZH_TO_EN[lnyZodiacZh] ?? lnyZodiacZh,
    liChunYearBranchAnimalEn: liChunAnimalEn,
  };
}

/** Computes Day & Hour pillars from a wall clock (True Solar or Civil) using the 23:00 day rollover rule. */
export function calcDayHourFromWall(calcWall: WallParts): {
  day: SixtyCycle;
  hour: SixtyCycle;
} {
  let dayCycle = SolarTime.fromYmdHms(calcWall.year, calcWall.month, calcWall.day, 12, 0, 0)
    .getSolarDay()
    .getSixtyCycleDay()
    .getSixtyCycle();
  if (calcWall.hour >= 23) {
    dayCycle = dayCycle.next(1);
  }
  const hourBranchIdx = Math.floor(((calcWall.hour + 1) % 24) / 2);
  const hourStemIdx = ((dayCycle.getHeavenStem().getIndex() % 5) * 2 + hourBranchIdx) % 10;
  const hourCycle = SixtyCycle.fromName(
    HeavenStem.fromIndex(hourStemIdx).getName() + EarthBranch.fromIndex(hourBranchIdx).getName(),
  );
  return { day: dayCycle, hour: hourCycle };
}

export function calcPillarsAtInstant(utcMs: number, calcWall: WallParts): {
  year: SixtyCycle;
  month: SixtyCycle;
  day: SixtyCycle;
  hour: SixtyCycle;
  eightChar: EightChar;
  lunarNewYearZodiacEn: string;
  liChunYearBranchAnimalEn: string;
} {
  const ym = calcSolarTermYearMonth(utcMs);
  const dh = calcDayHourFromWall(calcWall);
  const eightChar = new EightChar(ym.year, ym.month, dh.day, dh.hour);
  return {
    year: ym.year,
    month: ym.month,
    day: dh.day,
    hour: dh.hour,
    eightChar,
    lunarNewYearZodiacEn: ym.lunarNewYearZodiacEn,
    liChunYearBranchAnimalEn: ym.liChunYearBranchAnimalEn,
  };
}

export function summarizePillar(
  position: 'year' | 'month' | 'day' | 'hour',
  sc: SixtyCycle,
  dayStem: HeavenStem,
): PillarFact {
  const stemZh = sc.getHeavenStem().getName();
  const branchZh = sc.getEarthBranch().getName();
  const stemMeta = STEM_META[stemZh];
  const branchMeta = BRANCH_META[branchZh];
  const tenGodZh = position === 'day' ? '日主' : dayStem.getTenStar(sc.getHeavenStem()).getName();
  const hiddenStems: HiddenStemFact[] = sc
    .getEarthBranch()
    .getHideHeavenStems()
    .map((h) => {
      const hZh = h.getHeavenStem().getName();
      const hTgZh = dayStem.getTenStar(h.getHeavenStem()).getName();
      return {
        stemZh: hZh,
        stemEn: `${STEM_META[hZh].pinyin} (${STEM_META[hZh].polarity} ${STEM_META[hZh].element})`,
        role: HIDE_ROLE_MAP[h.getType()] ?? 'RESIDUAL',
        tenGodZh: hTgZh,
        tenGodEn: TEN_GOD_EN[hTgZh] ?? hTgZh,
      };
    });

  return {
    position,
    ganZhi: sc.getName(),
    stemZh,
    stemEn: `${stemMeta.pinyin} (${stemMeta.polarity} ${stemMeta.element})`,
    stemElement: stemMeta.element,
    branchZh,
    branchEn: `${branchMeta.pinyin} (${branchMeta.animal} · ${branchMeta.element})`,
    branchElement: branchMeta.element,
    tenGodZh,
    tenGodEn: TEN_GOD_EN[tenGodZh] ?? tenGodZh,
    hiddenStems,
    naYin: sc.getSound().getName(),
    voidBranches: sc.getExtraEarthBranches().map((eb) => eb.getName()),
  };
}

export function countVisibleElements(pillars: PillarFact[]): Record<ElementEn, number> {
  const counts: Record<ElementEn, number> = { Wood: 0, Fire: 0, Earth: 0, Metal: 0, Water: 0 };
  for (const p of pillars) {
    counts[p.stemElement]++;
    counts[p.branchElement]++;
  }
  return counts;
}
