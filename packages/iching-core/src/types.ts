import { z } from 'zod';

export const WallPartsSchema = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  second: z.number().int().min(0).max(59).default(0),
});

export type WallParts = z.infer<typeof WallPartsSchema>;

export const RangePresetSchema = z.enum([
  'morning',
  'afternoon',
  'evening',
  'daytime',
  'late_night',
]);

export type RangePreset = z.infer<typeof RangePresetSchema>;

export const BirthTimeInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('exact'),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
    dstChoice: z.enum(['earlier', 'later']).optional(),
  }),
  z.object({
    kind: z.literal('range'),
    preset: RangePresetSchema.optional(),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
  }),
  z.object({
    kind: z.literal('unknown'),
  }),
]);

export type BirthTimeInput = z.infer<typeof BirthTimeInputSchema>;

export const BirthLocationInputSchema = z.object({
  cityId: z.number().int().positive().optional(),
  displayName: z.string().min(1),
  countryCode: z.string().length(2).transform((s) => s.toUpperCase()),
  ianaTimeZone: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  precision: z.enum(['city_center', 'region_or_tz_only']),
  /** Coordinate uncertainty in minutes (±Δ). Defaults to 1 when city_center & longitude provided; set 0 to disable band check. */
  uncertaintyMinutes: z.number().min(0).max(30).optional(),
});

export type BirthLocationInput = z.infer<typeof BirthLocationInputSchema>;

export const BirthInputSchema = z.object({
  date: z.object({
    year: z.number().int(),
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(31),
  }),
  time: BirthTimeInputSchema,
  location: BirthLocationInputSchema,
});

export type BirthInput = z.infer<typeof BirthInputSchema>;

export type Sellability =
  | 'FULL_REPORT_ELIGIBLE'
  | 'THREE_PILLAR_REPORT_ELIGIBLE'
  | 'PREVIEW_ONLY_BLOCKED';

export type BaziErrorCode =
  | 'INVALID_SOLAR_DATE'
  | 'OUT_OF_SUPPORTED_YEAR_RANGE'
  | 'INVALID_IANA_TIMEZONE'
  | 'MULTI_TZ_COUNTRY_REQUIRES_TIMEZONE'
  | 'DST_NONEXISTENT_TIME'
  | 'DST_AMBIGUOUS_TIME'
  | 'INVALID_RANGE_WINDOW';

export class BaziDomainError extends Error {
  readonly code: BaziErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: BaziErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'BaziDomainError';
    this.code = code;
    this.details = details;
  }
}

export type ElementEn = 'Wood' | 'Fire' | 'Earth' | 'Metal' | 'Water';

export interface HiddenStemFact {
  stemZh: string;
  stemEn: string;
  role: 'MAIN' | 'MIDDLE' | 'RESIDUAL';
  tenGodZh: string;
  tenGodEn: string;
}

export interface PillarFact {
  position: 'year' | 'month' | 'day' | 'hour';
  ganZhi: string;
  stemZh: string;
  stemEn: string;
  stemElement: ElementEn;
  branchZh: string;
  branchEn: string;
  branchElement: ElementEn;
  tenGodZh: string;
  tenGodEn: string;
  hiddenStems: HiddenStemFact[];
  naYin: string;
  voidBranches: string[];
}

export interface CandidateFourPillars {
  year: string;
  month: string;
  day: string;
  hour: string;
  dayMasterStemZh: string;
}

export interface CivilClockComparison {
  civilDayPillar: string;
  civilHourPillar: string;
  trueSolarDayPillar: string;
  trueSolarHourPillar: string;
  dayPillarDiffers: boolean;
  hourPillarDiffers: boolean;
  totalOffsetMinutes: number;
}

export interface BaziBasisSnapshot {
  inputMode: 'exact' | 'range' | 'unknown';
  civilDateTime?: string;
  windowLabel?: string;
  windowUtc?: [string, string];
  ianaTimeZone: string;
  utcOffsetMinutes?: number;
  utcTimestamp?: string;
  timeStandard: 'true-solar' | 'civil';
  longitude?: number;
  eotMinutes?: number;
  trueSolarDateTime?: string;
  dayBoundaryRule: '23:00';
  trueSolarAppliesToDayPillar: boolean;
  uncertaintyMinutesChecked?: number;
  civilClockComparison?: CivilClockComparison;
  nearBoundaryWarning?: string;
  precisionLimitation?: string;
}

