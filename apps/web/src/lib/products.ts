export type ReportProductType = 'natal_blueprint' | 'timing_almanac';

export interface ReportProductMeta {
  productType: ReportProductType;
  amountCents: number;
  priceCredits: number;
  currency: 'usd';
  totalChapters: number;
  nameZh: string;
  nameEn: string;
  shortNameZh: string;
  shortNameEn: string;
  priceLabel: string;
  stripeNameEn: string;
  stripeDescEn: string;
  paddlePriceIdEnv: 'PADDLE_PRICE_ID_NATAL_BLUEPRINT' | 'PADDLE_PRICE_ID_TIMING_ALMANAC';
  creemProductIdEnv: 'CREEM_PRODUCT_ID_NATAL_BLUEPRINT' | 'CREEM_PRODUCT_ID_TIMING_ALMANAC';
}

export const REPORT_PRODUCTS: Record<ReportProductType, ReportProductMeta> = {
  natal_blueprint: {
    productType: 'natal_blueprint',
    amountCents: 1900,
    priceCredits: 1900,
    currency: 'usd',
    totalChapters: 7,
    nameZh: '本命典 · 七章八字五行深度档案',
    nameEn: 'The Natal Blueprint — 7-Chapter BaZi Dossier',
    shortNameZh: '本命典',
    shortNameEn: 'The Natal Blueprint',
    priceLabel: '$19.00',
    stripeNameEn: 'The Natal Blueprint — 7-Chapter Five Elements & BaZi Dossier',
    stripeDescEn: 'Deterministic True Solar Time astronomical calculation & automated 7-chapter cultural self-reflection dossier',
    paddlePriceIdEnv: 'PADDLE_PRICE_ID_NATAL_BLUEPRINT',
    creemProductIdEnv: 'CREEM_PRODUCT_ID_NATAL_BLUEPRINT',
  },
  timing_almanac: {
    productType: 'timing_almanac',
    amountCents: 1200,
    priceCredits: 1200,
    currency: 'usd',
    totalChapters: 5,
    nameZh: '岁时历 · 流年与滚动 12 月节律指南',
    nameEn: 'The Timing Almanac — Annual & 12-Month Solar-Term Guide',
    shortNameZh: '岁时历',
    shortNameEn: 'The Timing Almanac',
    priceLabel: '$12.00',
    stripeNameEn: 'The Timing Almanac — Annual & Rolling 12-Month Solar-Term Guide',
    stripeDescEn: 'Automated natal essence paired with deterministic annual cycle & rolling 12-month solar-term cultural rhythm guide',
    paddlePriceIdEnv: 'PADDLE_PRICE_ID_TIMING_ALMANAC',
    creemProductIdEnv: 'CREEM_PRODUCT_ID_TIMING_ALMANAC',
  },
};

export function getPaddlePriceId(productType: ReportProductType): string | null {
  const envName = REPORT_PRODUCTS[productType].paddlePriceIdEnv;
  const val = process.env[envName]?.trim();
  return val || null;
}

export function getCreemProductId(productType: ReportProductType): string | null {
  const envName = REPORT_PRODUCTS[productType].creemProductIdEnv;
  const val = process.env[envName]?.trim();
  return val || null;
}

export function getPaddleCreditsProductId(): string | null {
  return process.env.PADDLE_CREDITS_PRODUCT_ID?.trim() || null;
}

export function getCreemCreditsProductId(): string | null {
  return process.env.CREEM_CREDITS_PRODUCT_ID?.trim() || null;
}

export function normalizeProductType(value: unknown): ReportProductType {
  return value === 'timing_almanac' ? 'timing_almanac' : 'natal_blueprint';
}

export function getOrderProductType(
  order: { productType?: string | null; attribution?: Record<string, unknown> | null } | null | undefined,
): ReportProductType {
  return normalizeProductType(order?.productType ?? order?.attribution?.productType);
}
