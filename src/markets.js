'use strict';

/** Stock indices and exchange rates from Naver Finance (same data as m.stock.naver.com). */

const { getJSON, num } = require('./http');

const HISTORY_POINTS = 66; // ~3 months of trading days for the sparkline
const HISTORY_TTL = 60 * 60_000; // daily closes barely change: refetch hourly, not every refresh

const historyCache = new Map();
async function cachedHistory(key, load) {
  const hit = historyCache.get(key);
  if (hit && Date.now() - hit.at < HISTORY_TTL) return hit.data;
  try {
    const data = await load();
    if (data.length) historyCache.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return hit ? hit.data : [];
  }
}

// Naver direction codes: 1 upper-limit, 2 rising, 3 flat, 4 lower-limit, 5 falling
function signOf(code) {
  if (code === '1' || code === '2') return 1;
  if (code === '4' || code === '5') return -1;
  return 0;
}

function signed(value, code) {
  const v = num(value);
  if (v == null) return null;
  const s = signOf(code);
  return s === 0 ? (code === '3' ? 0 : v) : s * Math.abs(v);
}

async function fetchIndex(item) {
  const foreign = item.type !== 'domestic';
  const code = encodeURIComponent(item.code);
  const basicUrl = foreign
    ? `https://api.stock.naver.com/index/${code}/basic`
    : `https://m.stock.naver.com/api/index/${code}/basic`;
  const chartUrl = `https://api.stock.naver.com/chart/${foreign ? 'foreign' : 'domestic'}/index/${code}?periodType=dayCandle`;

  const [basic, closes] = await Promise.all([
    getJSON(basicUrl),
    cachedHistory(chartUrl, async () =>
      ((await getJSON(chartUrl)).priceInfos || []).slice(-HISTORY_POINTS).map((p) => num(p.closePrice)),
    ),
  ]);
  const dir = basic.compareToPreviousPrice?.code;
  const price = num(basic.closePrice);
  const history = [...closes];
  if (history.length && price != null && history[history.length - 1] !== price) history.push(price);

  return {
    kind: 'index',
    name: item.name,
    place: item.place || basic.stockExchangeType?.nameEng || '',
    price,
    change: signed(basic.compareToPreviousClosePrice, dir),
    changePct: signed(basic.fluctuationsRatio, dir),
    status: basic.marketStatus || null, // OPEN / CLOSE / PREOPEN ...
    tradedAt: basic.localTradedAt || null,
    delayed: basic.delayTimeName || null,
    history,
  };
}

async function fetchFx(item) {
  const code = encodeURIComponent(item.code);
  const histUrl = `https://api.stock.naver.com/marketindex/exchange/${code}/prices?page=1&pageSize=60`; // API max is 60
  const [detail, closes] = await Promise.all([
    getJSON(`https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=${code}`),
    cachedHistory(histUrl, async () => {
      const hist = await getJSON(histUrl);
      return (Array.isArray(hist) ? hist : []).map((p) => num(p.closePrice)).reverse();
    }),
  ]);
  const r = detail.result || {};
  const dir = r.fluctuationsType?.code;
  const price = num(r.closePrice);
  const history = [...closes];
  if (history.length && price != null && history[history.length - 1] !== price) history.push(price);

  return {
    kind: 'fx',
    name: item.name,
    place: item.unit || '',
    price,
    change: signed(r.fluctuations, dir),
    changePct: signed(r.fluctuationsRatio, dir),
    status: r.marketStatus || null,
    tradedAt: r.localTradedAt || null,
    source: r.stockExchangeType?.nameEng || 'Hana Bank',
    history,
  };
}

async function settle(list, fn) {
  const results = await Promise.allSettled(list.map(fn));
  return results.map((r, i) =>
    r.status === 'fulfilled' ? r.value : { name: list[i].name, error: String(r.reason?.message || r.reason) },
  );
}

async function fetchMarkets(cfg) {
  const [indices, fx] = await Promise.all([
    settle(cfg.markets.indices, fetchIndex),
    settle(cfg.markets.fx, fetchFx),
  ]);
  if ([...indices, ...fx].every((x) => x.error)) throw new Error(indices[0]?.error || 'Markets unavailable');
  return { indices, fx, fetchedAt: new Date().toISOString() };
}

module.exports = { fetchMarkets };
