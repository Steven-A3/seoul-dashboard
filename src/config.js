'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Default settings. Override any of them in ~/.config/seoul-dashboard/config.json
 * (created on first run). Objects are merged; arrays are replaced.
 */
const DEFAULTS = {
  timezone: 'Asia/Seoul',

  weather: {
    // Naver weather region code. 09140104 = 서울 중구 을지로1가.
    // Find yours: open https://weather.naver.com, pick your 동, copy the number from the URL.
    regionCode: '09140104',
    refreshMinutes: 10,
  },

  markets: {
    refreshMinutes: 2,
    // Korean convention: rising = red, falling = blue. Set to "green" for the US convention.
    upColor: 'red',
    indices: [
      { name: 'S&P 500', code: '.INX', type: 'foreign', place: 'New York' },
      { name: 'NASDAQ', code: '.IXIC', type: 'foreign', place: 'New York' },
      { name: 'Dow Jones', code: '.DJI', type: 'foreign', place: 'New York' },
      { name: 'KOSPI', code: 'KOSPI', type: 'domestic', place: 'Seoul' },
      { name: 'KOSDAQ', code: 'KOSDAQ', type: 'domestic', place: 'Seoul' },
    ],
    fx: [
      { name: 'USD/KRW', code: 'FX_USDKRW', unit: '1 USD' },
      { name: 'JPY/KRW', code: 'FX_JPYKRW', unit: '100엔' },
      { name: 'EUR/KRW', code: 'FX_EURKRW', unit: '1 EUR' },
      { name: 'CNY/KRW', code: 'FX_CNYKRW', unit: '1 CNY' },
    ],
  },

  news: {
    refreshMinutes: 10,
    maxItems: 36,
    feeds: [
      { name: 'BBC', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
      { name: 'NYT', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
      { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
      { name: 'NPR', url: 'https://feeds.npr.org/1004/rss.xml' },
    ],
  },

  sky: {
    // Sun/moon/planet calculations use the weather location's coordinates.
    // Set lat/lon here to override (e.g. a darker observing site).
    lat: null,
    lon: null,
    refreshMinutes: 10,
    eventsRotateSeconds: 20,
    // ISS passes (CelesTrak orbit) and aurora outlook (NOAA Kp): live data, refreshed this often.
    spaceRefreshMinutes: 15,
    issMinAltitude: 25, // ignore ISS passes that stay lower than this (°) — low ones hide behind buildings and haze
    alertMinutes: 15, // banner on the dashboard (and a desktop notification) this long before an ISS pass
    notify: true, // desktop notifications for ISS passes and aurora alerts
    skipCloudy: true, // no ISS notification when 기상청 forecasts 흐림 or rain/snow for the pass (the banner still shows, dimmed)
  },

  wallpaper: {
    // "spotlight" (Windows Spotlight 4K landscapes) or "bing" (Bing image of the day)
    source: 'spotlight',
    natureOnly: true, // skip cities, temples, bridges and other landmarks
    locale: 'ko-KR',
    country: 'KR',
    checkMinutes: 10,
  },

  display: {
    worldClocks: [
      { label: 'New York', tz: 'America/New_York' },
      { label: 'London', tz: 'Europe/London' },
    ],
    kenBurns: true, // slow zoom on the background photo
    newsRotateSeconds: 25,
    keepScreenOn: false, // block screen blanking while the dashboard is open
  },
};

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

function loadConfig(userDir) {
  const file = path.join(userDir, 'config.json');
  let user = {};
  try {
    if (fs.existsSync(file)) {
      user = JSON.parse(fs.readFileSync(file, 'utf8'));
    } else {
      fs.mkdirSync(userDir, { recursive: true });
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            _help: 'Override any default here. See README.md for all options.',
            weather: { regionCode: DEFAULTS.weather.regionCode },
            markets: { upColor: DEFAULTS.markets.upColor },
            display: { keepScreenOn: DEFAULTS.display.keepScreenOn },
          },
          null,
          2,
        ),
      );
    }
  } catch (e) {
    console.error('[config] could not read', file, e.message);
  }
  return { config: merge(DEFAULTS, user), file };
}

module.exports = { loadConfig, DEFAULTS };
