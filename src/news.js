'use strict';

/** World headlines merged from several RSS feeds, newest first. */

const { XMLParser } = require('fast-xml-parser');
const { getText } = require('./http');

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  processEntities: true,
  htmlEntities: true,
});

const text = (v) => {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return text(v[0]);
  return text(v['#text']);
};

const stripHtml = (s) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function imageOf(item) {
  const cands = [item['media:thumbnail'], item['media:content'], item.enclosure].flat().filter(Boolean);
  let best = null;
  let bestW = -1;
  for (const c of cands) {
    const url = c['@_url'];
    if (!url) continue;
    const type = c['@_type'] || '';
    if (type && !type.startsWith('image')) continue;
    const w = parseInt(c['@_width'] || '0', 10);
    if (w > bestW) {
      best = url;
      bestW = w;
    }
  }
  // BBC serves tiny 240px thumbs; ask for a larger rendition.
  if (best) best = best.replace(/\/ace\/standard\/\d+\//, '/ace/standard/800/');
  return best;
}

async function fetchFeed(feed) {
  const xml = await getText(feed.url);
  const doc = parser.parse(xml);
  const items = [doc?.rss?.channel?.item || doc?.feed?.entry || []].flat();
  return items.map((it) => {
    const title = stripHtml(text(it.title));
    const link = typeof it.link === 'object' ? it.link?.['@_href'] || text(it.link) : text(it.link);
    const date = new Date(text(it.pubDate) || text(it.updated) || text(it['dc:date']) || Date.now());
    return {
      source: feed.name,
      title,
      summary: stripHtml(text(it.description) || text(it.summary)).slice(0, 280),
      link,
      image: imageOf(it),
      published: isNaN(date) ? null : date.toISOString(),
    };
  });
}

const words = (t) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3),
  );

function similar(a, b) {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / Math.max(1, Math.min(a.size, b.size)) >= 0.6;
}

async function fetchNews(cfg) {
  const results = await Promise.allSettled(cfg.news.feeds.map(fetchFeed));
  const all = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!all.length) throw new Error('No news feeds reachable');

  all.sort((a, b) => (b.published || '').localeCompare(a.published || ''));

  const kept = [];
  const seen = [];
  for (const it of all) {
    if (!it.title || !it.link || it.title.length < 25) continue;
    if (/^here[’']s (the latest|what)/i.test(it.title)) continue;
    if (/^(watch|listen|video|in pictures|quiz)\b[:\s]/i.test(it.title)) continue;
    const w = words(it.title);
    if (seen.some((s) => similar(w, s))) continue;
    seen.push(w);
    kept.push(it);
    if (kept.length >= cfg.news.maxItems) break;
  }

  const failed = results
    .map((r, i) => (r.status === 'rejected' ? cfg.news.feeds[i].name : null))
    .filter(Boolean);
  return { items: kept, failed, fetchedAt: new Date().toISOString() };
}

module.exports = { fetchNews };
