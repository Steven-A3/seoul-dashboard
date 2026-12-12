'use strict';

/**
 * Sky over the user's location, computed locally with astronomy-engine (no API key, works offline):
 * sunrise/sunset/twilight, moon phase and rise/set, planets visible tonight, and upcoming events
 * (meteor shower peaks, eclipses, supermoons, oppositions, elongations, close approaches, seasons).
 * Rise/set use the same convention as KASI (한국천문연구원): sea-level horizon, refraction + solar radius.
 */

const A = require('astronomy-engine');

const DAY = 86400000;

const PLANETS = [
  { body: A.Body.Mercury, ko: '수성', en: 'Mercury', minAlt: 5 },
  { body: A.Body.Venus, ko: '금성', en: 'Venus', minAlt: 5 },
  { body: A.Body.Mars, ko: '화성', en: 'Mars', minAlt: 10 },
  { body: A.Body.Jupiter, ko: '목성', en: 'Jupiter', minAlt: 10 },
  { body: A.Body.Saturn, ko: '토성', en: 'Saturn', minAlt: 10 },
];

// Annual meteor showers (IMO calendar): peak at solar longitude λ☉ (J2000), typical ZHR.
const SHOWERS = [
  { ko: '사분의자리 유성우', en: 'Quadrantids', lon: 283.15, zhr: 80 },
  { ko: '거문고자리 유성우', en: 'Lyrids', lon: 32.32, zhr: 18 },
  { ko: '물병자리 에타 유성우', en: 'Eta Aquariids', lon: 45.5, zhr: 50 },
  { ko: '남쪽 물병자리 델타 유성우', en: 'S. Delta Aquariids', lon: 127.0, zhr: 25 },
  { ko: '페르세우스자리 유성우', en: 'Perseids', lon: 140.0, zhr: 100 },
  { ko: '용자리 유성우', en: 'Draconids', lon: 195.4, zhr: 10 },
  { ko: '오리온자리 유성우', en: 'Orionids', lon: 208.0, zhr: 20 },
  { ko: '북쪽 황소자리 유성우', en: 'N. Taurids', lon: 230.0, zhr: 5, note: '밝은 화구' },
  { ko: '사자자리 유성우', en: 'Leonids', lon: 235.27, zhr: 15 },
  { ko: '쌍둥이자리 유성우', en: 'Geminids', lon: 262.2, zhr: 150 },
  { ko: '작은곰자리 유성우', en: 'Ursids', lon: 270.7, zhr: 10 },
];

const DIR16 = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
const dirKo = (az) => DIR16[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];

const iso = (t) => (t ? (t.date || t).toISOString() : null);

/** UTC instant of local midnight (in tz) for the local date containing `date`. */
function localMidnight(date, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day);
  // offset of tz at that moment
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  const offset = wall - Math.floor(date.getTime() / 60000) * 60000;
  return new Date(asUtc - offset);
}

function localHour(date, tz) {
  return +new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit' }).format(date);
}

function horizon(body, date, obs) {
  const eq = A.Equator(body, date, obs, true, true);
  return A.Horizon(date, obs, eq.ra, eq.dec, 'normal');
}

/* ---------------- moon ---------------- */

function moonPhaseName(deg) {
  if (deg < 10 || deg >= 350) return { ko: '삭', en: 'New moon' };
  if (deg < 80) return { ko: '초승달', en: 'Waxing crescent' };
  if (deg < 100) return { ko: '상현달', en: 'First quarter' };
  if (deg < 170) return { ko: '차오르는 달', en: 'Waxing gibbous' };
  if (deg < 190) return { ko: '보름달', en: 'Full moon' };
  if (deg < 260) return { ko: '기우는 달', en: 'Waning gibbous' };
  if (deg < 280) return { ko: '하현달', en: 'Last quarter' };
  return { ko: '그믐달', en: 'Waning crescent' };
}

const moonDistanceKm = (t) => A.GeoMoon(t).Length() * A.KM_PER_AU;

/* ---------------- events ---------------- */

/**
 * Next time the Sun reaches ecliptic longitude `target` (of date) after `start`.
 * SearchSunLongitude over a long window can return the following year's crossing,
 * so search ±5 days around the expected date instead.
 */
function sunLongitudeTime(target, start) {
  const cur = A.SunPosition(start).elon;
  const ahead = (((target - cur) % 360) + 360) % 360;
  const guess = start.getTime() + (ahead / 0.9856) * DAY;
  return A.SearchSunLongitude(target, new Date(Math.max(start.getTime(), guess - 5 * DAY)), 10);
}

