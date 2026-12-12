'use strict';

const { app, BrowserWindow, ipcMain, shell, powerMonitor, powerSaveBlocker, screen, nativeImage, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const { loadConfig } = require('./src/config');
const { fetchWeather } = require('./src/weather');
const { fetchMarkets } = require('./src/markets');
const { fetchNews } = require('./src/news');
const { WallpaperManager } = require('./src/wallpaper');
const { computeSky } = require('./src/sky');
const { computeSpace, isDark, KP_LABEL, CHANCE_TEXT } = require('./src/space');
const SkyWx = require('./renderer/skywx'); // same sky-clarity rating the page shows

const args = process.argv.slice(1);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const flagValue = (name) => flag(name)?.split('=')[1];

// Off-screen test renders may run next to the real dashboard; everything else is single-instance.
if (!flag('offscreen') && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let cfg = null;
let wallpapers = null;
const cacheFile = () => path.join(app.getPath('userData'), 'cache.json');

// Last good payload of every source (also persisted so a cold start offline still shows data).
const store = { weather: null, markets: null, news: null, wallpaper: null, sky: null, space: null };
const status = {}; // name -> { ok, at, error }

function loadCache() {
  try {
    Object.assign(store, JSON.parse(fs.readFileSync(cacheFile(), 'utf8')));
  } catch {
    /* no cache yet */
  }
}

let saveTimer = null;
function saveCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(cacheFile(), JSON.stringify(store));
    } catch (e) {
      console.warn('[cache] write failed', e.message);
    }
  }, 2000);
}

function send(name) {
  if (win && !win.isDestroyed()) win.webContents.send('update', { name, data: store[name], status: status[name] });
}

/** Average brightness (0..1) of the photo's top-left, top-right and bottom areas. */
const lumaMemo = new Map();
function lumaOf(file) {
  if (!lumaMemo.has(file)) lumaMemo.set(file, computeLuma(file));
  return lumaMemo.get(file);
}

function computeLuma(file) {
  try {
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return null;
    const small = img.resize({ width: 64, height: 40, quality: 'good' });
    const { width, height } = small.getSize();
    const px = small.toBitmap(); // BGRA
    const region = (x0, y0, x1, y1) => {
      let sum = 0;
      let n = 0;
      for (let y = Math.floor(y0 * height); y < Math.floor(y1 * height); y++) {
        for (let x = Math.floor(x0 * width); x < Math.floor(x1 * width); x++) {
          const i = (y * width + x) * 4;
          sum += (0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2]) / 255;
          n++;
        }
      }
      return n ? +(sum / n).toFixed(3) : null;
    };
    return { tl: region(0, 0, 0.45, 0.55), tr: region(0.55, 0, 1, 0.55), bottom: region(0, 0.55, 1, 1) };
  } catch (e) {
    console.warn('[wallpaper] luma failed', e.message);
    return null;
  }
}

function wallpaperPayload(w) {
  if (!w) return null;
  return { ...w, src: pathToFileURL(w.file).href, luma: w.luma || lumaOf(w.file) };
}

const jobs = {
  weather: () => fetchWeather(cfg),
  markets: () => fetchMarkets(cfg),
  news: () => fetchNews(cfg),
  wallpaper: async () => wallpaperPayload(await wallpapers.ensureToday()),
  sky: async () => {
    const { lat, lon, place } = skyLocation();
    return computeSky({ lat, lon, tz: cfg.timezone, place });
  },
  space: async () => {
    const { lat, lon } = skyLocation();
    const out = await computeSpace({ lat, lon, tz: cfg.timezone, userDir: app.getPath('userData'), issMinAltitude: cfg.sky.issMinAltitude });
    for (const [k, msg] of Object.entries(out.errors)) console.warn(`[space:${k}]`, msg);
    return out;
  },
};

/** Where the sky is calculated for: config override, else the weather location, else Seoul. */
function skyLocation() {
  const r = store.weather?.region || {};
  return {
    lat: cfg.sky.lat ?? r.lat ?? 37.5665,
    lon: cfg.sky.lon ?? r.lon ?? 126.978,
    place: r.town ? `${r.district} ${r.town}` : '서울',
  };
}

