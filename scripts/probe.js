'use strict';

// Run the data fetchers without Electron: `npm run probe` (prints a summary of each source).

const os = require('os');
const path = require('path');
const fs = require('fs');
const { DEFAULTS } = require('../src/config');
const { fetchWeather } = require('../src/weather');
const { fetchMarkets } = require('../src/markets');
const { fetchNews } = require('../src/news');
const { WallpaperManager } = require('../src/wallpaper');

(async () => {
  const cfg = DEFAULTS;
  const t = async (name, fn) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      console.log(`\n✔ ${name} (${Date.now() - t0} ms)`);
      return r;
    } catch (e) {
      console.log(`\n✘ ${name}: ${e.stack || e}`);
      return null;
    }
  };

  const w = await t('weather', () => fetchWeather(cfg));
  if (w) {
    console.log(w.provider, w.region, w.now, w.air, w.uv, w.sun);
    console.log('hourly', w.hourly.length, w.hourly.slice(0, 3));
    console.log('daily', w.daily.length, w.daily.slice(0, 2));
    console.log('warnings', w.warnings);
  }

  const m = await t('markets', () => fetchMarkets(cfg));
  if (m) for (const x of [...m.indices, ...m.fx]) console.log(x.name, x.price, x.change, x.changePct, x.status, x.history?.length, x.error || '');

  const n = await t('news', () => fetchNews(cfg));
  if (n) {
    console.log('failed feeds:', n.failed);
    for (const x of n.items.slice(0, 8)) console.log(`[${x.source}] ${x.published} ${x.title} ${x.image ? '🖼' : ''}`);
  }

  if (process.argv.includes('--wallpaper')) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-probe-'));
    const wm = new WallpaperManager(dir, cfg);
    const p = await t('wallpaper', () => wm.ensureToday());
    if (p) console.log(p, fs.statSync(p.file).size, 'bytes');
  }
})();