export interface BaziChartResult {
  rulesetVersion: string;
  libVersions: {
    tyme4ts: string;
    astronomyEngine: string;
  };
  sellability: Sellability;
  chartFingerprint: string;
  basis: BaziBasisSnapshot;
  zodiac: {
    lunarNewYearZodiac: string;
    liChunYearBranchAnimal: string;
    matches: boolean;
  };
  pillarCount: 4 | 3 | 0;
  visibleCharacters: 8 | 6 | 0;
  pillars: {
    year: PillarFact | null;
    month: PillarFact | null;
    day: PillarFact | null;
    hour: PillarFact | null;
  };
  dayMaster: {
    ganZhi: string;
    stemZh: string;
    stemEn: string;
    imagery: string;
  } | null;
  visibleElementCounts: Record<ElementEn, number> | null;
  /** Populated when coordinate uncertainty spans multiple hour/day outcomes or range/unknown scans multiple candidates */
  candidateSummary?: {
    candidateYears: string[];
    candidateMonths: string[];
    candidateDays: string[];
    candidateHours: string[];
    candidateCharts?: CandidateFourPillars[];
    segments?: Array<{ startUtc: string; endUtc: string; ymd: string }>;
    blockedReason?: string;
  };
}

export interface ChapterEvidence {
  chapter: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  title: string;
  allowedFacts: Record<string, unknown>;
  allowedThemes: string[];
  forbiddenInferences: string[];
}

export interface NatalStemInteractionFact {
  positions: ['year' | 'month' | 'day' | 'hour', 'year' | 'month' | 'day' | 'hour'];
  stemsZh: [string, string];
  kind: 'combine' | 'clash';
  involvesDayMaster: boolean;
  resultElement?: ElementEn;
  labelZh: string;
  labelEn: string;
}

export interface NatalBranchInteractionFact {
  positions: Array<'year' | 'month' | 'day' | 'hour'>;
  branchesZh: string[];
  kind: 'clash' | 'combine' | 'harm' | 'punishment' | 'half_harmony' | 'three_harmony' | 'same';
  resultElement?: ElementEn;
  labelZh: string;
  labelEn: string;
}

export interface DayMasterRootFact {
  position: 'year' | 'month' | 'day' | 'hour';
  branchZh: string;
  hiddenStemZh: string;
  role: 'MAIN' | 'MIDDLE' | 'RESIDUAL';
  tenGodZh: string;
}

export interface SurfaceHiddenContrastFact {
  element: ElementEn;
  elementZh: string;
  hiddenLocations: Array<{
    position: 'year' | 'month' | 'day' | 'hour';
    branchZh: string;
    stemZh: string;
    role: 'MAIN' | 'MIDDLE' | 'RESIDUAL';
    tenGodZh: string;
  }>;
  labelZh: string;
  labelEn: string;
}

export interface NatalVoidPlacementFact {
  position: 'year' | 'month' | 'day' | 'hour';
  branchZh: string;
  labelZh: string;
  labelEn: string;
}

export interface NatalStructureSummary {
  seasonalRelation: {
    kind: 'same_element' | 'month_generates_dm' | 'dm_generates_month' | 'dm_controls_month' | 'month_controls_dm';
    labelZh: string;
    labelEn: string;
  };
  dayMasterRoots: DayMasterRootFact[];
  tenGodCounts: Record<string, number>;
  dominantTenGods: Array<{ tenGodZh: string; tenGodEn: string; count: number }>;
  stemInteractions: NatalStemInteractionFact[];
  branchInteractions: NatalBranchInteractionFact[];
  voidPlacements: NatalVoidPlacementFact[];
  surfaceVsHiddenContrasts: SurfaceHiddenContrastFact[];
  structuralSignaturesZh: string[];
  structuralSignaturesEn: string[];
}

export type KnowledgeCardCategory =
  | 'day_pillar'
  | 'seasonal_climate'
  | 'month_ten_god'
  | 'day_branch_ten_god';

export interface KnowledgeCard {
  id: string;
  category: KnowledgeCardCategory;
  key: string;
  titleZh: string;
  titleEn: string;
  classicalImageZh: string;
  classicalImageEn: string;
  behavioralInsightZh: string;
  behavioralInsightEn: string;
  guardrailHintZh: string;
  guardrailHintEn: string;
}