/* ---------------- desktop notifications: ISS passes, aurora ---------------- */

const notified = new Set();
let alertTimers = [];
const hhmm = (iso) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: cfg.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

function notify(key, title, body) {
  if (notified.has(key)) return;
  notified.add(key);
  const n = new Notification({ title, body, icon: path.join(__dirname, 'assets', 'icon.png'), urgency: 'normal' });
  n.on('click', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  n.show();
}

function scheduleAlerts() {
  alertTimers.forEach(clearTimeout);
  alertTimers = [];
  const sp = store.space;
  if (!sp || !cfg.sky.notify || !Notification.isSupported()) return;
  const now = Date.now();
  const lead = cfg.sky.alertMinutes * 60_000;

  for (const p of sp.iss?.passes || []) {
    const start = Date.parse(p.start.time);
    const key = `iss:${Math.round(start / 600_000)}`; // stable even if a recompute shifts the time by seconds
    if (start < now || start - lead - now > 2 * 86400_000) continue;
    const route = `${hhmm(p.start.time)} ${p.start.dir}${p.appears ? '에서 나타나' : ''} → 최고 ${p.max.alt}° ${p.max.dir} → ${hhmm(p.end.time)} ${p.end.dir}${p.vanishes ? '에서 사라짐' : ''}`;
    alertTimers.push(
      setTimeout(() => {
        // Judge the clouds with the forecast as it stands when the alert is due.
        const wx = SkyWx.ratePoint(p.start.time, store.weather, cfg.timezone);
        if (wx?.blocked && cfg.sky.skipCloudy) {
          console.log(`[alerts] ISS pass ${p.start.time}: not notifying, 기상청 forecasts ${wx.word}`);
          return;
        }
        const mins = Math.max(1, Math.round((start - Date.now()) / 60_000));
        const sky = wx ? ` · 기상청 ${wx.word}` : '';
        notify(key, `ISS가 ${mins}분 후 지나가요`, `${route} · ${p.mag.toFixed(1)}등급, 약 ${Math.round(p.durationSec / 60)}분${sky}`);
      }, Math.max(0, start - lead - now)),
    );
  }

  // Aurora: tonight's forecast reaches the observer's latitude, or a storm is under way after dark.
  for (const n of sp.aurora || []) {
    if (n.chance === 'none') continue;
    const t = Date.parse(n.time);
    if (t - now > 18 * 3600_000 || t + 3 * 3600_000 < now) continue;
    const wx = SkyWx.rateEvent({ type: 'aurora', time: n.time }, store.weather, cfg.timezone);
    const sky = wx ? ` · 기상청 ${wx.word} (${wx.note})` : '';
    notify(`aurora:${n.night}`, `오로라 주의보 · 오늘 밤 지자기 폭풍 G${n.g}`, `Kp ${KP_LABEL(n.kp)} 예보 (${hhmm(n.time)}경) · ${CHANCE_TEXT[n.chance]}${sky}`);
  }
  if (sp.kp && sp.kp.chanceNow !== 'none' && isDark(sp.dark)) {
    const wx = SkyWx.ratePoint(new Date().toISOString(), store.weather, cfg.timezone);
    const sky = wx ? ` · 기상청 ${wx.word}` : '';
    notify(`aurora-now:${new Date().toDateString()}`, `지금 지자기 폭풍 Kp ${sp.kp.nowLabel} (G${sp.kp.g})`, `${CHANCE_TEXT[sp.kp.chanceNow]}${sky}`);
  }
}

const running = {};
async function run(name, fn = jobs[name]) {
  if (running[name]) return running[name];
  running[name] = (async () => {
    try {
      store[name] = await fn();
      status[name] = { ok: true, at: new Date().toISOString() };
      saveCache();
      // Sky depends on the weather location's coordinates: recompute when they arrive or change.
      if (name === 'weather') {
        const { lat, lon } = skyLocation();
        if (store.sky?.lat !== lat || store.sky?.lon !== lon) setTimeout(() => run('sky'), 0);
        if (store.space?.lat !== lat || store.space?.lon !== lon) setTimeout(() => run('space'), 0);
      }
      if (name === 'space') scheduleAlerts();
    } catch (e) {
      console.warn(`[${name}]`, e.message);
      status[name] = { ok: false, at: new Date().toISOString(), error: e.message };
    } finally {
      running[name] = null;
    }
    send(name);
  })();
  return running[name];
}

function refreshAll() {
  return Promise.all(Object.keys(jobs).map((n) => run(n)));
}

function startSchedules() {
  const every = (name, minutes) => setInterval(() => run(name), Math.max(1, minutes) * 60_000);
  every('weather', cfg.weather.refreshMinutes);
  every('markets', cfg.markets.refreshMinutes);
  every('news', cfg.news.refreshMinutes);
  every('sky', cfg.sky.refreshMinutes);
  every('space', cfg.sky.spaceRefreshMinutes);
  every('wallpaper', cfg.wallpaper.checkMinutes); // cheap: only downloads when the date changes
  powerMonitor.on('resume', () => setTimeout(refreshAll, 5000));
}

function createWindow() {
  const offscreen = !!flag('offscreen'); // dev: render without showing a window (for screenshots)
  const windowed = !!flag('windowed') || offscreen;
  const [w, h] = (flagValue('size') || '1280x800').split('x').map(Number);
  const display = screen.getPrimaryDisplay();

  win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: windowed ? w : display.bounds.width,
    height: windowed ? h : display.bounds.height,
    fullscreen: !windowed,
    useContentSize: true,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: '#0b0f17',
    title: 'Dashboard',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      offscreen,
    },
  });

  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => !offscreen && win.show());

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      win.setFullScreen(false);
      event.preventDefault();
    } else if (ctrl && input.key.toLowerCase() === 'q') {
      app.quit();
    } else if (ctrl && input.shift && input.key.toLowerCase() === 'i') {
      win.webContents.toggleDevTools();
    }
  });

  // Never navigate the dashboard itself; open links in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  // Dev aid: `--screenshot=/path/out.png` captures the rendered dashboard and exits.
  const shot = flagValue('screenshot');
  if (shot) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(shot, img.toPNG());
        console.log('[screenshot] saved', shot, img.getSize());
        app.quit();
      }, Number(flagValue('shot-delay') || 9000));
    });
  }
}