/** How much the Moon spoils a night: share of the dark hours it is up, weighted by its brightness. */
function moonInterference(peak, obs, tz) {
  let night = localMidnight(peak, tz);
  if (localHour(peak, tz) < 12) night = new Date(night.getTime() - DAY);
  const noon = new Date(night.getTime() + DAY / 2);
  const dusk = A.SearchAltitude(A.Body.Sun, obs, -1, noon, 1, -18);
  const dawn = dusk && A.SearchAltitude(A.Body.Sun, obs, +1, dusk, 1, -18);
  if (!dusk || !dawn) return 0;
  let up = 0;
  let n = 0;
  for (let t = dusk.date.getTime(); t <= dawn.date.getTime(); t += 15 * 60000, n++) {
    if (horizon(A.Body.Moon, new Date(t), obs).altitude > 0) up++;
  }
  const fr = A.Illumination(A.Body.Moon, peak).phase_fraction;
  return (up / Math.max(1, n)) * fr;
}

function meteorEvents(start, until, obs, tz) {
  const out = [];
  const years = (start.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * DAY);
  const precession = 0.013969 * years; // λ☉ (J2000) -> ecliptic of date
  for (const s of SHOWERS) {
    const t = sunLongitudeTime((s.lon + precession) % 360, start);
    if (!t || t.date > until) continue;
    const mi = moonInterference(t.date, obs, tz);
    const moon = mi < 0.12 ? '관측 최적' : mi < 0.4 ? '달빛 조금' : '달빛 방해';
    out.push({
      type: 'meteor',
      time: iso(t),
      night: true,
      priority: s.zhr >= 50 ? 3 : 2,
      title: `${s.ko} 극대`,
      titleEn: `${s.en} peak`,
      detail: [`시간당 최대 ${s.zhr}개`, s.note, moon].filter(Boolean).join(' · '),
      good: mi < 0.12,
    });
  }
  return out;
}

function moonEvents(start, until) {
  const out = [];
  let mq = A.SearchMoonQuarter(start);
  while (mq.time.date <= until) {
    if (mq.quarter === 2) {
      const km = moonDistanceKm(mq.time);
      const sup = km < 360000;
      out.push({
        type: sup ? 'supermoon' : 'fullmoon',
        time: iso(mq.time),
        priority: sup ? 2 : 0,
        title: sup ? '슈퍼문 (보름달)' : '보름달',
        titleEn: sup ? 'Supermoon' : 'Full moon',
        detail: `지구-달 거리 ${Math.round(km).toLocaleString('en-US')}km`,
      });
    } else if (mq.quarter === 0) {
      out.push({
        type: 'newmoon',
        time: iso(mq.time),
        priority: 0,
        title: '삭 (그믐)',
        titleEn: 'New moon',
        detail: '달빛 없는 밤 · 별 보기 좋은 주간',
        good: true,
      });
    }
    mq = A.NextMoonQuarter(mq);
  }
  return out;
}

function eclipseEvents(start, obs) {
  const out = [];
  const horizonEnd = new Date(start.getTime() + 730 * DAY);
  const kindKo = { penumbral: '반영식', partial: '부분식', total: '개기식', annular: '금환식' };

  let le = A.SearchLunarEclipse(start);
  for (let i = 0; i < 6 && le.peak.date < horizonEnd; i++) {
    const alt = horizon(A.Body.Moon, le.peak, obs).altitude;
    if (alt > 0 && le.kind !== 'penumbral') {
      out.push({
        type: 'eclipse',
        time: iso(le.peak),
        priority: 3,
        title: `${le.kind === 'total' ? '개기월식' : '부분월식'}`,
        titleEn: `${le.kind === 'total' ? 'Total' : 'Partial'} lunar eclipse`,
        detail: `최대 ${'%T'} · 달 고도 ${Math.round(alt)}°`,
      });
    }
    le = A.NextLunarEclipse(le.peak);
  }

  let se = A.SearchLocalSolarEclipse(start, obs);
  for (let i = 0; i < 4 && se.peak.time.date < horizonEnd; i++) {
    if (se.peak.altitude > 0) {
      out.push({
        type: 'eclipse',
        time: iso(se.peak.time),
        priority: 3,
        title: `${se.kind === 'partial' ? '부분일식' : se.kind === 'annular' ? '금환일식' : '개기일식'}`,
        titleEn: `${kindKo[se.kind] || se.kind} solar eclipse`,
        detail: `최대 ${'%T'} · 태양 ${Math.round(se.obscuration * 100)}% 가려짐`,
      });
    }
    se = A.NextLocalSolarEclipse(se.peak.time, obs);
  }
  return out;
}

