'use strict';
/**
 * Android counterpart of main.js + preload.js: runs the data sources from src/ inside the page and
 * provides the same `window.dash` API that Electron's preload does, so renderer/ is used unchanged.
 */
/* global Native, SkyWx */

const { loadConfig, DEFAULTS } = require('../../src/config');
const { fetchWeather } = require('../../src/weather');
const { fetchMarkets } = require('../../src/markets');
const { fetchNews } = require('../../src/news');
const { WallpaperManager } = require('../../src/wallpaper');
const { computeSky } = require('../../src/sky');
const { computeSpace, isDark, KP_LABEL, CHANCE_TEXT } = require('../../src/space');
const fs = require('fs');

DEFAULTS.display.keepScreenOn = true; // a tablet on a stand would otherwise go dark after a minute

const { config: cfg, file: configFile } = loadConfig('');
const wallpapers = new WallpaperManager('', cfg);
const CACHE = 'cache.json';

const store = { weather: null, markets: null, news: null, wallpaper: null, sky: null, space: null };
const status = {};
let listener = () => {};

try {
  Object.assign(store, JSON.parse(fs.readFileSync(CACHE)));
} catch {
  /* no cache yet */
}
if (store.wallpaper && !fs.existsSync(store.wallpaper.file)) store.wallpaper = null;

let saveTimer = null;
function saveCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(CACHE, JSON.stringify(store));
    } catch (e) {
      console.warn('[cache]', e.message);
    }
  }, 2000);
}

/** Average brightness (0..1) of the photo's top-left, top-right and bottom areas. */
async function lumaOf(src) {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 40;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, 64, 40);
    const px = g.getImageData(0, 0, 64, 40).data;
    const region = (x0, y0, x1, y1) => {
      let sum = 0;
      let n = 0;
      for (let y = Math.floor(y0 * 40); y < Math.floor(y1 * 40); y++) {
        for (let x = Math.floor(x0 * 64); x < Math.floor(x1 * 64); x++, n++) {
          const i = (y * 64 + x) * 4;
          sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
        }
      }
      return +(sum / n).toFixed(3);
    };
    return { tl: region(0, 0, 0.45, 0.55), tr: region(0.55, 0, 1, 0.55), bottom: region(0, 0.55, 1, 1) };
  } catch (e) {
    console.warn('[wallpaper] luma failed', e.message);
    return null;
  }
}

async function wallpaperPayload(w) {
  const src = `/data/${w.file}`;
  const luma = store.wallpaper?.src === src && store.wallpaper.luma ? store.wallpaper.luma : await lumaOf(src);
  return { ...w, src, luma };
}

/** Where the sky is calculated for: config override, else the weather location, else Seoul. */
function skyLocation() {
  const r = store.weather?.region || {};
  return {
    lat: cfg.sky.lat ?? r.lat ?? 37.5665,
    lon: cfg.sky.lon ?? r.lon ?? 126.978,
    place: r.town ? `${r.district} ${r.town}` : '서울',
  };
}

const jobs = {
  weather: () => fetchWeather(cfg),
  markets: () => fetchMarkets(cfg),
  news: () => fetchNews(cfg),
  wallpaper: async () => wallpaperPayload(await wallpapers.ensureToday()),
  sky: async () => computeSky({ ...skyLocation(), tz: cfg.timezone }),
  space: async () => {
    const { lat, lon } = skyLocation();
    const out = await computeSpace({ lat, lon, tz: cfg.timezone, userDir: '', issMinAltitude: cfg.sky.issMinAltitude });
    for (const [k, msg] of Object.entries(out.errors)) console.warn(`[space:${k}]`, msg);
    return out;
  },
};

/* ---------------- notifications: ISS passes, aurora ---------------- */

