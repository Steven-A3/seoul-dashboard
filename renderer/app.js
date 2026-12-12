'use strict';

/* global dash */

const $ = (id) => document.getElementById(id);
const ICON = (name, animated = false) => `icons/${animated ? 'anim' : 'static'}/${name || 'not-available'}.svg`;

let CFG = {
  timezone: 'Asia/Seoul',
  upColor: 'red',
  display: { worldClocks: [], kenBurns: true, newsRotateSeconds: 25 },
};
const state = { weather: null, markets: null, news: null, wallpaper: null, sky: null, space: null, status: {} };

/* ---------------- helpers ---------------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmt = (n, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const fmtT = (t) => (t == null ? '--' : Number.isInteger(t) ? String(t) : t.toFixed(1));

function parts(date, tz) {
  const o = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  }).formatToParts(date))
    o[p.type] = p.value;
  return o; // {year, month, day, hour, minute, weekday}
}

const ymdNow = () => {
  const p = parts(new Date(), CFG.timezone);
  return { ymd: `${p.year}${p.month}${p.day}`, hour: parseInt(p.hour, 10) };
};

const hhmmOf = (iso) => {
  if (!iso) return '';
  const p = parts(new Date(iso), CFG.timezone);
  return `${p.hour}:${p.minute}`;
};

function setImg(img, src) {
  if (img.getAttribute('src') !== src) img.setAttribute('src', src);
}

function metaText(el, name) {
  const st = state.status[name];
  el.classList.toggle('stale', !!st && !st.ok);
  if (!st) el.textContent = '';
  else if (st.ok) el.textContent = `Updated ${hhmmOf(st.at)}`;
  else el.textContent = state[name] ? `Offline · retrying` : `Unavailable · retrying`;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------------- clock ---------------- */

let lastMinute = '';
let lastHour = -1;

function tickClock() {
  const now = new Date();
  const p = parts(now, CFG.timezone);
  const key = `${p.hour}:${p.minute}`;
  if (key === lastMinute) return;
  lastMinute = key;

  $('hh').textContent = p.hour;
  $('mm').textContent = p.minute;
  $('date-en').textContent = new Intl.DateTimeFormat('en-US', {
    timeZone: CFG.timezone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(now);
  $('date-ko').textContent = new Intl.DateTimeFormat('ko-KR', {
    timeZone: CFG.timezone,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(now);

  const h = parseInt(p.hour, 10);
  $('greeting').textContent =
    h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 18 ? 'Good afternoon' : h >= 18 && h < 22 ? 'Good evening' : 'Good night';

  $('world').innerHTML = (CFG.display.worldClocks || [])
    .map((wc) => {
      const q = parts(now, wc.tz);
      return `<div class="wc"><span class="wc-l">${esc(wc.label)}</span><span class="wc-t">${q.hour}:${q.minute}<span class="wc-d">${q.weekday}</span></span></div>`;
    })
    .join('');

  if (h !== lastHour) {
    lastHour = h;
    if (state.weather) renderWeather(); // roll the hourly strip forward
  }
  // keep "12m ago" labels fresh
  if (state.news) refreshNewsTimes();
}

/* ---------------- weather ---------------- */

const WIND_KO = {
  N: '북', NNE: '북북동', NE: '북동', ENE: '동북동', E: '동', ESE: '동남동', SE: '남동', SSE: '남남동',
  S: '남', SSW: '남남서', SW: '남서', WSW: '서남서', W: '서', WNW: '서북서', NW: '북서', NNW: '북북서',
};
const windKo = (d) => (WIND_KO[d] ? `${WIND_KO[d]}풍` : d || '');

const shortArea = (a = '') => a.replace(/(특별자치시|특별자치도|특별시|광역시|도)$/, '');

function tempColor(t) {
  // cold blue -> teal -> green -> yellow -> orange -> red
  const stops = [
    [-15, [120, 140, 255]],
    [-5, [90, 169, 255]],
    [5, [80, 210, 230]],
    [12, [90, 215, 140]],
    [20, [245, 215, 90]],
    [27, [255, 160, 70]],
    [34, [255, 95, 95]],
  ];
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * k)).join(',')})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

function chip(icon, k, v, extra = '') {
  return `<div class="chip">${icon ? `<img src="${ICON(icon)}" alt="">` : ''}<span class="k">${esc(k)}</span><span class="v">${v}</span>${extra}</div>`;
}

function renderWeather() {
  const w = state.weather;
  metaText($('fc-meta'), 'weather');
  if (!w) {
    $('hourly').innerHTML = '<div class="empty">Loading weather…</div>';
    return;
  }
  $('now').classList.remove('loading');

  const r = w.region;
  $('loc').textContent = `${shortArea(r.area)} ${r.district} · ${r.town}`;
  $('provider').textContent = w.provider;

  const n = w.now;
  setImg($('now-icon'), ICON(n.icon, true));
  $('now-temp').textContent = fmtT(n.temp);
  $('now-text').textContent = n.text || '';
  $('now-text-en').textContent = n.textEn && n.textEn !== n.text ? n.textEn : '';

  const sep = '<span class="sep">·</span>';
  const sub = [];
  if (w.today) sub.push(`최고 <b>${fmtT(w.today.max)}°</b>`, `최저 <b>${fmtT(w.today.min)}°</b>`);
  if (n.feelsLike != null) sub.push(`체감 <b>${fmtT(n.feelsLike)}°</b>`);
  if (n.vsYesterday != null) {
    const d = n.vsYesterday;
    sub.push(d === 0 ? '어제와 같아요' : `어제보다 <b>${Math.abs(d).toFixed(1)}°</b> ${d > 0 ? '높아요' : '낮아요'}`);
  }
  $('now-sub').innerHTML = sub.join(sep);

  const a = w.air || {};
  const chips = [];
  if (n.humidity != null) chips.push(chip('humidity', '습도', `${Math.round(n.humidity)}%`));
  if (n.windSpeed != null) chips.push(chip('wind', '바람', `${esc(windKo(n.windDir))} ${fmtT(n.windSpeed)}m/s`));
  if (n.rain1h > 0) chips.push(chip('raindrops', '강수', `${fmtT(n.rain1h)}mm`));
  if (a.pm10 != null)
    chips.push(chip(null, '미세먼지', `${esc(a.pm10Legend || '')} ${a.pm10}`, `<span class="dot g-${a.pm10Grade}"></span>`));
  if (a.pm25 != null)
    chips.push(chip(null, '초미세먼지', `${esc(a.pm25Legend || '')} ${a.pm25}`, `<span class="dot g-${a.pm25Grade}"></span>`));
  if (w.uv) {
    const uvi = Math.min(11, Math.max(1, Math.round(w.uv.value || 1)));
    chips.push(chip(`uv-index-${uvi}`, '자외선', esc(w.uv.label || '')));
  }
  $('chips').innerHTML = chips.join('');

  $('warn').innerHTML = (w.warnings || []).map((t) => `<div class="w">⚠ ${esc(t)}</div>`).join('');

  renderHourly(w);
  renderDaily(w);
}

function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1.map((v) => v.toFixed(2))} ${c2.map((v) => v.toFixed(2))} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d;
}

