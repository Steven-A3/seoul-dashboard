'use strict';

/**
 * Seoul weather from Naver Weather (provider: 기상청 / KMA).
 * Naver embeds the page's data as JSON in `var blockApiResult = {...}`,
 * which is far more stable to read than the rendered HTML.
 */

const { getText, num } = require('./http');

/** Extract a balanced JSON object that starts at `start` (index of '{'). */
function extractJsonObject(src, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(src.slice(start, i + 1));
    }
  }
  throw new Error('Unterminated JSON object');
}

/** English label for a Korean KMA condition text, e.g. "흐리고 한때 비" -> "Cloudy, brief rain". */
function conditionEn(ko = '') {
  const t = ko.replace(/\s+/g, '');
  const brief = /한때|가끔|산발/.test(t);
  let base;
  if (/뇌우|천둥|번개|낙뢰/.test(t)) base = 'thunderstorms';
  else if (/비\/눈|비또는눈|눈또는비|눈\/비|진눈깨비/.test(t)) base = 'rain & snow';
  else if (/소나기/.test(t)) base = 'showers';
  else if (/우박/.test(t)) base = 'hail';
  else if (/눈/.test(t)) base = 'snow';
  else if (/빗방울|이슬비/.test(t)) base = 'drizzle';
  else if (/비/.test(t)) base = 'rain';
  else if (/안개/.test(t)) base = 'fog';
  else if (/황사/.test(t)) base = 'yellow dust';
  else if (/연무|박무/.test(t)) base = 'haze';
  else if (/흐림|흐리/.test(t)) base = 'cloudy';
  else if (/구름많/.test(t)) base = 'mostly cloudy';
  else if (/구름조금/.test(t)) base = 'partly cloudy';
  else if (/맑/.test(t)) base = 'clear';
  else return ko;

  const cloudyPrefix = /^흐리/.test(t) && !/^흐림$/.test(t) && base !== 'cloudy';
  let out = (brief ? 'brief ' : '') + base;
  if (cloudyPrefix) out = 'cloudy, ' + out;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Meteocons icon name for a condition text. */
function iconFor(ko = '', night = false) {
  const t = ko.replace(/\s+/g, '');
  const dn = night ? 'night' : 'day';
  const partial = /한때|가끔|산발|구름/.test(t) && !/^흐리/.test(t);
  if (/뇌우|천둥|번개|낙뢰/.test(t)) return `thunderstorms-${dn}-rain`;
  if (/비\/눈|비또는눈|눈또는비|눈\/비|진눈깨비/.test(t)) return partial ? `partly-cloudy-${dn}-sleet` : 'sleet';
  if (/소나기/.test(t)) return `partly-cloudy-${dn}-rain`;
  if (/우박/.test(t)) return 'hail';
  if (/눈/.test(t)) return partial ? `partly-cloudy-${dn}-snow` : 'snow';
  if (/빗방울|이슬비/.test(t)) return 'drizzle';
  if (/비/.test(t)) return partial ? `partly-cloudy-${dn}-rain` : 'rain';
  if (/안개/.test(t)) return `fog-${dn}`;
  if (/황사/.test(t)) return `dust-${dn}`;
  if (/연무|박무/.test(t)) return `haze-${dn}`;
  if (/흐림|흐리/.test(t)) return 'cloudy';
  if (/구름많/.test(t)) return `overcast-${dn}`;
  if (/구름조금/.test(t)) return `partly-cloudy-${dn}`;
  if (/맑/.test(t)) return `clear-${dn}`;
  return 'not-available';
}

const hhmm = (s) => (s && s.length >= 4 ? `${s.slice(0, 2)}:${s.slice(2, 4)}` : null);
const toMin = (s) => (s ? parseInt(s.slice(0, 2), 10) * 60 + parseInt(s.slice(2, 4), 10) : null);

function airGrade(legend) {
  // 좋음 / 보통 / 나쁨 / 매우나쁨
  const map = { 좋음: 'good', 보통: 'moderate', 나쁨: 'bad', 매우나쁨: 'very-bad' };
  return map[(legend || '').replace(/\s/g, '')] || 'unknown';
}

async function fetchWeather(cfg) {
  const code = cfg.weather.regionCode;
  const html = await getText(`https://weather.naver.com/today/${encodeURIComponent(code)}`);
  const at = html.indexOf('var blockApiResult');
  if (at < 0) throw new Error('Naver weather: data block not found (page layout changed?)');
  const data = extractJsonObject(html, html.indexOf('{', at));
  const cr = data?.results?.choiceResult || {};
  const pick = (name) => {
    const key = Object.keys(cr).find((k) => k.split('~~')[0] === name);
    return key ? cr[key] : null;
  };

  const now = pick('nowSynthesisFcast');
  const hourly = pick('hourlyFcast');
  const weekly = pick('weeklyFcast');
  const notice = pick('notice');
  const selected = pick('selectedRegion')?.naverRegion || {};
  if (!now?.nowFcast) throw new Error('Naver weather: current conditions missing');

  // Sunrise / sunset per date (YYYYMMDD -> minutes)
  const sunByDate = {};
  for (const s of [...(hourly?.sunRiseSetList || []), ...(now.sunRiseSetList || [])]) {
    sunByDate[s.aplYmd] = { rise: toMin(s.sriseTm), set: toMin(s.ssetTm), riseTxt: hhmm(s.sriseTm), setTxt: hhmm(s.ssetTm) };
  }
  const isNight = (ymd, hour) => {
    const s = sunByDate[ymd];
    const m = hour * 60 + 30;
    if (!s) return hour < 7 || hour >= 18;
    return m < s.rise || m >= s.set;
  };

  const nf = now.nowFcast;
  const today = nf.aplYmd;
  const nowHour = parseInt(nf.aplTm, 10);

  const lifeIndex = Array.isArray(now.lifeIndexData) ? now.lifeIndexData : [now.lifeIndexData].filter(Boolean);
  const uv = lifeIndex.find((x) => x && (x.lifeIndexCode === 'a07' || /자외선/.test(x.lifeIndexName || '')));

  const air = now.airFcast || {};

  const hours = (hourly?.domesticHourlyFcastList || []).map((h) => {
    const hour = parseInt(h.aplTm, 10);
    const night = isNight(h.aplYmd, hour);
    return {
      ymd: h.aplYmd,
      hour,
      text: h.wetrTxt,
      textEn: conditionEn(h.wetrTxt),
      icon: iconFor(h.wetrTxt, night),
      temp: num(h.tmpr),
      rainProb: num(h.rainProb),
      rainAmt: h.rainAmt && h.rainAmt !== '0' && h.rainAmt !== '-' ? h.rainAmt : null,
      snowAmt: h.snowAmt && h.snowAmt !== '0' && h.snowAmt !== '-' ? h.snowAmt : null,
      humidity: num(h.humd),
      windSpeed: num(h.windSpd),
      windDir: h.windDrctnName || h.windDrctn,
      night,
    };
  });

  const days = (weekly?.domesticWeeklyFcastList || []).map((d) => ({
    ymd: d.aplYmd,
    dow: d.dayString,
    am: { text: d.amWetrTxt, textEn: conditionEn(d.amWetrTxt), icon: iconFor(d.amWetrTxt, false), rain: num(d.amRainProb) },
    pm: { text: d.pmWetrTxt, textEn: conditionEn(d.pmWetrTxt), icon: iconFor(d.pmWetrTxt, false), rain: num(d.pmRainProb) },
    min: num(d.minTmpr),
    max: num(d.maxTmpr),
  }));

  const warnings = [...(notice?.warnCombineList || []), ...(notice?.warnList || [])]
    .map((w) => {
      if (typeof w === 'string') return w;
      const parts = Object.entries(w)
        .filter(([k, v]) => typeof v === 'string' && /Nm$|Txt$|Name$|title|content/i.test(k) && v.trim())
        .map(([, v]) => v.trim());
      return [...new Set(parts)].join(' ');
    })
    .filter(Boolean);

  const sunToday = sunByDate[today] || {};

  return {
    provider: now.cpName === 'KMA' ? '기상청 KMA' : now.cpName || 'Naver',
    region: {
      area: nf.lareaNm,
      district: nf.mareaNm,
      town: nf.sareaNm,
      code,
      lat: num(selected.latitude),
      lon: num(selected.longitude),
    },
    observedAt: nf.aplYmdt, // YYYYMMDDHH
    updatedAt: nf.lastUdtYmdt,
    now: {
      text: nf.wetrTxt,
      textEn: conditionEn(nf.wetrTxt),
      icon: iconFor(nf.wetrTxt, isNight(today, nowHour)),
      temp: num(nf.tmpr),
      feelsLike: num(nf.stmpr),
      vsYesterday: num(nf.ytmpr),
      humidity: num(nf.humd),
      windSpeed: num(nf.windSpd),
      windDir: nf.windDrctn,
      rain1h: num(nf.oneHourRainAmt),
    },
    today: days.find((d) => d.ymd === today) || days[0] || null,
    air: {
      station: air.stationName,
      pm10: num(air.stationPM10),
      pm10Legend: air.stationPM10Legend1,
      pm10Grade: airGrade(air.stationPM10Legend1),
      pm25: num(air.stationPM25),
      pm25Legend: air.stationPM25Legend1,
      pm25Grade: airGrade(air.stationPM25Legend1),
    },
    uv: uv ? { value: num(uv.figure), label: uv.labelText, grade: uv.grade } : null,
    sun: { rise: sunToday.riseTxt || null, set: sunToday.setTxt || null },
    hourly: hours,
    daily: days,
    warnings,
  };
}

module.exports = { fetchWeather, conditionEn, iconFor };