function planetEvents(start, until) {
  const out = [];
  for (const p of PLANETS) {
    if (p.body === A.Body.Mercury || p.body === A.Body.Venus) {
      const e = A.SearchMaxElongation(p.body, start);
      if (e && e.time.date <= until) {
        const eve = e.visibility === 'evening';
        out.push({
          type: 'elongation',
          time: iso(e.time),
          priority: 1,
          title: `${p.ko} ${eve ? '동방' : '서방'} 최대이각`,
          titleEn: `${p.en} greatest ${eve ? 'eastern' : 'western'} elongation`,
          detail: `태양에서 ${e.elongation.toFixed(1)}° · ${eve ? '해 진 뒤 서쪽 하늘' : '해 뜨기 전 동쪽 하늘'}`,
        });
      }
    } else {
      const t = A.SearchRelativeLongitude(p.body, 0, start);
      if (t && t.date <= until) {
        const mag = A.Illumination(p.body, t).mag;
        out.push({
          type: 'opposition',
          time: iso(t),
          priority: 2,
          title: `${p.ko} 충`,
          titleEn: `${p.en} at opposition`,
          detail: `가장 밝고 밤새 보임 · ${mag.toFixed(1)}등급`,
        });
      }
    }
  }
  return out;
}

/** Close approaches: Moon–planet (< 3°) and planet–planet (< 2°), both away from the Sun's glare. */
function conjunctionEvents(start, until) {
  const out = [];
  const minima = (series, limit, make) => {
    for (let i = 1; i < series.length - 1; i++) {
      const s = series[i];
      if (s.sep < limit && s.sep <= series[i - 1].sep && s.sep < series[i + 1].sep) out.push(make(s));
    }
  };
  const elong = (body, t) => A.AngleFromSun(body, t);

  // Moon–planet, 2-hour steps
  const step = 2 * 3600000;
  const times = [];
  for (let t = start.getTime(); t <= until.getTime(); t += step) times.push(new Date(t));
  const moonVec = times.map((t) => A.GeoVector(A.Body.Moon, t, true));
  for (const p of PLANETS) {
    const series = times.map((t, i) => ({ t, sep: A.AngleBetween(moonVec[i], A.GeoVector(p.body, t, true)) }));
    minima(series, 3, (s) => ({
      type: 'conjunction',
      time: s.t.toISOString(),
      priority: p.body === A.Body.Mercury ? 1 : 2,
      title: `달과 ${p.ko} 근접`,
      titleEn: `Moon near ${p.en}`,
      detail: `${s.sep.toFixed(1)}° 거리`,
      _ok: elong(p.body, s.t) > 20,
    }));
  }

  // Planet–planet, daily
  const days = [];
  for (let t = start.getTime(); t <= until.getTime(); t += DAY) days.push(new Date(t));
  for (let i = 0; i < PLANETS.length; i++) {
    for (let j = i + 1; j < PLANETS.length; j++) {
      const a = PLANETS[i];
      const b = PLANETS[j];
      const series = days.map((t) => ({ t, sep: A.AngleBetween(A.GeoVector(a.body, t, true), A.GeoVector(b.body, t, true)) }));
      minima(series, 2, (s) => ({
        type: 'conjunction',
        time: s.t.toISOString(),
        priority: 2,
        title: `${a.ko}과 ${b.ko} 근접`,
        titleEn: `${a.en}–${b.en} conjunction`,
        detail: `${s.sep.toFixed(1)}° 거리`,
        _ok: Math.min(elong(a.body, s.t), elong(b.body, s.t)) > 15,
      }));
    }
  }
  return out.filter((e) => e._ok).map(({ _ok, ...e }) => e);
}

function seasonEvents(start, until) {
  const out = [];
  const names = [
    ['mar_equinox', '춘분', 'March equinox'],
    ['jun_solstice', '하지', 'June solstice'],
    ['sep_equinox', '추분', 'September equinox'],
    ['dec_solstice', '동지', 'December solstice'],
  ];
  for (const y of [start.getUTCFullYear(), start.getUTCFullYear() + 1]) {
    const s = A.Seasons(y);
    for (const [k, ko, en] of names) {
      const t = s[k];
      if (t.date >= start && t.date <= until) {
        const detail = { 동지: '밤이 가장 긴 날', 하지: '낮이 가장 긴 날' }[ko] || '낮과 밤의 길이가 비슷한 날';
        out.push({ type: 'season', time: iso(t), priority: 1, title: ko, titleEn: en, detail });
      }
    }
  }
  return out;
}

/* ---------------- tonight ---------------- */