function renderHourly(w) {
  const { ymd, hour } = ymdNow();
  const nowKey = `${ymd}${String(hour).padStart(2, '0')}`;
  const list = (w.hourly || []).filter((h) => `${h.ymd}${String(h.hour).padStart(2, '0')}` >= nowKey);
  const cols = [];
  for (let i = 0; i < list.length && cols.length < 12; i += 2) {
    const h = list[i];
    const pair = [h, list[i + 1]].filter(Boolean);
    cols.push({ ...h, rainProb: Math.max(...pair.map((x) => x.rainProb || 0)) });
  }
  if (!cols.length) {
    $('hourly').innerHTML = '<div class="empty">No hourly forecast</div>';
    return;
  }

  const temps = cols.map((c) => c.temp ?? 0);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const span = hi - lo || 1;
  const n = cols.length;
  // curve box is 1000 × 100 user units; text sits above each point
  const pts = temps.map((t, i) => [((i + 0.5) / 12) * 1000, 90 - ((t - lo) / span) * 80]);

  const colsHtml = cols
    .map((c, i) => {
      let label;
      let cls = '';
      if (i === 0) {
        label = '지금';
        cls = 'day';
      } else if (c.hour === 0 || (c.hour === 1 && cols[i - 1]?.hour === 23)) {
        label = '내일';
        cls = 'day';
      } else label = `${c.hour}시`;
      const p = c.rainProb || 0;
      return `<div class="hr"><div class="t ${cls}">${label}</div><img src="${ICON(c.icon)}" alt="" title="${esc(c.text)}"><div class="p ${p < 50 ? 'lo' : ''}">${p ? p + '%' : ''}</div></div>`;
    })
    .join('');

  const labels = cols
    .map(
      (c, i) =>
        `<span class="lbl ${i === 0 ? 'now' : ''}" style="left:${(pts[i][0] / 10).toFixed(2)}%;top:${pts[i][1]}%">${fmtT(
          Math.round(c.temp),
        )}°</span>`,
    )
    .join('');

  const line = smoothPath(pts.slice(0, n));
  const area = `${line} L${pts[n - 1][0]},100 L${pts[0][0]},100 Z`;
  $('hourly').innerHTML = `${colsHtml}
    <div class="curve">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        <defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </linearGradient></defs>
        <path d="${area}" fill="url(#hg)"/>
        <path d="${line}" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round"/>
      </svg>
      ${labels}
    </div>`;
}

