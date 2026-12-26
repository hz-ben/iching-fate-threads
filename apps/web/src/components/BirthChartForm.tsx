'use client';

import type { CityRecord, RangePreset } from '@iching/core';
import { ArrowRight, Clock, MapPin, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from './LocaleProvider';

const RANGE_PRESETS: Array<{
  id: RangePreset;
  labelEn: string;
  labelZh: string;
  sub: string;
  startHour: number;
  endHour: number;
}> = [
  { id: 'morning', labelEn: 'Morning', labelZh: '上午', sub: '06:00 – 12:00', startHour: 6, endHour: 12 },
  { id: 'afternoon', labelEn: 'Afternoon', labelZh: '下午', sub: '12:00 – 18:00', startHour: 12, endHour: 18 },
  { id: 'evening', labelEn: 'Evening', labelZh: '傍晚', sub: '18:00 – 22:00', startHour: 18, endHour: 22 },
  { id: 'daytime', labelEn: 'Daytime', labelZh: '白天', sub: '06:00 – 21:00', startHour: 6, endHour: 21 },
  { id: 'late_night', labelEn: 'Late Night', labelZh: '深夜', sub: '22:00 – 24:00', startHour: 22, endHour: 24 },
];

const REGION_TZ_OPTIONS = [
  { labelEn: 'US Eastern (America/New_York)', labelZh: '美国东部 (America/New_York)', countryCode: 'US', tz: 'America/New_York' },
  { labelEn: 'US Central (America/Chicago)', labelZh: '美国中部 (America/Chicago)', countryCode: 'US', tz: 'America/Chicago' },
  { labelEn: 'US Pacific (America/Los_Angeles)', labelZh: '美国西部 (America/Los_Angeles)', countryCode: 'US', tz: 'America/Los_Angeles' },
  { labelEn: 'United Kingdom (Europe/London)', labelZh: '英国伦敦 (Europe/London)', countryCode: 'GB', tz: 'Europe/London' },
  { labelEn: 'Canada Eastern (America/Toronto)', labelZh: '加拿大东部 (America/Toronto)', countryCode: 'CA', tz: 'America/Toronto' },
  { labelEn: 'Australia Sydney (Australia/Sydney)', labelZh: '澳大利亚悉尼 (Australia/Sydney)', countryCode: 'AU', tz: 'Australia/Sydney' },
  { labelEn: 'Japan (Asia/Tokyo)', labelZh: '日本东京 (Asia/Tokyo)', countryCode: 'JP', tz: 'Asia/Tokyo' },
  { labelEn: 'China (Asia/Shanghai)', labelZh: '中国大陆 (Asia/Shanghai)', countryCode: 'CN', tz: 'Asia/Shanghai' },
  { labelEn: 'Singapore (Asia/Singapore)', labelZh: '新加坡 (Asia/Singapore)', countryCode: 'SG', tz: 'Asia/Singapore' },
];

export function BirthChartForm({ variant = 'dark' }: { variant?: 'dark' | 'light' }) {
  const router = useRouter();
  const { locale, dict } = useLocale();
  const isDark = variant === 'dark';

  const [dateStr, setDateStr] = useState('1992-05-14');
  const [timeMode, setTimeMode] = useState<'exact' | 'range' | 'unknown'>('exact');
  const [timeStr, setTimeStr] = useState('09:30');
  const [rangePreset, setRangePreset] = useState<RangePreset>('afternoon');

  const [locationMode, setLocationMode] = useState<'city' | 'region'>('city');
  const [cityQuery, setCityQuery] = useState('New York, New York, US');
  const [cityResults, setCityResults] = useState<CityRecord[]>([]);
  const [selectedCity, setSelectedCity] = useState<CityRecord | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);

  const [regionIdx, setRegionIdx] = useState(0);

  const [dstCandidates, setDstCandidates] = useState<Array<{ utcTimestamp: string; utcOffsetMinutes: number }> | null>(
    null,
  );
  const [dstChoice, setDstChoice] = useState<'earlier' | 'later' | undefined>(undefined);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const startedLogged = useRef(false);

  function logFormStart() {
    if (startedLogged.current) return;
    startedLogged.current = true;
    fetch('/api/analytics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventName: 'bazi_form_started' }),
    }).catch(() => {});
  }

  useEffect(() => {
    if (locationMode !== 'city') return;
    const q = cityQuery.trim();
    if (!q || (selectedCity && q === selectedCity.displayName)) {
      setCityResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/cities?q=${encodeURIComponent(q)}&limit=8`);
        if (res.ok) {
          const data = (await res.json()) as { cities: CityRecord[] };
          setCityResults(data.cities);
        }
      } catch {
        // ignore network hiccup on typeahead
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [cityQuery, locationMode, selectedCity]);

  async function submitForm(overrideDstChoice?: 'earlier' | 'later') {
    setErrorMsg(null);
    logFormStart();

    const [yStr, mStr, dStr] = dateStr.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    if (!year || !month || !day) {
      setErrorMsg(locale === 'zh' ? '请选择有效的公历出生日期。' : 'Please select a valid Gregorian birth date.');
      return;
    }

    let timePayload;
    if (timeMode === 'exact') {
      const [hStr, minStr] = timeStr.split(':');
      timePayload = {
        kind: 'exact' as const,
        hour: Number(hStr),
        minute: Number(minStr),
        ...(overrideDstChoice ?? dstChoice ? { dstChoice: overrideDstChoice ?? dstChoice } : {}),
      };
    } else if (timeMode === 'range') {
      const p = RANGE_PRESETS.find((x) => x.id === rangePreset) ?? RANGE_PRESETS[1];
      timePayload = {
        kind: 'range' as const,
        preset: p.id,
        startHour: p.startHour,
        endHour: p.endHour,
      };
    } else {
      timePayload = { kind: 'unknown' as const };
    }

    let locationPayload;
    if (locationMode === 'city') {
      if (selectedCity) {
        locationPayload = {
          cityId: selectedCity.geonameId,
          displayName: selectedCity.displayName,
          countryCode: selectedCity.countryCode,
          ianaTimeZone: selectedCity.ianaTimeZone,
          latitude: selectedCity.lat,
          longitude: selectedCity.lon,
          precision: 'city_center' as const,
          uncertaintyMinutes: selectedCity.recommendedUncertaintyMinutes,
        };
      } else {
        const res = await fetch(`/api/cities?q=${encodeURIComponent(cityQuery.split(',')[0].trim())}&limit=1`);
        const data = (await res.json()) as { cities: CityRecord[] };
        const top = data.cities?.[0];
        if (!top) {
          setErrorMsg(dict.form.errSelectCity);
          return;
        }
        locationPayload = {
          cityId: top.geonameId,
          displayName: top.displayName,
          countryCode: top.countryCode,
          ianaTimeZone: top.ianaTimeZone,
          latitude: top.lat,
          longitude: top.lon,
          precision: 'city_center' as const,
          uncertaintyMinutes: top.recommendedUncertaintyMinutes,
        };
      }
    } else {
      const reg = REGION_TZ_OPTIONS[regionIdx];
      locationPayload = {
        displayName: locale === 'zh' ? reg.labelZh : reg.labelEn,
        countryCode: reg.countryCode,
        ianaTimeZone: reg.tz,
        precision: 'region_or_tz_only' as const,
      };
    }

    const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    const attribution = {
      ...(params.get('utm_source') ? { utmSource: params.get('utm_source')! } : {}),
      ...(params.get('utm_medium') ? { utmMedium: params.get('utm_medium')! } : {}),
      ...(params.get('utm_campaign') ? { utmCampaign: params.get('utm_campaign')! } : {}),
      ...(typeof document !== 'undefined' && document.referrer ? { referrer: document.referrer.slice(0, 280) } : {}),
    };

    setLoading(true);
    try {
      const res = await fetch('/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          birthInput: { date: { year, month, day }, time: timePayload, location: locationPayload },
          locale,
          attribution,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'DST_AMBIGUOUS_TIME' && data.details?.candidates) {
          setDstCandidates(data.details.candidates);
          setErrorMsg(data.error);
          return;
        }
        setDstCandidates(null);
        setErrorMsg(data.error ?? dict.form.errGenerateFailed);
        return;
      }
      setDstCandidates(null);
      router.push(`/chart/${data.chartId}`);
    } catch {
      setErrorMsg(dict.form.errNetwork);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submitForm();
      }}
      className={
        isDark
          ? 'space-y-9 text-white'
          : 'bg-white border border-black/15 p-6 sm:p-8 space-y-6 text-[#111111]'
      }
    >
      {/* 1. Birth Time Mode selector */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={`text-[11px] font-mono uppercase tracking-[0.16em] ${isDark ? 'text-white/55' : 'text-black/55'}`}>
            01 · {dict.form.timePrecision}
          </label>
          <span className={`text-xs ${isDark ? 'text-white/40' : 'text-black/45'}`}>
            {locale === 'zh' ? '按出生地当时钟表时间填写' : 'Local clock time at birth'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {[
            {
              id: 'exact',
              title: dict.form.precisionOptions.exact,
              sub: locale === 'zh' ? '已知具体小时与分钟' : 'I know hour & minute',
            },
            {
              id: 'range',
              title: dict.form.precisionOptions.range,
              sub: locale === 'zh' ? '如上午 / 下午等时段' : 'e.g. Morning / Afternoon',
            },
            {
              id: 'unknown',
              title: dict.form.precisionOptions.unknown,
              sub: locale === 'zh' ? '扫描全天验证三柱稳定度' : 'Check full day stability',
            },
          ].map((opt) => {
            const active = timeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  logFormStart();
                  setTimeMode(opt.id as 'exact' | 'range' | 'unknown');
                  setDstCandidates(null);
                  setErrorMsg(null);
                }}
                className={`text-left border px-4 py-3 transition-colors cursor-pointer ${
                  isDark
                    ? active
                      ? 'border-white bg-white text-black'
                      : 'border-white/20 bg-transparent text-white/80 hover:border-white/50'
                    : active
                      ? 'border-[#1e2126] surface-ink-button text-white'
                      : 'border-[#1a1d21]/15 bg-white/85 text-[#1a1d21]/80 hover:border-[#1a1d21]/45'
                }`}
              >
                <div className="text-xs font-mono uppercase tracking-[0.1em] font-semibold">{opt.title}</div>
                <div className={`text-[11px] mt-1 ${active ? 'opacity-70' : 'opacity-50'}`}>{opt.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Date & Time Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label
            htmlFor="birth-date"
            className={`block text-[11px] font-mono uppercase tracking-[0.16em] ${isDark ? 'text-white/55' : 'text-black/55'}`}
          >
            02 · {dict.form.birthDate}
          </label>
          <input
            id="birth-date"
            type="date"
            min="1900-01-01"
            max="2100-12-31"
            value={dateStr}
            onChange={(e) => {
              logFormStart();
              setDateStr(e.target.value);
              setDstCandidates(null);
              setDstChoice(undefined);
            }}
            className={`w-full bg-transparent border-b py-2.5 text-lg font-serif-editorial focus:outline-none ${
              isDark
                ? 'border-white/40 focus:border-white text-white [color-scheme:dark]'
                : 'border-black/30 focus:border-black text-black'
            }`}
            required
          />
        </div>

        {timeMode === 'exact' && (
          <div className="space-y-2">
            <label
              htmlFor="birth-time"
              className={`block text-[11px] font-mono uppercase tracking-[0.16em] ${isDark ? 'text-white/55' : 'text-black/55'}`}
            >
              03 · {dict.form.birthTime}
            </label>
            <div className="relative flex items-center">
              <Clock className={`w-4 h-4 mr-2.5 shrink-0 ${isDark ? 'text-white/50' : 'text-black/50'}`} />
              <input
                id="birth-time"
                type="time"
                value={timeStr}
                onChange={(e) => {
                  setTimeStr(e.target.value);
                  setDstCandidates(null);
                  setDstChoice(undefined);
                }}
                className={`w-full bg-transparent border-b py-2.5 text-lg font-serif-editorial focus:outline-none ${
                  isDark
                    ? 'border-white/40 focus:border-white text-white [color-scheme:dark]'
                    : 'border-black/30 focus:border-black text-black'
                }`}
                required
              />
            </div>
          </div>
        )}
      </div>

      {timeMode === 'range' && (
        <div className="space-y-2">
          <div className={`text-[11px] font-mono uppercase tracking-[0.16em] ${isDark ? 'text-white/55' : 'text-black/55'}`}>
            03 · {dict.form.birthPeriod}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {RANGE_PRESETS.map((p) => {
              const active = rangePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setRangePreset(p.id)}
                  className={`border px-2.5 py-2.5 text-center transition-colors cursor-pointer ${
                    isDark
                      ? active
                        ? 'border-white bg-white text-black'
                        : 'border-white/20 text-white/75 hover:border-white/50'
                      : active
                        ? 'border-[#1e2126] surface-ink-button text-white'
                        : 'border-black/20 text-black/75 hover:border-black/50'
                  }`}
                >
                  <div className="text-xs font-semibold">{locale === 'zh' ? p.labelZh : p.labelEn}</div>
                  <div className={`text-[10px] font-mono mt-0.5 ${active ? 'opacity-75' : 'opacity-50'}`}>{p.sub}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {timeMode === 'unknown' && (
        <p
          className={`text-xs border-l-2 px-4 py-2.5 leading-relaxed ${
            isDark
              ? 'border-white/60 bg-white/5 text-white/75'
              : 'border-black bg-black/5 text-black/75'
          }`}
        >
          {locale === 'zh'
            ? '系统将扫描当天全部民用时刻，绝不默认按中午 12:00 硬猜。由于真太阳时常在 23:00 跨日，若全天存在多个日主，缩小至“白天”或“上午”时段通常即可解锁三柱报告。'
            : 'We scan the full 24-hour local day without guessing noon. Because True Solar Time crosses the 23:00 day boundary on most days, narrowing to even a rough window (like Daytime or Morning) usually unlocks a verified 3-Pillar profile.'}
        </p>
      )}

      {/* 3. Birthplace */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className={`text-[11px] font-mono uppercase tracking-[0.16em] ${isDark ? 'text-white/55' : 'text-black/55'}`}>
            {timeMode === 'unknown' ? '03' : '04'} · {dict.form.birthCity}
          </label>
          <button
            type="button"
            onClick={() => setLocationMode(locationMode === 'city' ? 'region' : 'city')}
            className={`text-xs underline underline-offset-4 cursor-pointer ${
              isDark ? 'text-white/65 hover:text-white' : 'text-black/65 hover:text-black'
            }`}
          >
            {locationMode === 'city'
              ? locale === 'zh'
                ? '找不到具体城市？按国家/时区选择'
                : 'City missing? Use Region / Time Zone'
              : locale === 'zh'
                ? '改为搜索具体出生城市'
                : 'Search by specific city instead'}
          </button>
        </div>

        {locationMode === 'city' ? (
          <div className="relative">
            <div className="relative flex items-center">
              <MapPin className={`w-4 h-4 mr-2.5 shrink-0 ${isDark ? 'text-white/50' : 'text-black/50'}`} />
              <input
                type="text"
                value={cityQuery}
                placeholder={dict.form.cityPlaceholder}
                onFocus={() => setShowDropdown(true)}
                onChange={(e) => {
                  logFormStart();
                  setCityQuery(e.target.value);
                  setSelectedCity(null);
                  setShowDropdown(true);
                }}
                className={`w-full bg-transparent border-b py-2.5 text-lg font-serif-editorial focus:outline-none ${
                  isDark
                    ? 'border-white/40 focus:border-white text-white placeholder:text-white/30'
                    : 'border-black/30 focus:border-black text-black placeholder:text-black/35'
                }`}
              />
            </div>
            {showDropdown && cityResults.length > 0 && (
              <ul
                className={`absolute z-20 mt-1 w-full border shadow-xl max-h-60 overflow-auto divide-y ${
                  isDark
                    ? 'bg-[#15171c] border-white/20 divide-white/10 text-white'
                    : 'bg-white border-black/20 divide-black/10 text-black'
                }`}
              >
                {cityResults.map((c) => (
                  <li key={c.geonameId}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCity(c);
                        setCityQuery(c.displayName);
                        setShowDropdown(false);
                      }}
                      className={`w-full text-left px-4 py-2.5 text-sm flex justify-between items-center gap-2 cursor-pointer ${
                        isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'
                      }`}
                    >
                      <span className="font-medium">{c.displayName}</span>
                      <span className="text-xs font-mono opacity-55">{c.ianaTimeZone}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div>
            <select
              value={regionIdx}
              onChange={(e) => setRegionIdx(Number(e.target.value))}
              className={`w-full border-b py-2.5 text-base focus:outline-none ${
                isDark
                  ? 'bg-[#1e2126] border-white/40 focus:border-white text-white'
                  : 'bg-white border-black/30 focus:border-black text-black'
              }`}
            >
              {REGION_TZ_OPTIONS.map((opt, idx) => (
                <option key={opt.tz} value={idx}>
                  {locale === 'zh' ? opt.labelZh : opt.labelEn}
                </option>
              ))}
            </select>
            <p className={`text-xs mt-2 ${isDark ? 'text-white/45' : 'text-black/50'}`}>
              {locale === 'zh'
                ? '未选择具体城市经度时将按民用标准时间排盘，并在透明详情中标注。'
                : 'Without exact city longitude, civil clock time is used and flagged in the transparency appendix.'}
            </p>
          </div>
        )}
      </div>

      {/* DST Ambiguous Time Picker */}
      {dstCandidates && (
        <div
          className={`border p-4 space-y-2.5 ${
            isDark
              ? 'border-white/40 bg-white/10 text-white'
              : 'border-black bg-black/5 text-black'
          }`}
        >
          <div className="text-sm font-semibold">
            {locale === 'zh'
              ? '检测到夏令时回拨重叠时刻 — 请选择对应的发生次序'
              : 'Daylight Saving Time Overlap Detected — Choose Which Occurrence'}
          </div>
          <p className="text-xs opacity-75">
            {locale === 'zh'
              ? '当天时钟回拨时该时刻重复出现了两次，请选择较早一次（夏令时）或较晚一次（标准时）：'
              : 'That clock time occurred twice when clocks fell back. Select the earlier (Daylight) or later (Standard) offset:'}
          </p>
          <div className="flex flex-wrap gap-2">
            {dstCandidates.map((cand, idx) => (
              <button
                key={cand.utcTimestamp}
                type="button"
                onClick={() => {
                  const pick = idx === 0 ? 'earlier' : 'later';
                  setDstChoice(pick);
                  submitForm(pick);
                }}
                className={`px-3.5 py-2 text-xs font-mono uppercase tracking-wider cursor-pointer ${
                  isDark ? 'bg-white text-[#1a1d21] hover:bg-white/85' : 'surface-ink-button text-white'
                }`}
              >
                {idx === 0
                  ? locale === 'zh'
                    ? '较早一次（夏令时）'
                    : 'Earlier (DST)'
                  : locale === 'zh'
                    ? '较晚一次（标准时）'
                    : 'Later (Standard)'}{' '}
                · UTC{cand.utcOffsetMinutes >= 0 ? '+' : ''}
                {(cand.utcOffsetMinutes / 60).toFixed(1).replace(/\.0$/, '')}
              </button>
            ))}
          </div>
        </div>
      )}

      {errorMsg && !dstCandidates && (
        <div
          className={`border px-4 py-3 text-sm ${
            isDark
              ? 'border-[#e06c58] bg-[#e06c58]/15 text-[#ffd5ce]'
              : 'border-[#c96a56] bg-[#fbeae6] text-[#8e2f1b]'
          }`}
        >
          {errorMsg}
        </div>
      )}

      <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className={`flex items-start gap-2.5 text-xs max-w-md ${isDark ? 'text-white/50' : 'text-black/55'}`}>
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 opacity-75" />
          <span className="leading-relaxed">
            {locale === 'zh'
              ? '免注册体验。未购买的排盘记录将在 30 天后自动清除；隐私分享卡不包含出生日期、时刻与城市名称。'
              : 'No account required. Unpurchased charts are auto-deleted after 30 days; share cards omit your birth date, time, and city.'}
          </span>
        </div>

        <button
          type="submit"
          disabled={loading}
          className={`inline-flex items-center justify-center gap-3 px-8 py-4 text-xs font-mono uppercase tracking-[0.16em] font-semibold disabled:opacity-60 transition-colors cursor-pointer shrink-0 ${
            isDark
              ? 'bg-white text-[#1a1d21] hover:bg-white/85'
              : 'surface-ink-button text-white'
          }`}
        >
          {loading ? dict.form.submitLoading : dict.form.submitIdle}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}
