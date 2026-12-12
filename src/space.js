'use strict';

/**
 * Things in the sky that need live data:
 *  - ISS visible passes, propagated locally (SGP4, satellite.js) from CelesTrak's orbital elements.
 *    A pass is "visible" when the station is ≥10° up, still in sunlight, and the sky is dark
 *    (sun below −6°) — the same rule Heavens-Above and NASA's Spot the Station use.
 *  - Aurora outlook from NOAA SWPC's planetary Kp index (observed + 3-day forecast),
 *    translated into what it means at the observer's geomagnetic latitude.
 */

const fs = require('fs');
const path = require('path');
const sat = require('satellite.js');
const A = require('astronomy-engine');
const { getText, getJSON } = require('./http');

const TLE_URL = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
const KP_FORECAST_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const KP_NOW_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json';

const DAY = 86400000;
const MIN = 60000;
const RAD = Math.PI / 180;
const EARTH_R = 6378.137;
const ISS_STD_MAG = -1.5; // at 1000 km, half lit; calibrated so passes ≥25° match Heavens-Above within ~0.3 mag

const DIR16 = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
const dirKo = (az) => DIR16[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];

/* ---------------- ISS ---------------- */

/** ISS orbital elements, fetched at most every 8 h (CelesTrak asks clients not to poll) and kept on disk. */
async function loadTle(userDir) {
  const file = path.join(userDir, 'iss-tle.json');
  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* first run */
  }
  if (cached && Date.now() - cached.fetchedAt < 8 * 3600000) return cached;
  try {
    const lines = (await getText(TLE_URL, { timeout: 15000 }))
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    const i = lines.findIndex((l) => l.startsWith('1 25544'));
    if (i < 0 || !lines[i + 1]?.startsWith('2 25544')) throw new Error('unexpected TLE format');
    const tle = { name: 'ISS', l1: lines[i], l2: lines[i + 1], fetchedAt: Date.now() };
    fs.writeFileSync(file, JSON.stringify(tle));
    return tle;
  } catch (e) {
    // Elements stay usable for about two weeks (times drift by seconds per day).
    if (cached && Date.now() - cached.fetchedAt < 14 * DAY) return cached;
    throw e;
  }
}

function sunEci(date) {
  // Sun direction in the equator/equinox of date — the frame SGP4 (TEME) positions are in, to < 1″.
  const v = A.RotateVector(A.Rotation_EQJ_EQD(date), A.GeoVector(A.Body.Sun, date, true));
  const n = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a) => Math.hypot(a.x, a.y, a.z);

/**
 * Visible ISS passes for the next `days` days.
 * Returns [{ start, max, end: {time, az, alt, dir}, mag, durationSec, appears, vanishes }].
 */