function renderDaily(w) {
  const { ymd } = ymdNow();
  const days = (w.daily || []).filter((d) => d.ymd >= ymd).slice(0, 7);
  if (!days.length) {
    $('daily').innerHTML = '';
    return;
  }
  const gmin = Math.min(...days.map((d) => d.min ?? 99));
  const gmax = Math.max(...days.map((d) => d.max ?? -99));
  const span = gmax - gmin || 1;

  $('daily').innerHTML = days
    .map((d, i) => {
      const label = i === 0 ? '오늘' : i === 1 ? '내일' : d.dow;
      const dt = `${parseInt(d.ymd.slice(4, 6), 10)}.${parseInt(d.ymd.slice(6, 8), 10)}`;
      const dcls = i < 2 ? '' : d.dow === '일' ? 'sun' : d.dow === '토' ? 'sat' : '';
      const rp = (v) => (v >= 40 ? `<b>${v}</b>` : `${v ?? 0}`);
      const left = (((d.min ?? gmin) - gmin) / span) * 100;
      const width = Math.max(4, (((d.max ?? gmax) - (d.min ?? gmin)) / span) * 100);
      return `<div class="dy">
        <div class="d ${dcls}">${label}<small>${dt}</small></div>
        <div class="ic"><img src="${ICON(d.am.icon)}" alt="" title="오전 ${esc(d.am.text)}"><img src="${ICON(d.pm.icon)}" alt="" title="오후 ${esc(d.pm.text)}"></div>
        <div class="rp"><img src="${ICON('raindrop')}" alt=""><span>${rp(d.am.rain)}·${rp(d.pm.rain)}%</span></div>
        <div class="lo">${fmtT(d.min)}°</div>
        <div class="bar"><i style="left:${left}%;width:${Math.min(width, 100 - left)}%;background:linear-gradient(90deg,${tempColor(
          d.min,
        )},${tempColor(d.max)})"></i></div>
        <div class="hi">${fmtT(d.max)}°</div>
      </div>`;
    })
    .join('');
}

/* ---------------- sky ---------------- */

const PLANET_COLOR = { 수성: '#cfcac0', 금성: '#fff3cf', 화성: '#ff8a5c', 목성: '#f2d3a6', 토성: '#e6cf86' };
const DAY_MS = 86400000;