const hhmm = (iso) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: cfg.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** Hand the upcoming alerts to Android's alarm clock, so they arrive even when the dashboard is closed. */
function scheduleAlerts() {
  const sp = store.space;
  if (!sp) return;
  const list = [];
  const now = Date.now();
  const lead = cfg.sky.alertMinutes * 60_000;

  if (cfg.sky.notify) {
    for (const p of sp.iss?.passes || []) {
      const start = Date.parse(p.start.time);
      if (start < now) continue;
      const wx = SkyWx.ratePoint(p.start.time, store.weather, cfg.timezone);
      if (wx?.blocked && cfg.sky.skipCloudy) continue;
      const at = Math.max(now, start - lead);
      const route = `${hhmm(p.start.time)} ${p.start.dir}${p.appears ? '에서 나타나' : ''} → 최고 ${p.max.alt}° ${p.max.dir} → ${hhmm(p.end.time)} ${p.end.dir}${p.vanishes ? '에서 사라짐' : ''}`;
      list.push({
        key: `iss:${Math.round(start / 600_000)}`, // stable even if a recompute shifts the time by seconds
        at,
        title: `ISS가 ${Math.max(1, Math.round((start - at) / 60_000))}분 후 지나가요`,
        body: `${route} · ${p.mag.toFixed(1)}등급, 약 ${Math.round(p.durationSec / 60)}분${wx ? ` · 기상청 ${wx.word}` : ''}`,
      });
    }
    for (const n of sp.aurora || []) {
      if (n.chance === 'none') continue;
      const t = Date.parse(n.time);
      if (t - now > 18 * 3600_000 || t + 3 * 3600_000 < now) continue;
      const wx = SkyWx.rateEvent({ type: 'aurora', time: n.time }, store.weather, cfg.timezone);
      list.push({
        key: `aurora:${n.night}`,
        at: now,
        title: `오로라 주의보 · 오늘 밤 지자기 폭풍 G${n.g}`,
        body: `Kp ${KP_LABEL(n.kp)} 예보 (${hhmm(n.time)}경) · ${CHANCE_TEXT[n.chance]}${wx ? ` · 기상청 ${wx.word} (${wx.note})` : ''}`,
      });
    }
    if (sp.kp && sp.kp.chanceNow !== 'none' && isDark(sp.dark)) {
      const wx = SkyWx.ratePoint(new Date().toISOString(), store.weather, cfg.timezone);
      list.push({
        key: `aurora-now:${new Date().toDateString()}`,
        at: now,
        title: `지금 지자기 폭풍 Kp ${sp.kp.nowLabel} (G${sp.kp.g})`,
        body: `${CHANCE_TEXT[sp.kp.chanceNow]}${wx ? ` · 기상청 ${wx.word}` : ''}`,
      });
    }
  }
  Native.scheduleAlerts(JSON.stringify(list));
}

/* ---------------- refresh ---------------- */

const running = {};
function run(name, fn = jobs[name]) {
  running[name] ??= (async () => {
    try {
      store[name] = await fn();
      status[name] = { ok: true, at: new Date().toISOString() };
      saveCache();
      if (name === 'weather') {
        // Sky depends on the weather location's coordinates: recompute when they arrive or change.
        const { lat, lon } = skyLocation();
        if (store.sky?.lat !== lat || store.sky?.lon !== lon) setTimeout(() => run('sky'), 0);
        if (store.space?.lat !== lat || store.space?.lon !== lon) setTimeout(() => run('space'), 0);
      }
      if (name === 'space' || name === 'weather') scheduleAlerts();
    } catch (e) {
      console.warn(`[${name}]`, e.message);
      status[name] = { ok: false, at: new Date().toISOString(), error: e.message };
    } finally {
      running[name] = null;
    }
    listener({ name, data: store[name], status: status[name] });
  })();
  return running[name];
}

const minutes = {
  weather: cfg.weather.refreshMinutes,
  markets: cfg.markets.refreshMinutes,
  news: cfg.news.refreshMinutes,
  sky: cfg.sky.refreshMinutes,
  space: cfg.sky.spaceRefreshMinutes,
  wallpaper: cfg.wallpaper.checkMinutes,
};
const refreshAll = () => Promise.all(Object.keys(jobs).map((n) => run(n)));

for (const [name, m] of Object.entries(minutes)) setInterval(() => run(name), Math.max(1, m) * 60_000);

// Back on screen (timers were paused): refresh whatever is due. The delay gives Wi-Fi time to reconnect.
window.__resume = () =>
  setTimeout(() => {
    for (const [name, m] of Object.entries(minutes)) {
      const st = status[name];
      if (st && (!st.ok || Date.now() - Date.parse(st.at) >= m * 60_000)) run(name);
    }
  }, 1500);

Native.keepScreenOn(!!cfg.display.keepScreenOn);

window.dash = {
  getAll: async () => {
    setTimeout(refreshAll, 0); // after the page has shown the cached data
    return {
      store,
      status,
      config: {
        timezone: cfg.timezone,
        upColor: cfg.markets.upColor,
        display: { ...cfg.display, eventsRotateSeconds: cfg.sky.eventsRotateSeconds },
        sky: { alertMinutes: cfg.sky.alertMinutes },
        previewAlert: null,
        configFile,
      },
    };
  },
  onUpdate: (cb) => (listener = cb),
  refresh: refreshAll,
  nextWallpaper: () => run('wallpaper', async () => wallpaperPayload(await wallpapers.next())),
  openExternal: (url) => Native.openUrl(url),
  toggleFullscreen: () => {},
  quit: () => {},
};

require('./touch')({ cfg, configFile });