function issPasses(tle, { lat, lon, from = new Date(), days = 5, minAlt = 10 }) {
  const satrec = sat.twoline2satrec(tle.l1, tle.l2);
  const gd = { latitude: lat * RAD, longitude: lon * RAD, height: 0.03 };
  const obsEcf = sat.geodeticToEcf(gd);
  const observer = new A.Observer(lat, lon, 30);

  const sample = (ms) => {
    const t = new Date(ms);
    const pv = sat.propagate(satrec, t);
    if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
    const gmst = sat.gstime(t);
    const look = sat.ecfToLookAngles(gd, sat.eciToEcf(pv.position, gmst));
    return { t, ms, pos: pv.position, gmst, alt: look.elevation / RAD, az: look.azimuth / RAD, range: look.rangeSat };
  };

  const sunAlt = (t) => {
    const eq = A.Equator(A.Body.Sun, t, observer, true, true);
    return A.Horizon(t, observer, eq.ra, eq.dec, 'normal').altitude;
  };

  /** Is the station sunlit, and how bright does it look? */
  const light = (s) => {
    const sun = sunEci(s.t);
    const along = dot(s.pos, sun);
    const perp = len(sub(s.pos, { x: sun.x * along, y: sun.y * along, z: sun.z * along }));
    const sunlit = along > 0 || perp > EARTH_R;
    const obs = sat.ecfToEci(obsEcf, s.gmst);
    const toObs = sub(obs, s.pos);
    const phase = Math.acos(Math.max(-1, Math.min(1, dot(toObs, sun) / len(toObs)))); // sun–ISS–observer angle
    const f = Math.max(1e-3, Math.sin(phase) + (Math.PI - phase) * Math.cos(phase));
    const mag = ISS_STD_MAG + 5 * Math.log10(s.range / 1000) - 2.5 * Math.log10(f);
    return { sunlit, mag };
  };

  const point = (s) => ({ time: s.t.toISOString(), az: Math.round(s.az), alt: Math.round(s.alt), dir: dirKo(s.az) });

  const passes = [];
  const t0 = from.getTime();
  const tEnd = t0 + days * DAY;
  let prevUp = false;
  for (let ms = t0; ms < tEnd; ms += 30000) {
    const s = sample(ms);
    const up = !!s && s.alt > 0;
    if (up && !prevUp) {
      // A pass begins: walk it in 5 s steps from just before rise to set.
      const mid = sample(ms + 3 * MIN);
      if (mid && sunAlt(mid.t) > -4) {
        // Daylight pass: skip to its end.
        while (ms < tEnd && (sample(ms)?.alt ?? -1) > 0) ms += 30000;
        prevUp = false;
        continue;
      }
      let first = null;
      let last = null;
      let top = null;
      let minMag = Infinity;
      for (let u = ms - 30000; u < ms + 20 * MIN; u += 5000) {
        const p = sample(u);
        if (!p) break;
        if (p.alt < 0 && u > ms) break;
        if (p.alt < minAlt) continue;
        if (sunAlt(p.t) > -6) continue;
        const l = light(p);
        if (!l.sunlit) continue;
        p.mag = l.mag;
        if (!first) first = p;
        last = p;
        if (!top || p.alt > top.alt) top = p;
        minMag = Math.min(minMag, l.mag);
      }
      if (first && last.ms - first.ms >= 30000) {
        // Azimuth swings fast near culmination: pin the highest point to the second.
        for (let u = top.ms - 4000; u <= top.ms + 4000; u += 1000) {
          const p = sample(u);
          const l = p && light(p);
          if (p && p.alt > top.alt && l.sunlit) top = Object.assign(p, { mag: l.mag });
        }
        const before = sample(first.ms - 5000);
        const after = sample(last.ms + 5000);
        passes.push({
          start: point(first),
          max: { ...point(top), mag: +top.mag.toFixed(1) },
          end: point(last),
          mag: +minMag.toFixed(1),
          durationSec: Math.round((last.ms - first.ms) / 1000),
          // Pops out of Earth's shadow mid-sky (dawn) / fades into it (dusk) instead of rising/setting.
          appears: !!before && before.alt >= minAlt && !light(before).sunlit,
          vanishes: !!after && after.alt >= minAlt && !light(after).sunlit,
        });
      }
      while (ms < tEnd && (sample(ms)?.alt ?? -1) > 0) ms += 30000;
      prevUp = false;
      continue;
    }
    prevUp = up;
  }
  return passes;
}

/* ---------------- aurora ---------------- */

// Geomagnetic north pole (IGRF-14 dipole, 2025).
const GM_POLE = { lat: 80.8, lon: -72.6 };

function magneticLatitude(lat, lon) {
  const p = GM_POLE;
  const s =
    Math.sin(lat * RAD) * Math.sin(p.lat * RAD) + Math.cos(lat * RAD) * Math.cos(p.lat * RAD) * Math.cos((lon - p.lon) * RAD);
  return Math.asin(s) / RAD;
}

/**
 * Rough lowest geomagnetic latitude from which aurora (faint red, low on the poleward horizon)
 * has been photographed at a given Kp: ~45° at Kp 5, ~37° at Kp 7 (Hokkaido, Dec 2023), ~29° at Kp 9.
 */
const photoLine = (kp) => 65 - 4 * kp;