/** Moon disc with the lit part drawn for the current phase (0° new, 180° full; waxing lit on the right). */
function moonSvg(phaseDeg) {
  const r = 48;
  const rad = (phaseDeg * Math.PI) / 180;
  const rx = Math.abs(Math.cos(rad)) * r;
  const waxing = phaseDeg < 180;
  const gibbous = phaseDeg > 90 && phaseDeg < 270;
  const outer = waxing ? 1 : 0;
  const term = waxing ? (gibbous ? 1 : 0) : gibbous ? 0 : 1;
  const lit = `M50,2 A${r},${r} 0 0 ${outer} 50,98 A${rx.toFixed(2)},${r} 0 0 ${term} 50,2 Z`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <radialGradient id="mg" cx="42%" cy="38%" r="68%">
        <stop offset="0" stop-color="#fffbf0"/><stop offset=".65" stop-color="#eee8d8"/><stop offset="1" stop-color="#c9c2ae"/>
      </radialGradient>
      <clipPath id="mclip"><path d="${lit}"/></clipPath>
      <filter id="mglow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>
    </defs>
    <circle cx="50" cy="50" r="48" fill="rgba(210,220,255,.07)" stroke="rgba(255,255,255,.2)" stroke-width=".7"/>
    <path d="${lit}" fill="#fff4d6" opacity=".5" filter="url(#mglow)"/>
    <path d="${lit}" fill="url(#mg)"/>
    <g clip-path="url(#mclip)" fill="#7d7868" opacity=".2">
      <circle cx="36" cy="34" r="9"/><circle cx="57" cy="28" r="6"/><circle cx="63" cy="50" r="11"/>
      <circle cx="41" cy="61" r="7"/><circle cx="28" cy="48" r="4"/><circle cx="55" cy="72" r="4.5"/><circle cx="74" cy="66" r="3"/>
    </g>
  </svg>`;
}

function localDay(iso) {
  const d = new Date(iso);
  const p = parts(d, CFG.timezone);
  const dow = new Intl.DateTimeFormat('ko-KR', { timeZone: CFG.timezone, weekday: 'short' }).format(d);
  return { y: +p.year, m: +p.month, d: +p.day, hour: +p.hour, hhmm: `${p.hour}:${p.minute}`, dow, utc: Date.UTC(+p.year, +p.month - 1, +p.day) };
}

const md = (x) => `${x.m}.${x.d}`;

function eventView(e, today) {
  let day = localDay(e.time);
  if (e.night && day.hour < 12) day = localDay(new Date(new Date(e.time).getTime() - DAY_MS).toISOString());
  const diff = Math.round((day.utc - today.utc) / DAY_MS);
  const dd = diff <= 0 ? (e.night ? '오늘밤' : '오늘') : diff === 1 ? '내일' : `D-${diff}`;
  const date = `${day.y !== today.y && diff > 300 ? `${day.y}.` : ''}${md(day)} (${day.dow})`;
  const when = e.night ? `${date} 밤` : `${date} ${localDay(e.time).hhmm}`;
  const hot = (e.priority >= 3 && diff <= 14) || (e.priority >= 2 && diff <= 3);
  return { dd, when, hot, diff };
}

let evPages = [];
let evPage = 0;
let evTimer = null;

function renderSky() {
  const s = state.sky;
  if (!s) return;
  $('sky').classList.remove('loading');

  // Moon
  const m = s.moon;
  $('moon-svg').innerHTML = moonSvg(m.phaseDeg);
  $('moon-k').textContent = `Moon · 월령 ${m.ageDays != null ? m.ageDays.toFixed(1) : '—'}일`;
  $('moon-name').innerHTML = `${esc(m.name.ko)}<span>${Math.round(m.fraction * 100)}%</span>`;
  const rs = [
    m.rise && { t: m.rise, html: `월출 <b>${hhmmOf(m.rise)}</b>` },
    m.set && { t: m.set, html: `월몰 <b>${hhmmOf(m.set)}</b>` },
  ]
    .filter(Boolean)
    .sort((a, b) => a.t.localeCompare(b.t));
  $('moon-rs').innerHTML = rs.map((x) => x.html).join('<span class="sep">·</span>') || '오늘은 월출·월몰 없음';
  const nx = [
    m.nextFull && { t: m.nextFull, l: '보름' },
    m.nextNew && { t: m.nextNew, l: '삭' },
  ]
    .filter(Boolean)
    .sort((a, b) => a.t.localeCompare(b.t));
  $('moon-next').textContent = nx.map((x) => `${x.l} ${md(localDay(x.t))}`).join(' · ');

  // Sun & tonight
  const sun = s.sun;
  const dl = sun.dayLengthMin;
  $('sun-k').textContent = dl ? `Sun · 낮 ${Math.floor(dl / 60)}시간 ${dl % 60}분` : 'Sun';
  $('sun-rs').innerHTML = `<span><img src="${ICON('sunrise')}" alt="">${sun.rise ? hhmmOf(sun.rise) : '—'}</span><span><img src="${ICON(
    'sunset',
  )}" alt="">${sun.set ? hhmmOf(sun.set) : '—'}</span>`;
  const t = s.tonight || {};
  $('sky-dark').innerHTML =
    t.darkFrom && t.darkUntil
      ? `<img src="${ICON('starry-night')}" alt="">별 보기 <b>${hhmmOf(t.darkFrom)}–${hhmmOf(t.darkUntil)}</b>`
      : '';
  $('sky-dark').title = '천문박명 기준 완전히 어두운 시간';
  $('planets').innerHTML = (t.planets || [])
    .slice(0, 4)
    .map(
      (p) =>
        `<span class="pl" title="${esc(`${p.ko} ${p.when} ${p.dir}쪽 하늘 · 최고 고도 ${p.alt}° · ${p.mag}등급`)}"><i style="color:${
          PLANET_COLOR[p.ko] || '#fff'
        };background:${PLANET_COLOR[p.ko] || '#fff'}"></i>${esc(p.ko)}<em>${esc(p.when)} ${esc(p.dir)}</em></span>`,
    )
    .join('');

  renderEvents();
}

/** Astronomical events (computed) merged with ISS passes and aurora outlook (live data). */
function renderEvents() {
  const today = localDay(new Date().toISOString());
  const cutoff = new Date(Date.now() - 3 * 3600000).toISOString();
  const list = [...(state.sky?.events || []), ...(state.space?.events || [])]
    .filter((e) => e.priority >= 1 && e.time >= cutoff)
    .sort((a, b) => a.time.localeCompare(b.time));
  evPages = [];
  for (let i = 0; i < list.length && evPages.length < 5; i += 3) evPages.push(list.slice(i, i + 3));
  $('ev-body').innerHTML = evPages
    .map(
      (page, pi) => `<div class="ev-page" data-p="${pi}">${page
        .map((e) => {
          const v = eventView(e, today);
          const wx = window.SkyWx?.rateEvent(e, state.weather, CFG.timezone);
          const cls = [v.hot && !wx?.blocked ? 'hot' : '', wx?.blocked ? 'clouded' : '', `ev-${e.type}`].filter(Boolean).join(' ');
          return `<div class="ev ${esc(cls)}" title="${esc(`${e.titleEn} — ${localDay(e.time).hhmm} 기준`)}">
            <div class="dd">${v.dd}</div>
            <div><div class="et">${esc(e.title)}${wxChip(wx)}</div><div class="ex"><b>${esc(v.when)}</b> · ${esc(e.detail)}</div></div>
          </div>`;
        })
        .join('')}</div>`,
    )
    .join('');
  if (evPage >= evPages.length) evPage = 0;
  showEvPage(evPage);
  clearInterval(evTimer);
  if (evPages.length > 1) evTimer = setInterval(() => showEvPage(evPage + 1), (CFG.display.eventsRotateSeconds || 20) * 1000);
}

