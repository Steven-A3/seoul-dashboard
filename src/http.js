'use strict';

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function request(url, { timeout = 20000, headers = {} } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8', ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

async function getText(url, opts) {
  return (await request(url, opts)).text();
}

async function getJSON(url, opts) {
  return (await request(url, opts)).json();
}

async function getBuffer(url, opts) {
  return Buffer.from(await (await request(url, { timeout: 60000, ...opts })).arrayBuffer());
}

/** Parse a number from strings like "7,066.17" or "-286.77". */
function num(v) {
  if (typeof v === 'number') return v;
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

module.exports = { getText, getJSON, getBuffer, num, UA };