ipcMain.handle('get-all', () => ({ store, status, config: publicConfig() }));
ipcMain.handle('refresh', () => refreshAll());
ipcMain.handle('next-wallpaper', () => run('wallpaper', async () => wallpaperPayload(await wallpapers.next())));
ipcMain.handle('open-external', (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) shell.openExternal(url);
});
ipcMain.handle('toggle-fullscreen', () => win && win.setFullScreen(!win.isFullScreen()));
ipcMain.handle('quit', () => app.quit());

function publicConfig() {
  return {
    timezone: cfg.timezone,
    upColor: cfg.markets.upColor,
    display: { ...cfg.display, eventsRotateSeconds: cfg.sky.eventsRotateSeconds },
    sky: { alertMinutes: cfg.sky.alertMinutes },
    previewAlert: flagValue('preview-alert') || null, // dev: `--preview-alert=iss|aurora` shows the banner now
    configFile: cfg._file,
  };
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  const userDir = app.getPath('userData');
  const { config, file } = loadConfig(userDir);
  cfg = { ...config, _file: file };
  wallpapers = new WallpaperManager(userDir, cfg);
  loadCache();
  if (store.wallpaper?.file && !fs.existsSync(store.wallpaper.file)) store.wallpaper = null;
  else if (store.wallpaper) store.wallpaper = wallpaperPayload(store.wallpaper);

  if (cfg.display.keepScreenOn) powerSaveBlocker.start('prevent-display-sleep');

  createWindow();
  refreshAll();
  startSchedules();
});

app.on('window-all-closed', () => app.quit());