/** Small "will it be clear?" chip from the 기상청 forecast (see skywx.js). */
function wxChip(wx) {
  if (!wx) return '';
  const src = wx.source === 'hourly' ? '시간별' : '오전/오후';
  return `<span class="wx wx-${wx.level}" title="${esc(`기상청 ${src} 예보: ${wx.word} · ${wx.note}`)}"><img src="${ICON(wx.icon)}" alt="">${esc(wx.word)}</span>`;
}

/* ---------------- space weather & alerts ---------------- */

const CHANCE_TEXT = {
  possible: '한국에서도 사진 관측 가능 · 북쪽 하늘이 트인 어두운 곳',
  slim: '가능성 낮음 · 북쪽 지평선 장노출 사진 시도',
  none: '한국 관측 불가 · 고위도 오로라',
};

const ISS_SVG = `<svg viewBox="0 0 64 44" aria-hidden="true">
  <defs><linearGradient id="sp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe7a8"/><stop offset="1" stop-color="#c59a46"/></linearGradient></defs>
  <path d="M3 22h58" stroke="#e8ecff" stroke-width="2.2" stroke-linecap="round"/>
  <g fill="url(#sp)" stroke="rgba(0,0,0,.35)" stroke-width=".6">
    <rect x="6" y="3" width="8" height="16" rx="1"/><rect x="16" y="3" width="8" height="16" rx="1"/>
    <rect x="6" y="25" width="8" height="16" rx="1"/><rect x="16" y="25" width="8" height="16" rx="1"/>
    <rect x="40" y="3" width="8" height="16" rx="1"/><rect x="50" y="3" width="8" height="16" rx="1"/>
    <rect x="40" y="25" width="8" height="16" rx="1"/><rect x="50" y="25" width="8" height="16" rx="1"/>
  </g>
  <rect x="27" y="15" width="10" height="14" rx="2.5" fill="#f4f6ff"/>
  <rect x="29.5" y="29" width="5" height="7" rx="1.5" fill="#cfd6ef"/>
</svg>`;

const AURORA_SVG = `<svg viewBox="0 0 64 44" aria-hidden="true">
  <defs><linearGradient id="au" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#5dffb4"/><stop offset=".55" stop-color="#4fd6c8" stop-opacity=".8"/><stop offset="1" stop-color="#b06cff" stop-opacity="0"/></linearGradient></defs>
  <path d="M2 34C10 18 16 30 24 14s14 10 20-4 12 6 18-2v26H2Z" fill="url(#au)"/>
  <path d="M2 34C10 18 16 30 24 14s14 10 20-4 12 6 18-2" fill="none" stroke="#9dffd2" stroke-width="1.2" opacity=".8"/>
  <path d="M2 38h60" stroke="rgba(255,255,255,.5)" stroke-width="1.5" stroke-linecap="round"/>
  <path d="M8 38l6-5 5 3 7-6 6 5 6-3 7 4 5-2 6 4" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.2"/>
</svg>`;

function renderKp() {
  const k = state.space?.kp;
  const el = $('kp');
  if (!k || k.now == null) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.className = `kp ${k.g ? 'storm' : k.now >= 4 ? 'active' : ''}`;
  const ahead = k.max24 != null && k.max24 >= 5 && k.max24 > k.now ? ` → ${k.max24.toFixed(0)} 예보` : '';
  el.textContent = `Kp ${k.nowLabel} ${k.label}${ahead}`;
  el.title = 'NOAA 지자기 지수 Kp (0–9) · 5 이상이면 지자기 폭풍(G1–G5), 오로라가 강해집니다';
}

