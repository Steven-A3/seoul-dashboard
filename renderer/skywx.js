/**
 * Will the sky be clear for it? Rates observing events against the 기상청 forecast the dashboard
 * already loads (hourly for ~3 days, 오전/오후 for 10 days).
 *
 * Shared by the page (plain <script>, exposes window.SkyWx) and the main process (require()).
 *
 * 기상청 sky categories: 맑음 (cloud ≤ 5/10), 구름많음 (6–8/10), 흐림 (9–10/10), plus rain/snow.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SkyWx = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEVELS = {
    good: { rank: 3, word: '맑음', note: '관측 좋음' },
    fair: { rank: 2, word: '구름많음', note: '구름 사이로 볼 수도' },
    poor: { rank: 1, word: '흐림', note: '관측 어려움' },
    wet: { rank: 0, word: '비', note: '관측 불가' },
  };
  const BY_RANK = ['wet', 'poor', 'fair', 'good'];

  // Whole-night events (rated over the dark hours) vs. events at a moment (rated at that hour).
  const NIGHT_TYPES = new Set(['meteor', 'aurora', 'conjunction', 'supermoon']);
  const POINT_TYPES = new Set(['iss', 'eclipse']);

  const numOf = (v) => {
    const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  /** 기상청 text (+ amounts/probability) → level. */
  function levelOf(text, { rainProb = 0, rainAmt = 0, snowAmt = 0 } = {}) {
    const t = String(text || '');
    if (!t) return null;
    if (/비|눈|소나기|뇌우/.test(t) || numOf(rainAmt) > 0 || numOf(snowAmt) > 0 || rainProb >= 60) return 'wet';
    if (/^맑/.test(t) || /구름조금/.test(t)) return 'good';
    if (/구름많/.test(t)) return 'fair';
    if (/흐/.test(t)) return 'poor';
    return null;
  }

  const wetWord = (texts) => {
    const all = texts.join(' ');
    const snow = /눈/.test(all);
    const rain = /비|소나기/.test(all);
    return snow && rain ? '비·눈' : snow ? '눈' : '비';
  };

  function local(date, tz) {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date)) {
      p[x.type] = x.value;
    }
    return { ymd: `${p.year}${p.month}${p.day}`, hour: +p.hour };
  }

  function addDays(ymd, n) {
    const t = Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)) + n * 86400000;
    return new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
  }

  const hourKey = (ymd, hour) => `${ymd}:${hour}`;
  const hourIndex = new WeakMap();
  function hours(w) {
    if (!hourIndex.has(w)) {
      const m = new Map();
      for (const h of w.hourly || []) m.set(hourKey(String(h.ymd), +h.hour), h);
      hourIndex.set(w, m);
    }
    return hourIndex.get(w);
  }
  const dayOf = (w, ymd) => (w.daily || []).find((d) => String(d.ymd) === ymd);

  /** Mean of levels, rounded to the nearest level. */
  function average(levels) {
    const r = levels.reduce((s, l) => s + LEVELS[l].rank, 0) / levels.length;
    return BY_RANK[Math.round(r)];
  }

  function result(level, texts, source, { day = false, word } = {}) {
    const L = LEVELS[level];
    const w = word || (level === 'wet' ? wetWord(texts) : L.word);
    const icon =
      level === 'wet'
        ? /눈/.test(w) && !/비/.test(w)
          ? 'snow'
          : 'rain'
        : { good: day ? 'clear-day' : 'clear-night', fair: day ? 'partly-cloudy-day' : 'partly-cloudy-night', poor: 'overcast' }[level];
    return { level, word: w, note: L.note, icon, source, blocked: level === 'poor' || level === 'wet' };
  }

  /** Sky at one moment (nearest forecast hour, else that 오전/오후). */
  function ratePoint(iso, w, tz) {
    if (!w) return null;
    const t = new Date(iso);
    const { ymd, hour } = local(new Date(t.getTime() + 30 * 60000), tz);
    const day = hour >= 8 && hour <= 17;
    const h = hours(w).get(hourKey(ymd, hour));
    if (h) {
      const lv = levelOf(h.text, h);
      if (lv) return result(lv, [h.text], 'hourly', { day });
    }
    const d = dayOf(w, ymd);
    const half = d && (hour < 12 ? d.am : d.pm);
    const lv = half && levelOf(half.text, { rainProb: half.rain });
    return lv ? result(lv, [half.text], 'daily', { day }) : null;
  }

  /**
   * Sky over a night (dark hours 20–05 h), split into evening and pre-dawn so a night that clears
   * after midnight reads "흐림→맑음". The level is the better half: that's when you'd go out.
   */
  function rateNight(nightYmd, w, tz) {
    if (!w) return null;
    const next = addDays(nightYmd, 1);
    const parts = [
      { name: '초저녁', slots: [20, 21, 22, 23].map((hr) => [nightYmd, hr]), daily: () => dayOf(w, nightYmd)?.pm },
      { name: '새벽', slots: [0, 1, 2, 3, 4, 5].map((hr) => [next, hr]), daily: () => dayOf(w, next)?.am },
    ];
    let hourly = false;
    for (const p of parts) {
      const found = p.slots.map(([ymd, hr]) => hours(w).get(hourKey(ymd, hr))).filter(Boolean);
      const lv = found.map((h) => levelOf(h.text, h)).filter(Boolean);
      if (lv.length >= 2) {
        p.level = average(lv);
        p.texts = found.map((h) => h.text);
        hourly = true;
      } else {
        const half = p.daily();
        const l = half && levelOf(half.text, { rainProb: half.rain });
        if (l) {
          p.level = l;
          p.texts = [half.text];
        }
      }
    }
    const known = parts.filter((p) => p.level);
    if (!known.length) return null;
    const best = known.reduce((a, b) => (LEVELS[b.level].rank > LEVELS[a.level].rank ? b : a));
    const source = hourly ? 'hourly' : 'daily';
    const wordOf = (p) => (p.level === 'wet' ? wetWord(p.texts) : LEVELS[p.level].word);
    if (known.length === 2 && known[0].level !== known[1].level) {
      const r = result(best.level, best.texts, source, { word: `${wordOf(known[0])}→${wordOf(known[1])}` });
      r.note = `${best.name} ${LEVELS[best.level].note}`;
      return r;
    }
    return result(best.level, best.texts, source);
  }

  /** Rating for an event from the events list, or null when clouds don't matter / no forecast. */
  function rateEvent(e, w, tz) {
    if (!e || !w) return null;
    if (POINT_TYPES.has(e.type)) return ratePoint(e.time, w, tz);
    if (NIGHT_TYPES.has(e.type)) {
      const { ymd, hour } = local(new Date(e.time), tz);
      return rateNight(hour < 12 ? addDays(ymd, -1) : ymd, w, tz);
    }
    return null;
  }

  return { rateEvent, ratePoint, rateNight, levelOf, LEVELS };
});
