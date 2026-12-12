'use strict';

/**
 * Daily background photo, like Windows: Windows Spotlight (4K landscapes) with
 * Bing "image of the day" as fallback. One new photo per calendar day, cached on disk.
 */

const fs = require('fs');
const path = require('path');
const { getJSON, getBuffer } = require('./http');

const KEEP_FILES = 14;

// "Nature only": skip photos whose caption names a man-made landmark.
const URBAN =
  /\b(fort|castle|palace|temple|church|cathedral|mosque|abbey|monastery|chapel|shrine|pagoda|museum|city|town|village|street|market|bridge|tower|skyline|downtown|building|station|stadium|square|plaza|harbou?r|port|ruins?|statue|monument|library|opera|gate|hotel|mansion|castello|château|chateau|basilica|cityscape|tomb|mausoleum|fortress|citadel|minaret|pyramids?|cemetery|necropolis|colosseum|amphitheat(?:er|re)|aqueduct|cathedrale?|mosque|synagogue|skyscrapers?|pier|marina|dock)\b/i;
const decode = (s = '') =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(apos|quot|lt|gt|amp);/g, (_, e) => ({ apos: "'", quot: '"', lt: '<', gt: '>', amp: '&' })[e]);

const isNature = (c) => !URBAN.test(`${c.title} ${c.subtitle || ''}`.replace(/[가-힣]+/g, ''));

async function spotlightBatch(cfg) {
  const { locale, country } = cfg.wallpaper;
  const url =
    'https://fd.api.iris.microsoft.com/v4/api/selection?placement=88000820&bcnt=4' +
    `&country=${encodeURIComponent(country)}&locale=${encodeURIComponent(locale)}&fmt=json`;
  const d = await getJSON(url);
  return (d?.batchrsp?.items || [])
    .map((it) => {
      try {
        return JSON.parse(it.item).ad;
      } catch {
        return null;
      }
    })
    .filter((ad) => ad?.landscapeImage?.asset)
    .map((ad) => {
      const hover = decode(ad.iconHoverText || '').split(/\r?\n/);
      let local = null;
      try {
        local = new URL(String(ad.ctaUri || '').replace(/^microsoft-edge:/, '')).searchParams.get('q');
      } catch {
        /* no localized name */
      }
      return {
        id: `spot-${ad.entityId || path.basename(ad.landscapeImage.asset)}`,
        url: ad.landscapeImage.asset,
        title: hover[0] || 'Windows Spotlight',
        subtitle: local && local !== hover[0] ? local : null,
        copyright: decode(ad.copyright) || hover[1] || '',
        source: 'Windows Spotlight',
      };
    });
}

async function bingBatch(cfg) {
  const d = await getJSON(
    `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=${encodeURIComponent(cfg.wallpaper.locale)}`,
  );
  return (d?.images || []).map((img) => {
    const m = /^(.*?)\s*\((©[^)]*)\)\s*$/.exec(img.copyright || '');
    return {
      id: `bing-${img.hsh || img.startdate}`,
      url: `https://www.bing.com${img.urlbase}_UHD.jpg`,
      title: decode(m ? m[1] : img.copyright || 'Bing'),
      subtitle: img.title && img.title !== 'Info' ? img.title : null,
      copyright: m ? m[2] : '',
      source: 'Bing',
    };
  });
}

class WallpaperManager {
  constructor(userDir, cfg) {
    this.cfg = cfg;
    this.dir = path.join(userDir, 'wallpapers');
    this.stateFile = path.join(userDir, 'wallpaper.json');
    fs.mkdirSync(this.dir, { recursive: true });
    this.state = { day: null, current: null, history: [], queue: [] };
    try {
      this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) };
    } catch {
      /* first run */
    }
    this.busy = null;
  }

  today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: this.cfg.timezone }).format(new Date());
  }

  save() {
    fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
  }

  /** Current photo for today; fetches a new one when the day has changed. */
  async ensureToday() {
    const { day, current } = this.state;
    if (day === this.today() && current?.file && fs.existsSync(current.file)) return current;
    return this.next();
  }

  /** Switch to a new photo now (also used by the "N" key). */
  next() {
    if (!this.busy) this.busy = this._next().finally(() => (this.busy = null));
    return this.busy;
  }

  async _batch() {
    const primary = this.cfg.wallpaper.source === 'bing' ? bingBatch : spotlightBatch;
    const fallback = primary === bingBatch ? spotlightBatch : bingBatch;
    try {
      const b = await primary(this.cfg);
      if (b.length) return b;
    } catch (e) {
      console.warn('[wallpaper] primary source failed:', e.message);
    }
    return fallback(this.cfg);
  }

  async _next() {
    const seen = new Set(this.state.history);
    const natureOnly = this.cfg.wallpaper.natureOnly !== false;
    let pick = null;
    while (this.state.queue.length && !pick) {
      const c = this.state.queue.shift();
      if (!seen.has(c.id) && (!natureOnly || isNature(c))) pick = c;
    }
    let leftovers = [];
    for (let attempt = 0; attempt < 6 && !pick; attempt++) {
      const batch = await this._batch();
      const fresh = batch.filter((c) => !seen.has(c.id));
      const good = natureOnly ? fresh.filter(isNature) : fresh;
      leftovers.push(...fresh);
      if (good.length) {
        pick = good[0];
        this.state.queue = good.slice(1);
      }
    }
    // Nothing matched the filter: take any unseen photo rather than none.
    if (!pick && leftovers.length) pick = leftovers[0];
    if (!pick) throw new Error('No wallpaper available');

    const ext = /\.png($|\?)/i.test(pick.url) ? '.png' : '.jpg';
    const file = path.join(this.dir, pick.id.replace(/[^\w.-]/g, '_') + ext);
    if (!fs.existsSync(file)) {
      const buf = await getBuffer(pick.url);
      if (buf.length < 50_000) throw new Error('Wallpaper download too small');
      fs.writeFileSync(file + '.part', buf);
      fs.renameSync(file + '.part', file);
    }

    this.state.current = { ...pick, file, shownOn: this.today() };
    this.state.day = this.today();
    this.state.history = [pick.id, ...this.state.history.filter((h) => h !== pick.id)].slice(0, 300);
    this.save();
    this.prune(file);
    return this.state.current;
  }

  prune(keep) {
    try {
      const files = fs
        .readdirSync(this.dir)
        .map((f) => path.join(this.dir, f))
        .map((f) => ({ f, t: fs.statSync(f).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const { f } of files.slice(KEEP_FILES)) if (f !== keep) fs.unlinkSync(f);
    } catch (e) {
      console.warn('[wallpaper] prune failed:', e.message);
    }
  }
}

module.exports = { WallpaperManager };