/** What, if anything, deserves the banner right now: an ISS pass soon/now, or an aurora alert. */
function currentAlert(now) {
  const sp = state.space;
  if (!sp) return null;
  const lead = (CFG.sky?.alertMinutes || 15) * 60000;
  for (const p of sp.iss?.passes || []) {
    const s = Date.parse(p.start.time);
    const e = Date.parse(p.end.time);
    if (now < s - lead || now > e + 30000) continue;
    const live = now >= s;
    const wx = window.SkyWx?.ratePoint(p.start.time, state.weather, CFG.timezone);
    const route = `${hhmmOf(p.start.time)} ${p.start.dir}${p.appears ? '에서 나타나' : ''} → 최고 ${p.max.alt}° ${p.max.dir} → ${hhmmOf(p.end.time)} ${p.end.dir}${p.vanishes ? '에서 사라짐' : ''}`;
    return {
      kind: 'iss',
      live,
      icon: ISS_SVG,
      title: live ? '지금 ISS가 지나가는 중이에요' : wx?.blocked ? 'ISS가 곧 지나가지만 하늘이 흐려요' : 'ISS 국제우주정거장이 곧 지나가요',
      sub: `${route} · ${p.mag.toFixed(1)}등급 · 약 ${Math.max(1, Math.round(p.durationSec / 60))}분`,
      wx,
      badge: live ? 'LIVE' : `${Math.max(1, Math.ceil((s - now) / 60000))}분 후`,
    };
  }
  const k = sp.kp;
  const dark = (sp.dark || []).some((w) => now >= Date.parse(w.from) && now <= Date.parse(w.until));
  if (k && k.chanceNow && k.chanceNow !== 'none' && dark) {
    const wx = window.SkyWx?.ratePoint(new Date(now).toISOString(), state.weather, CFG.timezone);
    return { kind: 'aurora', live: true, icon: AURORA_SVG, title: `지금 지자기 폭풍 Kp ${k.nowLabel} (G${k.g})`, sub: CHANCE_TEXT[k.chanceNow], badge: 'LIVE', wx };
  }
  const today = localDay(new Date(now).toISOString());
  const hour = today.hour;
  for (const e of sp.events || []) {
    if (e.type !== 'aurora' || e.chance === 'none') continue;
    if (eventView(e, today).diff > 0 || (hour >= 7 && hour < 15)) continue;
    const wx = window.SkyWx?.rateEvent(e, state.weather, CFG.timezone);
    return { kind: 'aurora', live: false, icon: AURORA_SVG, title: `오로라 주의보 · 오늘 밤 지자기 폭풍`, sub: `${e.detail} · ${hhmmOf(e.time)}경`, badge: '오늘 밤', wx };
  }
  return null;
}

function previewAlert() {
  const kind = CFG.previewAlert;
  if (kind === 'aurora') {
    return { kind: 'aurora', live: false, icon: AURORA_SVG, title: '오로라 주의보 · 오늘 밤 지자기 폭풍', sub: `Kp 8+ · ${CHANCE_TEXT.slim} · 00:00경`, badge: '오늘 밤' };
  }
  const n = Math.max(1, Number(String(kind).split(':')[1]) || 1);
  const p = state.space?.iss?.passes?.[n - 1];
  return p ? currentAlert(Date.parse(p.start.time) - 9 * 60000) : null;
}

let alertKey = '';
function renderAlert() {
  const a = CFG.previewAlert ? previewAlert() : currentAlert(Date.now());
  const box = $('alert');
  if (!a) {
    box.classList.remove('show');
    alertKey = '';
    return;
  }
  box.className = `alert show ${a.kind}${a.live ? ' live' : ''}${a.wx?.blocked ? ' clouded' : ''}`;
  const wxEl = $('al-wx');
  wxEl.hidden = !a.wx;
  if (a.wx) {
    wxEl.className = `al-wx wx-${a.wx.level}`;
    wxEl.innerHTML = `<img src="${ICON(a.wx.icon)}" alt=""><span>${esc(a.wx.word)}</span>`;
    wxEl.title = `기상청 예보: ${a.wx.word} · ${a.wx.note}`;
  }
  if (alertKey !== a.kind + a.title) $('al-ic').innerHTML = a.icon;
  alertKey = a.kind + a.title;
  $('al-t').textContent = a.title;
  $('al-s').textContent = a.sub;
  $('al-cd').textContent = a.badge;
}

function showEvPage(i) {
  if (!evPages.length) return;
  evPage = (i + evPages.length) % evPages.length;
  document.querySelectorAll('.ev-page').forEach((p) => p.classList.toggle('show', +p.dataset.p === evPage));
}

/* ---------------- markets ---------------- */