function tonight(now, obs, tz) {
  // The "night" is tonight, or — before noon — the night we are still in / just finished.
  const mid = localMidnight(now, tz);
  const dayStart = localHour(now, tz) < 12 ? new Date(mid.getTime() - DAY) : mid;

  const civilDusk = A.SearchAltitude(A.Body.Sun, obs, -1, dayStart, 1, -6);
  const astroDusk = A.SearchAltitude(A.Body.Sun, obs, -1, dayStart, 1, -18);
  const civilDawn = civilDusk && A.SearchAltitude(A.Body.Sun, obs, +1, civilDusk, 1, -6);
  const astroDawn = astroDusk && A.SearchAltitude(A.Body.Sun, obs, +1, astroDusk, 1, -18);

  const planets = [];
  if (civilDusk && civilDawn) {
    const midnight = new Date(dayStart.getTime() + DAY);
    for (const p of PLANETS) {
      let best = null;
      let evening = false;
      let morning = false;
      for (let t = civilDusk.date.getTime(); t <= civilDawn.date.getTime(); t += 20 * 60000) {
        const d = new Date(t);
        const h = horizon(p.body, d, obs);
        if (h.altitude >= p.minAlt) {
          if (d < midnight) evening = true;
          else morning = true;
          if (!best || h.altitude > best.alt) best = { alt: h.altitude, az: h.azimuth, t: d };
        }
      }
      if (best) {
        const when = evening && morning ? '밤새' : evening ? '저녁' : '새벽';
        planets.push({
          ko: p.ko,
          en: p.en,
          when,
          dir: dirKo(best.az),
          alt: Math.round(best.alt),
          mag: +A.Illumination(p.body, best.t).mag.toFixed(1),
        });
      }
    }
    planets.sort((a, b) => a.mag - b.mag);
  }

  return {
    date: iso(dayStart),
    darkFrom: iso(astroDusk),
    darkUntil: iso(astroDawn),
    planets,
  };
}

/* ---------------- main ---------------- */

function computeSky({ lat, lon, tz = 'Asia/Seoul', now = new Date(), place = '' }) {
  const obs = new A.Observer(lat, lon, 30);
  const mid = localMidnight(now, tz);
  const next = (body, dir, from, days = 1) => A.SearchRiseSet(body, obs, dir, from, days);

  // Sun (today, local)
  const sunrise = next(A.Body.Sun, +1, mid);
  const sunset = next(A.Body.Sun, -1, mid);
  const tomorrowRise = next(A.Body.Sun, +1, new Date(mid.getTime() + DAY));
  const noon = A.SearchHourAngle(A.Body.Sun, obs, 0, mid);

  // Moon
  const phaseDeg = A.MoonPhase(now);
  const ill = A.Illumination(A.Body.Moon, now);
  const lastNew = A.SearchMoonPhase(0, new Date(now.getTime() - 31 * DAY), 31);
  const nextFull = A.SearchMoonPhase(180, now, 31);
  const nextNew = A.SearchMoonPhase(0, now, 31);
  const moonrise = next(A.Body.Moon, +1, mid);
  const moonset = next(A.Body.Moon, -1, mid);
  const moonAlt = horizon(A.Body.Moon, now, obs).altitude;

  // Events: the next ~4 months (eclipses: 2 years)
  const start = new Date(now.getTime() - 12 * 3600000); // keep tonight's event visible until morning
  const until = new Date(now.getTime() + 120 * DAY);
  const events = [
    ...meteorEvents(start, until, obs, tz),
    ...moonEvents(start, until),
    ...eclipseEvents(start, obs),
    ...planetEvents(start, until),
    ...conjunctionEvents(start, new Date(now.getTime() + 75 * DAY)),
    ...seasonEvents(start, until),
  ]
    .map((e) => ({ ...e, detail: e.detail.replace('%T', fmtLocal(e.time, tz)) }))
    .sort((a, b) => a.time.localeCompare(b.time));

  return {
    place,
    lat,
    lon,
    computedAt: now.toISOString(),
    sun: {
      rise: iso(sunrise),
      set: iso(sunset),
      noon: iso(noon?.time),
      tomorrowRise: iso(tomorrowRise),
      dayLengthMin: sunrise && sunset ? Math.round((sunset.date - sunrise.date) / 60000) : null,
    },
    moon: {
      phaseDeg,
      fraction: ill.phase_fraction,
      name: moonPhaseName(phaseDeg),
      ageDays: lastNew ? (now - lastNew.date) / DAY : null,
      distanceKm: Math.round(moonDistanceKm(now)),
      rise: iso(moonrise),
      set: iso(moonset),
      up: moonAlt > 0,
      nextFull: iso(nextFull),
      nextNew: iso(nextNew),
    },
    tonight: tonight(now, obs, tz),
    events,
  };
}

function fmtLocal(isoStr, tz) {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(isoStr));
}

module.exports = { computeSky, SHOWERS };
