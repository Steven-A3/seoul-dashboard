'use strict';
// Same interface as src/http.js. Requests go through native code because a web page can't read
// Naver, RSS feeds etc. cross-origin.
/* global Native */

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const pending = new Map();
let seq = 0;

window.__http = (id, status, body, error) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (error) p.reject(new Error(error));
  else if (status < 200 || status >= 300) p.reject(new Error(`HTTP ${status} for ${p.url}`));
  else p.resolve(body);
};

function request(url, { timeout = 20000, headers = {} } = {}, saveTo = '') {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out: ${url}`));
    }, timeout + 5000);
    pending.set(id, { resolve, reject, url, timer });
    const h = { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8', ...headers };
    Native.http(id, url, JSON.stringify(h), timeout, saveTo);
  });
}

const getText = (url, opts) => request(url, opts);
const getJSON = async (url, opts) => JSON.parse(await request(url, opts));

/** Downloads straight to disk; fs.writeFileSync() (fs.js) then moves the file into place. */
async function getBuffer(url, opts) {
  const savedAs = 'download.tmp';
  const length = Number(await request(url, { timeout: 60000, ...opts }, savedAs));
  return { savedAs, length };
}

function num(v) {
  if (typeof v === 'number') return v;
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

module.exports = { getText, getJSON, getBuffer, num, UA };