let sparkId = 0;
function spark(vals) {
  const v = (vals || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return '<svg></svg>';
  const W = 100;
  const H = 25;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const span = hi - lo || 1;
  const pts = v.map((x, i) => [(i / (v.length - 1)) * W, 2 + (1 - (x - lo) / span) * (H - 4)]);
  const line = 'M' + pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' L');
  const color = v[v.length - 1] >= v[0] ? 'var(--up)' : 'var(--down)';
  const id = `sp${++sparkId}`;
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" style="stop-color:${color}" stop-opacity=".38"/><stop offset="1" style="stop-color:${color}" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${line} L${W},${H} L0,${H} Z" fill="url(#${id})"/>
    <path d="${line}" fill="none" style="stroke:${color}" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="1.6" style="fill:${color}"/>
  </svg>`;
}

function mkRow(x) {
  if (!x || x.error) {
    return `<div class="mk err"><div class="n">${esc(x?.name)}</div><svg></svg><div class="pr">—</div><div class="ch flat">—</div></div>`;
  }
  const dir = x.change > 0 ? 'up' : x.change < 0 ? 'down' : 'flat';
  const pct = `${x.changePct > 0 ? '+' : ''}${fmt(x.changePct, 2)}%`;
  const st =
    x.kind === 'index'
      ? `<span class="st ${x.status === 'OPEN' ? 'open' : ''}" title="${esc(x.status === 'OPEN' ? 'Market open' : 'Market closed')}"></span>`
      : '';
  const sub = x.kind === 'fx' && x.place && !/^1 /.test(x.place) ? `<small>${esc(x.place)}</small>` : '';
  const chg = `${x.change > 0 ? '▲' : x.change < 0 ? '▼' : ''} ${fmt(Math.abs(x.change ?? 0), 2)}`;
  return `<div class="mk" title="${esc(`${x.name} ${chg} (${pct})`)}">
    <div class="n">${st}${esc(x.name)}${sub}</div>
    ${spark(x.history)}
    <div class="pr">${fmt(x.price, 2)}</div>
    <div class="ch ${dir}">${pct}</div>
  </div>`;
}

function renderMarkets() {
  const m = state.markets;
  metaText($('mk-meta'), 'markets');
  if (!m) {
    $('mk-indices').innerHTML = '<div class="empty">Loading markets…</div>';
    return;
  }
  sparkId = 0;
  $('mk-indices').innerHTML = m.indices.map(mkRow).join('');
  $('mk-fx').innerHTML = m.fx.map(mkRow).join('');
  const st = state.status.markets;
  if (st?.ok) $('mk-meta').textContent = `3-month trend · ${hhmmOf(st.at)}`;
}

/* ---------------- news ---------------- */

let newsPages = [];
let newsPage = 0;
let newsTimer = null;

function ago(iso) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return new Intl.DateTimeFormat('en-US', { timeZone: CFG.timezone, month: 'short', day: 'numeric' }).format(new Date(iso));
}

const srcClass = (s) => 's-' + String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');

function newsMeta(it) {
  const fresh = it.published && Date.now() - new Date(it.published).getTime() < 60 * 60000;
  return `<div class="nm"><span class="src ${srcClass(it.source)}">${esc(it.source)}</span>${
    fresh ? '<span class="brk">JUST IN</span>' : ''
  }<span class="ago" data-t="${esc(it.published || '')}">${ago(it.published)}</span></div>`;
}

function refreshNewsTimes() {
  document.querySelectorAll('#news-body .ago').forEach((el) => (el.textContent = ago(el.dataset.t)));
}

function renderNews() {
  const n = state.news;
  metaText($('nw-meta'), 'news');
  const body = $('news-body');
  if (!n || !n.items?.length) {
    body.innerHTML = '<div class="empty">Loading headlines…</div>';
    return;
  }
  const items = n.items.filter((it) => /^https?:\/\//.test(it.link));
  const PER = 3; // one featured story + two headlines per page
  newsPages = [];
  for (let i = 0; i < items.length && newsPages.length < 10; i += PER) {
    const page = items.slice(i, i + PER);
    const withImg = page.findIndex((it) => it.image && /^https:\/\//.test(it.image));
    if (withImg > 0) page.unshift(page.splice(withImg, 1)[0]);
    newsPages.push(page);
  }

  body.innerHTML = newsPages
    .map((page, pi) => {
      const [f, ...rest] = page;
      const hasImg = f.image && /^https:\/\//.test(f.image);
      return `<div class="news-page" data-p="${pi}">
        <div class="nf" data-link="${esc(f.link)}" ${hasImg ? '' : 'style="grid-template-columns:1fr"'}>
          ${hasImg ? `<div class="im" data-img="${esc(f.image)}"></div>` : ''}
          <div>${newsMeta(f)}<div class="tt">${esc(f.title)}</div>${!hasImg && f.summary ? `<div class="sm">${esc(f.summary)}</div>` : ''}</div>
        </div>
        ${rest.map((it) => `<div class="ni" data-link="${esc(it.link)}">${newsMeta(it)}<div class="tt">${esc(it.title)}</div></div>`).join('')}
      </div>`;
    })
    .join('');

  body.querySelectorAll('[data-img]').forEach((el) => {
    el.style.backgroundImage = `url("${el.dataset.img.replace(/["\\\n]/g, '')}")`;
  });
  body.querySelectorAll('[data-link]').forEach((el) => el.addEventListener('click', () => dash.openExternal(el.dataset.link)));

  $('news-pager').innerHTML = newsPages.map(() => '<i></i>').join('');
  if (newsPage >= newsPages.length) newsPage = 0;
  showNewsPage(newsPage);

  clearInterval(newsTimer);
  newsTimer = setInterval(() => showNewsPage(newsPage + 1), (CFG.display.newsRotateSeconds || 25) * 1000);
}

