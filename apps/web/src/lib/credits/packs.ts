/**
 * Browser-safe Credits pack catalog & exchange constants.
 * Rate: 100 credits = $1.00 USD (1 credit = 1 cent).
 */
export const CREDITS_PER_USD = 100;
export const MIN_DIRECT_PAYMENT_CENTS = 100;

export type TopupPackCode = 'pack_500' | 'pack_1200' | 'pack_2000' | 'pack_5000';
export type TopupBonusType = 'none' | 'fixed' | 'percent';

export interface TopupPackMeta {
  code: TopupPackCode;
  amountCents: number;
  currency: 'usd';
  baseCredits: number;
  bonusType: TopupBonusType;
  bonusValue: number;
  bonusExpiresInDays: number | null;
  bonusCredits: number;
  totalCredits: number;
  labelEn: string;
  labelZh: string;
  priceLabel: string;
  bonusLabelEn: string | null;
  bonusLabelZh: string | null;
  recommended?: boolean;
}

interface TopupPackDef {
  code: TopupPackCode;
  amountCents: number;
  currency: 'usd';
  baseCredits: number;
  bonusType: TopupBonusType;
  bonusValue: number;
  bonusExpiresInDays: number | null;
  labelEn: string;
  labelZh: string;
  recommended?: boolean;
}

const PACK_DEFS: readonly TopupPackDef[] = [
  {
    code: 'pack_500',
    amountCents: 500,
    currency: 'usd',
    baseCredits: 500,
    bonusType: 'none',
    bonusValue: 0,
    bonusExpiresInDays: null,
    labelEn: 'Starter Pack',
    labelZh: '入门档',
  },
  {
    code: 'pack_1200',
    amountCents: 1200,
    currency: 'usd',
    baseCredits: 1200,
    bonusType: 'fixed',
    bonusValue: 100,
    bonusExpiresInDays: null,
    labelEn: 'Almanac Pack',
    labelZh: '岁时档',
  },
  {
    code: 'pack_2000',
    amountCents: 2000,
    currency: 'usd',
    baseCredits: 2000,
    bonusType: 'percent',
    bonusValue: 15,
    bonusExpiresInDays: null,
    labelEn: 'Blueprint Pack',
    labelZh: '本命推荐档',
    recommended: true,
  },
  {
    code: 'pack_5000',
    amountCents: 5000,
    currency: 'usd',
    baseCredits: 5000,
    bonusType: 'percent',
    bonusValue: 25,
    bonusExpiresInDays: null,
    labelEn: 'Collector Pack',
    labelZh: '尊享典藏档',
  },
];

export function computePackBonusCredits(pack: Pick<TopupPackDef, 'baseCredits' | 'bonusType' | 'bonusValue'>): number {
  if (pack.bonusType === 'fixed') {
    return Math.max(0, Math.floor(pack.bonusValue));
  }
  if (pack.bonusType === 'percent') {
    return Math.max(0, Math.floor((pack.baseCredits * pack.bonusValue) / 100));
  }
  return 0;
}

function hydratePack(def: TopupPackDef): TopupPackMeta {
  const bonusCredits = computePackBonusCredits(def);
  const priceLabel = `$${(def.amountCents / 100).toFixed(2)}`;
  const bonusLabelEn =
    def.bonusType === 'fixed' && bonusCredits > 0
      ? `+${bonusCredits} bonus`
      : def.bonusType === 'percent' && bonusCredits > 0
        ? `+${def.bonusValue}% (+${bonusCredits})`
        : null;
  const bonusLabelZh =
    def.bonusType === 'fixed' && bonusCredits > 0
      ? `赠 ${bonusCredits}`
      : def.bonusType === 'percent' && bonusCredits > 0
        ? `加赠 ${def.bonusValue}% (+${bonusCredits})`
        : null;

  return {
    ...def,
    bonusCredits,
    totalCredits: def.baseCredits + bonusCredits,
    priceLabel,
    bonusLabelEn,
    bonusLabelZh,
  };
}

export const TOPUP_PACKS: Record<TopupPackCode, TopupPackMeta> = Object.fromEntries(
  PACK_DEFS.map((d) => [d.code, hydratePack(d)]),
) as Record<TopupPackCode, TopupPackMeta>;

export function getTopupPack(code: string | null | undefined): TopupPackMeta | null {
  if (!code) return null;
  return (TOPUP_PACKS as Record<string, TopupPackMeta | undefined>)[code] ?? null;
}

export function listTopupPacks(): TopupPackMeta[] {
  return PACK_DEFS.map((d) => TOPUP_PACKS[d.code]);
}

export function getSignupBonusConfig(): { credits: number; expiresInDays: number | null } {
  const rawCredits = process.env.SIGNUP_BONUS_CREDITS?.trim();
  const credits =
    rawCredits === undefined || rawCredits === ''
      ? 200
      : Math.max(0, Number.parseInt(rawCredits, 10) || 0);

  const rawDays = process.env.SIGNUP_BONUS_EXPIRES_DAYS?.trim();
  const parsedDays =
    rawDays === undefined || rawDays === '' ? 90 : Number.parseInt(rawDays, 10);
  const expiresInDays =
    Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : null;

  return { credits, expiresInDays };
}

export function formatCredits(credits: number): string {
  return credits.toLocaleString('en-US');
}

export function formatCreditsUsd(credits: number): string {
  return `$${(credits / CREDITS_PER_USD).toFixed(2)}`;
}
