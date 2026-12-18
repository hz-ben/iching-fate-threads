'use client';

import type { CityRecord, RangePreset } from '@iching/core';
import { Clock, MapPin, ShieldCheck, Sparkles } from 'lucide-react';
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

export function BirthChartForm() {
  const router = useRouter();
  const { locale, dict } = useLocale();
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
      className="bg-[#fffefa] border border-[#d4dcd4] rounded-xl p-6 sm:p-8 shadow-sm space-y-6"
    >
      <div className="space-y-1">
        <h2 className="text-2xl font-bold text-[#103d36]">{dict.home.formTitle}</h2>
        <p className="text-sm text-[#4e665f]">{dict.home.formSubtitle}</p>
      </div>

      {/* 1. Birth Date */}
      <div>
        <label htmlFor="birth-date" className="block text-sm font-semibold text-[#174c41] mb-1.5">
          1. {dict.form.birthDate}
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
          className="w-full sm:w-64 rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
          required
        />
      </div>

      {/* 2. Birth Time Mode */}
      <div className="space-y-3">
        <label className="block text-sm font-semibold text-[#174c41]">
          2. {dict.form.timePrecision}{' '}
          <span className="font-normal text-[#5b726b]">
            {locale === 'zh' ? '（请按出生地当时钟表时间填写）' : '(on your birth certificate / local clock)'}
          </span>
        </label>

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
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                logFormStart();
                setTimeMode(opt.id as 'exact' | 'range' | 'unknown');
                setDstCandidates(null);
                setErrorMsg(null);
              }}
              className={`text-left rounded-lg border px-3.5 py-2.5 transition ${
                timeMode === opt.id
                  ? 'border-[#156357] bg-[#e4ede5] text-[#103d36]'
                  : 'border-[#d6ded7] bg-white hover:border-[#96b1a4]'
              }`}
            >
              <div className="text-sm font-semibold">{opt.title}</div>
              <div className="text-xs text-[#536962]">{opt.sub}</div>
            </button>
          ))}
        </div>

        {timeMode === 'exact' && (
          <div className="pt-1">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#156357]" />
              <input
                type="time"
                value={timeStr}
                onChange={(e) => {
                  setTimeStr(e.target.value);
                  setDstCandidates(null);
                  setDstChoice(undefined);
                }}
                className="rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
                required
              />
            </div>
          </div>
        )}

        {timeMode === 'range' && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setRangePreset(p.id)}
                className={`rounded-lg border px-2.5 py-2 text-center transition ${
                  rangePreset === p.id
                    ? 'border-[#156357] bg-[#103d36] text-[#fffaf0]'
                    : 'border-[#d6ded7] bg-white text-[#213933] hover:border-[#96b1a4]'
                }`}
              >
                <div className="text-xs font-semibold">{locale === 'zh' ? p.labelZh : p.labelEn}</div>
                <div className={`text-[11px] ${rangePreset === p.id ? 'text-[#e7cb9c]' : 'text-[#5a7069]'}`}>{p.sub}</div>
              </button>
            ))}
          </div>
        )}

        {timeMode === 'unknown' && (
          <p className="text-xs bg-[#f5e9d8] border-l-4 border-[#b86035] px-3 py-2 text-[#5c3c24]">
            {locale === 'zh'
              ? '系统将扫描当天全部民用时刻，绝不默认按中午 12:00 硬猜。由于真太阳时常在 23:00 跨日，若全天存在多个日主，缩小至“白天”或“上午”时段通常即可解锁三柱报告。'
              : 'We scan the full 24-hour local day without guessing noon. Because True Solar Time crosses the 23:00 day boundary on most days, narrowing to even a rough window (like Daytime or Morning) usually unlocks a verified 3-Pillar profile.'}
          </p>
        )}
      </div>

      {/* 3. Birthplace */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-sm font-semibold text-[#174c41]">3. {dict.form.birthCity}</label>
          <button
            type="button"
            onClick={() => setLocationMode(locationMode === 'city' ? 'region' : 'city')}
            className="text-xs text-[#156357] underline underline-offset-4 hover:text-[#a43d27]"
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
              <MapPin className="w-4 h-4 text-[#156357] absolute left-3 pointer-events-none" />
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
                className="w-full rounded-lg border border-[#b9c9be] bg-white pl-9 pr-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
              />
            </div>
            {showDropdown && cityResults.length > 0 && (
              <ul className="absolute z-20 mt-1 w-full bg-white border border-[#c6d2c9] rounded-lg shadow-lg max-h-60 overflow-auto divide-y divide-[#edf1ed]">
                {cityResults.map((c) => (
                  <li key={c.geonameId}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCity(c);
                        setCityQuery(c.displayName);
                        setShowDropdown(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-sm hover:bg-[#e8f0ea] flex justify-between items-center gap-2"
                    >
                      <span className="font-medium text-[#103d36]">{c.displayName}</span>
                      <span className="text-xs text-[#5d746d]">{c.ianaTimeZone}</span>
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
              className="w-full rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
            >
              {REGION_TZ_OPTIONS.map((opt, idx) => (
                <option key={opt.tz} value={idx}>
                  {locale === 'zh' ? opt.labelZh : opt.labelEn}
                </option>
              ))}
            </select>
            <p className="text-xs text-[#536962] mt-1">
              {locale === 'zh'
                ? '未选择具体城市经度时将按民用标准时间排盘，并在透明详情中标注。'
                : 'Without exact city longitude, civil clock time is used and flagged in the transparency appendix.'}
            </p>
          </div>
        )}
      </div>

      {/* DST Ambiguous Time Picker */}
      {dstCandidates && (
        <div className="rounded-lg border border-[#b86035] bg-[#f5e9d8] p-4 space-y-2.5">
          <div className="text-sm font-semibold text-[#7d3616]">
            {locale === 'zh'
              ? '检测到夏令时回拨重叠时刻 — 请选择对应的发生次序'
              : 'Daylight Saving Time Overlap Detected — Choose Which Occurrence'}
          </div>
          <p className="text-xs text-[#5c3c24]">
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
                className="rounded-md bg-[#103d36] text-[#fffaf0] px-3.5 py-2 text-xs font-semibold hover:bg-[#165349]"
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
        <div className="rounded-lg border border-[#c96a56] bg-[#fbeae6] px-4 py-3 text-sm text-[#8e2f1b]">
          {errorMsg}
        </div>
      )}

      <div className="pt-1 space-y-3">
        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#103d36] text-[#fffaf0] px-5 py-3 text-sm font-semibold hover:bg-[#17554b] disabled:opacity-60 transition cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-[#e7cb9c]" />
          {loading ? dict.form.submitLoading : dict.form.submitIdle}
        </button>

        <div className="flex items-start gap-2 text-xs text-[#536962]">
          <ShieldCheck className="w-4 h-4 text-[#156357] shrink-0 mt-0.5" />
          <span>
            {locale === 'zh'
              ? '未购买的排盘记录将在 30 天后自动清除；隐私分享卡不包含任何出生日期、时刻与城市名称。'
              : 'Unpurchased birth charts are automatically deleted after 30 days. Share cards exclude your birth date, time, and city.'}
          </span>
        </div>
      </div>
    </form>
  );
}