const G_SCALE = (kp) => (kp >= 9 ? 5 : kp >= 8 ? 4 : kp >= 7 ? 3 : kp >= 6 ? 2 : kp >= 5 ? 1 : 0);

function auroraChance(kp, magLat) {
  const margin = magLat - photoLine(kp);
  if (margin >= 0) return 'possible';
  if (margin >= -4) return 'slim';
  return 'none';
}

function kpLevel(kp) {
  if (kp == null) return null;
  const g = G_SCALE(kp);
  return { g, label: g ? `G${g} 폭풍` : kp >= 4 ? '활발' : '조용' };
}

const KP_LABEL = (kp) => {
  const whole = Math.floor(kp + 1e-6);
  const frac = kp - whole;
  return frac > 0.5 ? `${whole + 1}-` : frac > 0.2 ? `${whole}+` : `${whole}`;
};

async function fetchKp() {
  const [forecast, now] = await Promise.all([
    getJSON(KP_FORECAST_URL, { timeout: 15000 }),
    getJSON(KP_NOW_URL, { timeout: 15000 }).catch(() => null),
  ]);
  const bins = (Array.isArray(forecast) ? forecast : [])
    .map((r) => ({
      start: new Date(`${r.time_tag}Z`),
      kp: Number(r.kp),
      kind: r.observed, // observed | estimated | predicted
    }))
    .filter((b) => Number.isFinite(b.kp) && !Number.isNaN(b.start.getTime()));
  const last = Array.isArray(now) ? now[now.length - 1] : null;
  const current = last ? { kp: Number(last.estimated_kp ?? last.kp_index), time: new Date(`${last.time_tag}Z`).toISOString() } : null;
  return { bins, current };
}

/** One entry per local night in the forecast whose dark hours reach G1 (Kp 5) or more. */
function auroraNights(bins, { lat, lon, tz, magLat, now }) {
  const observer = new A.Observer(lat, lon, 30);
  const nights = new Map();
  for (const b of bins) {
    const end = b.start.getTime() + 3 * 3600000;
    if (end < now.getTime()) continue;
    const mid = new Date(b.start.getTime() + 1.5 * 3600000);
    const eq = A.Equator(A.Body.Sun, mid, observer, true, true);
    if (A.Horizon(mid, observer, eq.ra, eq.dec, 'normal').altitude > -12) continue;
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(mid)
      .reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
    let night = Date.UTC(+local.year, +local.month - 1, +local.day);
    if (+local.hour < 12) night -= DAY;
    const prev = nights.get(night);
    if (!prev || b.kp > prev.kp) nights.set(night, { night, kp: b.kp, time: b.start.toISOString(), kind: b.kind });
  }
  return [...nights.values()]
    .filter((n) => n.kp >= 5)
    .map((n) => ({ ...n, g: G_SCALE(n.kp), chance: auroraChance(n.kp, magLat) }));
}

const CHANCE_TEXT = {
  possible: '한국에서도 사진 관측 가능 · 북쪽 하늘이 트인 어두운 곳',
  slim: '가능성 낮음 · 북쪽 지평선 장노출 사진 시도',
  none: '한국 관측 불가 · 고위도 오로라',
};

/** Dark-sky windows (sun below −12°) over the next two nights, for "is it dark now?" checks. */
function darkWindows(lat, lon, from) {
  const observer = new A.Observer(lat, lon, 30);
  const out = [];
  let t = new Date(from.getTime() - DAY / 2);
  for (let i = 0; i < 3; i++) {
    const dusk = A.SearchAltitude(A.Body.Sun, observer, -1, t, 2, -12);
    if (!dusk) break;
    const dawn = A.SearchAltitude(A.Body.Sun, observer, +1, dusk, 2, -12);
    if (!dawn) break;
    if (dawn.date > from) out.push({ from: dusk.date.toISOString(), until: dawn.date.toISOString() });
    t = dawn.date;
  }
  return out;
}

const isDark = (windows, t = Date.now()) => windows.some((w) => t >= Date.parse(w.from) && t <= Date.parse(w.until));

/* ---------------- all together ---------------- */