export interface InterpretationEvidence {
  rulesetVersion: string;
  chartFingerprint: string;
  sellability: Sellability;
  hourPillarOmitted: boolean;
  dayMaster: BaziChartResult['dayMaster'];
  visibleElementCounts: Record<ElementEn, number> | null;
  natalStructure?: NatalStructureSummary;
  knowledgeCards?: KnowledgeCard[];
  chapters: ChapterEvidence[];
}

export type BranchInteractionKind =
  | 'clash'
  | 'combine'
  | 'harm'
  | 'punishment'
  | 'half_harmony'
  | 'same';

export interface BranchInteractionFact {
  natalPosition: 'year' | 'month' | 'day' | 'hour';
  natalBranchZh: string;
  transitBranchZh: string;
  kind: BranchInteractionKind;
  labelZh: string;
  labelEn: string;
}

export interface TransitStemInteractionFact {
  natalPosition: 'year' | 'month' | 'day' | 'hour';
  natalStemZh: string;
  transitStemZh: string;
  kind: 'combine' | 'clash';
  involvesDayMaster: boolean;
  resultElement?: ElementEn;
  labelZh: string;
  labelEn: string;
}

export interface TransitPillarDynamicFact {
  natalPosition: 'year' | 'month' | 'day' | 'hour';
  natalGanZhi: string;
  transitGanZhi: string;
  kind: 'fan_yin' | 'fu_yin';
  labelZh: string;
  labelEn: string;
}

export interface AnnualCycleFact {
  solarYear: number;
  ganZhi: string;
  stemZh: string;
  stemEn: string;
  stemElement: ElementEn;
  branchZh: string;
  branchEn: string;
  branchElement: ElementEn;
  zodiacEn: string;
  tenGodZh: string;
  tenGodEn: string;
  mainHiddenTenGodZh: string;
  mainHiddenTenGodEn: string;
  naYin: string;
  liChunDate: string;
  natalInteractions: BranchInteractionFact[];
  stemInteractions?: TransitStemInteractionFact[];
  pillarDynamics?: TransitPillarDynamicFact[];
}

export interface MonthlyCycleFact {
  index: number; // 1..12
  solarYear: number;
  yearGanZhi: string;
  ganZhi: string;
  jieNameZh: string;
  jieNameEn: string;
  startDate: string; // YYYY-MM-DD (Beijing solar term date)
  endDate: string; // YYYY-MM-DD (next solar term date)
  stemZh: string;
  stemEn: string;
  stemElement: ElementEn;
  branchZh: string;
  branchEn: string;
  branchElement: ElementEn;
  tenGodZh: string;
  tenGodEn: string;
  mainHiddenTenGodZh: string;
  mainHiddenTenGodEn: string;
  natalInteractions: BranchInteractionFact[];
  stemInteractions?: TransitStemInteractionFact[];
  pillarDynamics?: TransitPillarDynamicFact[];
  annualMonthOverlap?: Array<{
    natalPosition: 'year' | 'month' | 'day' | 'hour';
    labelZh: string;
    labelEn: string;
  }>;
  rhythmTag: 'active_shift' | 'harmony_support' | 'steady_pace';
}

export interface TimingAlmanacSnapshot {
  rulesetVersion: string;
  asOfDate: string; // YYYY-MM-DD (UTC+8 reference date)
  hourPillarOmitted: boolean;
  currentYear: AnnualCycleFact;
  nextYear: AnnualCycleFact | null;
  rollingMonths: MonthlyCycleFact[]; // Always 12 rolling solar-term months
}

export interface TimingChapterEvidence {
  chapter: 1 | 2 | 3 | 4 | 5;
  title: string;
  allowedFacts: Record<string, unknown>;
  allowedThemes: string[];
  forbiddenInferences: string[];
}

export interface TimingInterpretationEvidence {
  rulesetVersion: string;
  chartFingerprint: string;
  sellability: Sellability;
  hourPillarOmitted: boolean;
  dayMaster: BaziChartResult['dayMaster'];
  visibleElementCounts: Record<ElementEn, number> | null;
  almanac: TimingAlmanacSnapshot | null;
  knowledgeCards?: KnowledgeCard[];
  chapters: TimingChapterEvidence[];
}

export interface CityRecord {
  geonameId: number;
  name: string;
  asciiName: string;
  admin1Code: string;
  admin1Name: string;
  countryCode: string;
  lat: number;
  lon: number;
  population: number;
  ianaTimeZone: string;
  displayName: string;
  recommendedUncertaintyMinutes: number;
}