function showNewsPage(i) {
  if (!newsPages.length) return;
  newsPage = (i + newsPages.length) % newsPages.length;
  document.querySelectorAll('.news-page').forEach((p) => p.classList.toggle('show', +p.dataset.p === newsPage));
  document.querySelectorAll('#news-pager i').forEach((d, j) => d.classList.toggle('on', j === newsPage));
}

/* ---------------- wallpaper ---------------- */

let bgFront = null;
let bgSrc = null;

function renderWallpaper() {
  const w = state.wallpaper;
  if (!w?.src) return;
  if (w.src === bgSrc) return applyScrim(w.luma);
  const img = new Image();
  img.onload = () => {
    bgSrc = w.src;
    const next = bgFront === 'bg-a' ? $('bg-b') : $('bg-a');
    const prev = bgFront ? $(bgFront) : null;
    next.style.backgroundImage = `url("${w.src}")`;
    next.classList.add('show');
    if (prev) prev.classList.remove('show');
    bgFront = next.id;
    applyScrim(w.luma);

    $('cap-title').innerHTML = `${esc(w.title)}${w.subtitle ? `<span class="ko">${esc(w.subtitle)}</span>` : ''}`;
    $('cap-sub').textContent = [w.copyright, w.source].filter(Boolean).join(' · ');
    $('caption').classList.add('show');
  };
  img.src = w.src;
}

// Darken the overlay more on bright photos (snow, ice, sky) so text stays readable.
function applyScrim(luma) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const k = (l, base) => (l == null ? base : clamp(0.16 + (l - 0.25) * 1.15, 0.14, 0.7));
  const st = document.documentElement.style;
  st.setProperty('--scrim-tl', k(luma?.tl, 0.42).toFixed(3));
  st.setProperty('--scrim-tr', k(luma?.tr, 0.36).toFixed(3));
  st.setProperty('--scrim-b', clamp(k(luma?.bottom, 0.5) + 0.12, 0.3, 0.75).toFixed(3));
}

/* ---------------- wiring ---------------- */

const renderers = {
  weather: () => {
    renderWeather();
    renderEvents(); // sky-clarity chips follow the forecast
    renderAlert();
  },
  markets: renderMarkets,
  news: renderNews,
  wallpaper: renderWallpaper,
  sky: renderSky,
  space: () => {
    renderEvents();
    renderKp();
    renderAlert();
  },
};

// Slow "Ken Burns" drift of the photo. Stepped at 5 fps instead of a 60 fps CSS animation:
// the motion is ~0.5 px per step (invisible), but the glass blur is recomputed 12× less often.
let kbTimer = null;
function startKenBurns() {
  clearInterval(kbTimer);
  const layers = [$('bg-a'), $('bg-b')];
  if (CFG.display.kenBurns === false) {
    layers.forEach((l) => (l.style.transform = 'scale(1.02)'));
    return;
  }
  const PERIOD = 150000;
  const t0 = Date.now();
  const step = () => {
    const t = ((Date.now() - t0) % (2 * PERIOD)) / PERIOD;
    const e = 0.5 - 0.5 * Math.cos(Math.PI * (t <= 1 ? t : 2 - t));
    const tr = `scale(${(1.02 + 0.1 * e).toFixed(5)}) translate3d(${(-1.6 * e).toFixed(4)}%, ${(-1.2 * e).toFixed(4)}%, 0)`;
    layers.forEach((l) => (l.style.transform = tr));
  };
  step();
  kbTimer = setInterval(step, 200);
}

function applyConfig() {
  startKenBurns();
  document.body.classList.toggle('us-colors', CFG.upColor === 'green');
}

let idleTimer = null;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
}

document.addEventListener('mousemove', wake);
document.addEventListener('keydown', async (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'n') {
    toast('Fetching a new photo…');
    await dash.nextWallpaper();
  } else if (k === 'r') {
    toast('Refreshing…');
    await dash.refresh();
    toast('Up to date');
  } else if (k === 'f') {
    dash.toggleFullscreen();
  } else if (e.key === 'ArrowRight') {
    showNewsPage(newsPage + 1);
  } else if (e.key === 'ArrowLeft') {
    showNewsPage(newsPage - 1);
  }
});

async function init() {
  if (!window.dash) {
    document.body.innerHTML = '<p style="padding:2rem">Run with Electron: <code>npm start</code></p>';
    return;
  }
  const all = await dash.getAll();
  CFG = { ...CFG, ...all.config, display: { ...CFG.display, ...(all.config?.display || {}) } };
  Object.assign(state, all.store);
  state.status = all.status || {};
  applyConfig();

  tickClock();
  setInterval(tickClock, 1000);
  setInterval(renderAlert, 15000);
  for (const name of Object.keys(renderers)) renderers[name]();

  dash.onUpdate(({ name, data, status }) => {
    if (data != null) state[name] = data;
    state.status[name] = status;
    renderers[name]?.();
  });
  wake();
}

init();