async function computeSpace({ lat, lon, tz, userDir, issMinAltitude = 25 }) {
  const now = new Date();
  const magLat = magneticLatitude(lat, lon);
  const out = {
    lat,
    lon,
    magLat: +magLat.toFixed(1),
    updatedAt: now.toISOString(),
    dark: darkWindows(lat, lon, now),
    iss: null,
    kp: null,
    aurora: [],
    events: [],
    errors: {},
  };

  const [tleR, kpR] = await Promise.allSettled([loadTle(userDir), fetchKp()]);

  if (tleR.status === 'fulfilled') {
    const tle = tleR.value;
    const all = issPasses(tle, { lat, lon, from: new Date(now.getTime() - 15 * MIN), days: 5 });
    const passes = all.filter((p) => p.max.alt >= issMinAltitude);
    out.iss = { tleFetchedAt: new Date(tle.fetchedAt).toISOString(), passes, lowPasses: all.length - passes.length };
    // One event per evening/morning: the best pass, noting any others.
    const groups = new Map();
    for (const p of passes) {
      const key = Math.round(new Date(p.start.time).getTime() / (6 * 3600000));
      (groups.get(key) || groups.set(key, []).get(key)).push(p);
    }
    for (const g of groups.values()) {
      const best = g.reduce((a, b) => (b.max.alt > a.max.alt ? b : a));
      const route = `${best.start.dir}→${best.end.dir}`;
      out.events.push({
        type: 'iss',
        time: best.start.time,
        priority: best.max.alt >= 45 && best.mag <= -2.5 ? 2 : 1,
        title: 'ISS 국제우주정거장 통과',
        titleEn: 'ISS visible pass',
        detail: [`${route} · 최고 ${best.max.alt}°`, `${best.mag.toFixed(1)}등급`, g.length > 1 ? `외 ${g.length - 1}회` : null].filter(Boolean).join(' · '),
        pass: best,
      });
    }
  } else {
    out.errors.iss = tleR.reason?.message || String(tleR.reason);
  }

  if (kpR.status === 'fulfilled') {
    const { bins, current } = kpR.value;
    const latestObserved = [...bins].reverse().find((b) => b.kind !== 'predicted' && b.start <= now);
    const nowKp = current?.kp ?? latestObserved?.kp ?? null;
    const next24 = bins.filter((b) => b.start.getTime() + 3 * 3600000 > now.getTime() && b.start.getTime() < now.getTime() + DAY);
    out.kp = {
      now: nowKp,
      nowLabel: nowKp != null ? KP_LABEL(nowKp) : null,
      at: current?.time || latestObserved?.start.toISOString() || null,
      ...kpLevel(nowKp),
      max24: next24.length ? Math.max(...next24.map((b) => b.kp)) : null,
      chanceNow: nowKp != null ? auroraChance(nowKp, magLat) : 'none',
    };
    out.aurora = auroraNights(bins, { lat, lon, tz, magLat, now });
    for (const n of out.aurora) {
      out.events.push({
        type: 'aurora',
        time: n.time,
        night: true,
        priority: n.chance === 'possible' ? 3 : n.chance === 'slim' ? 2 : 1,
        title: n.chance === 'none' ? `지자기 폭풍 G${n.g} 예보` : `오로라 주의보 · 지자기 폭풍 G${n.g}`,
        titleEn: `Geomagnetic storm G${n.g} (Kp ${KP_LABEL(n.kp)})`,
        detail: `Kp ${KP_LABEL(n.kp)} · ${CHANCE_TEXT[n.chance]}`,
        chance: n.chance,
        kp: n.kp,
      });
    }
  } else {
    out.errors.kp = kpR.reason?.message || String(kpR.reason);
  }

  if (!out.iss && !out.kp) throw new Error(`ISS: ${out.errors.iss}; Kp: ${out.errors.kp}`);
  return out;
}

module.exports = { computeSpace, issPasses, auroraNights, magneticLatitude, auroraChance, photoLine, isDark, KP_LABEL, CHANCE_TEXT };
