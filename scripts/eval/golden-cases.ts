import type { BirthInput, CoinLine } from '../../packages/iching-core/src/index';

export interface GoldenBaziCase {
  id: string;
  label: string;
  birthInput: BirthInput;
  expectedPillars: 4 | 3;
}

export interface GoldenIChingCase {
  id: string;
  label: string;
  questionZh: string;
  questionEn: string;
  rawLines: [CoinLine, CoinLine, CoinLine, CoinLine, CoinLine, CoinLine];
}

export const GOLDEN_BAZI_CASES: GoldenBaziCase[] = [
  {
    id: 'ny_geng_4p',
    label: 'New York 4P (Geng Metal · Summer)',
    expectedPillars: 4,
    birthInput: {
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: {
        displayName: 'New York, NY, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        latitude: 40.7128,
        longitude: -74.006,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'sh_gui_4p',
    label: 'Shanghai 4P (Gui Water · Autumn)',
    expectedPillars: 4,
    birthInput: {
      date: { year: 1995, month: 8, day: 20 },
      time: { kind: 'exact', hour: 14, minute: 20 },
      location: {
        displayName: 'Shanghai, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        latitude: 31.23,
        longitude: 121.4737,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'sh_lichun_clash_4p',
    label: 'Shanghai LiChun 4P (Dense Clash/Combine)',
    expectedPillars: 4,
    birthInput: {
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 22, minute: 11 },
      location: {
        displayName: 'Shanghai, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        latitude: 31.23,
        longitude: 121.4737,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'london_3p_range',
    label: 'London Afternoon 3P (Hour Omitted)',
    expectedPillars: 3,
    birthInput: {
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: {
        displayName: 'London, GB',
        countryCode: 'GB',
        ianaTimeZone: 'Europe/London',
        latitude: 51.5072,
        longitude: -0.1276,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'sydney_pre_lichun_4p',
    label: 'Sydney Pre-LiChun 4P (Zodiac Mismatch)',
    expectedPillars: 4,
    birthInput: {
      date: { year: 1995, month: 2, day: 2 },
      time: { kind: 'exact', hour: 10, minute: 15 },
      location: {
        displayName: 'Sydney, AU',
        countryCode: 'AU',
        ianaTimeZone: 'Australia/Sydney',
        latitude: -33.8688,
        longitude: 151.2093,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'tokyo_winter_4p',
    label: 'Tokyo Winter Solstice 4P',
    expectedPillars: 4,
    birthInput: {
      date: { year: 1984, month: 12, day: 21 },
      time: { kind: 'exact', hour: 6, minute: 40 },
      location: {
        displayName: 'Tokyo, JP',
        countryCode: 'JP',
        ianaTimeZone: 'Asia/Tokyo',
        latitude: 35.6762,
        longitude: 139.6503,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'sf_summer_4p',
    label: 'San Francisco Summer Solstice 4P',
    expectedPillars: 4,
    birthInput: {
      date: { year: 1990, month: 6, day: 22 },
      time: { kind: 'exact', hour: 13, minute: 10 },
      location: {
        displayName: 'San Francisco, CA, US',
        countryCode: 'US',
        ianaTimeZone: 'America/Los_Angeles',
        latitude: 37.7749,
        longitude: -122.4194,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
  {
    id: 'beijing_spring_3p',
    label: 'Beijing Morning 3P (Spring)',
    expectedPillars: 3,
    birthInput: {
      date: { year: 1999, month: 3, day: 18 },
      time: { kind: 'range', preset: 'morning', startHour: 6, endHour: 12 },
      location: {
        displayName: 'Beijing, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        latitude: 39.9042,
        longitude: 116.4074,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    },
  },
];

export const GOLDEN_ICHING_CASES: GoldenIChingCase[] = [
  {
    id: 'ic_career_moving1',
    label: 'Career Lead Role (1 Moving Line)',
    questionZh: '今年是否应该接手这个跨部门技术负责人岗位？',
    questionEn: 'Should I take the cross-team engineering lead role this quarter?',
    rawLines: [9, 7, 8, 7, 8, 7],
  },
  {
    id: 'ic_relation_static',
    label: 'Relationship Harmony (0 Moving Lines · Kun Static)',
    questionZh: '和伴侣最近沟通容易卡壳，该如何稳妥磨合？',
    questionEn: 'How should I navigate recurring communication friction with my partner?',
    rawLines: [8, 8, 8, 8, 8, 8],
  },
  {
    id: 'ic_wealth_moving2',
    label: 'Budget & Housing Decision (2 Moving Lines)',
    questionZh: '明年买房预算应该更保守还是适当提高？',
    questionEn: 'Should I keep my housing budget conservative or stretch slightly next year?',
    rawLines: [6, 7, 9, 8, 7, 8],
  },
  {
    id: 'ic_relocate_moving3',
    label: 'City Relocation (3 Moving Lines)',
    questionZh: '要不要在年底前搬去另一个城市重新开始？',
    questionEn: 'Should I relocate to a new city before the end of the year?',
    rawLines: [9, 6, 7, 9, 8, 7],
  },
  {
    id: 'ic_clarity_qian6',
    label: 'Inner Clarity (6 Moving Lines · Qian Yong9)',
    questionZh: '最近精力分散，如何重新找回内心主轴？',
    questionEn: 'My focus feels scattered lately—how do I regain inner clarity?',
    rawLines: [9, 9, 9, 9, 9, 9],
  },
  {
    id: 'ic_startup_moving1',
    label: 'Cofounder Partnership (1 Moving Line)',
    questionZh: '和前同事一起合伙创业是否时机成熟？',
    questionEn: 'Is the timing right to start a business with my former colleague?',
    rawLines: [7, 8, 7, 8, 9, 7],
  },
];
