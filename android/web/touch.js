'use strict';
// Touch replacements for the keyboard shortcuts and config.json: swipe the news, tap for a toolbar, settings sheet.
/* global Native */

const fs = require('fs');

const ICONS = {
  photo: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 11.5h14l-4.5-6-3.5 4.5-2.5-3z',
  refresh: 'M12 5V2L7.5 6.2 12 10.5V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z',
  settings:
    'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.2h-4l-.4 2.7a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.500 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1l.4 2.7h4l.4-2.7a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.200a3.2 3.2 0 1 1 0-6.4 3.2 3.2 0 0 1 0 6.4z',
};
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

module.exports = function touch({ cfg, configFile }) {
  const bar = document.createElement('div');
  bar.id = 'touchbar';
  bar.innerHTML =
    `<button data-a="photo">${icon(ICONS.photo)}새 사진</button>` +
    `<button data-a="refresh">${icon(ICONS.refresh)}새로고침</button>` +
    `<button data-a="settings">${icon(ICONS.settings)}설정</button>`;

  const sheet = document.createElement('div');
  sheet.id = 'settings';
  sheet.innerHTML = `
    <form>
      <h3>설정 <span>Settings</span></h3>
      <label class="col"><span>동네 (네이버 날씨 주소 또는 지역 코드)</span>
        <input name="region" autocomplete="off" autocapitalize="off" spellcheck="false">
        <small>weather.naver.com에서 동을 고른 뒤 주소를 복사해 붙여넣으세요. <a href="#">네이버 날씨 열기</a></small>
        <small class="err" hidden>주소에서 지역 코드(숫자 8~10자리)를 찾을 수 없어요.</small>
      </label>
      <label><span>상승 색상</span>
        <select name="up"><option value="red">빨강 (한국식)</option><option value="green">초록 (미국식)</option></select></label>
      <label><span>화면 계속 켜 두기</span><input type="checkbox" name="awake"></label>
      <label><span>ISS · 오로라 알림</span><input type="checkbox" name="notify"></label>
      <div class="btns"><button type="button" class="cancel">취소</button><button type="submit">저장</button></div>
    </form>`;
  document.body.append(bar, sheet);
  const form = sheet.querySelector('form');
  const err = sheet.querySelector('.err');

  /* toolbar */
  let timer = null;
  const showBar = () => {
    bar.classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => bar.classList.remove('show'), 5000);
  };
  bar.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    bar.classList.remove('show');
    if (a === 'photo') key('n');
    else if (a === 'refresh') key('r');
    else openSettings();
  });

  /* tap anywhere = toolbar, swipe on the news = change page */
  let start = null;
  let swiped = false;
  document.addEventListener('pointerdown', (e) => {
    start = { x: e.clientX, y: e.clientY, news: !!e.target.closest('#news') };
    swiped = false;
  });
  document.addEventListener('pointerup', (e) => {
    if (!start?.news) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 40 && Math.abs(dx) > 1.5 * Math.abs(e.clientY - start.y)) {
      swiped = true;
      key(dx < 0 ? 'ArrowRight' : 'ArrowLeft');
    }
  });
  document.addEventListener(
    'click',
    (e) => {
      if (swiped) {
        // A swipe that ends on a headline must not open it.
        swiped = false;
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (!e.target.closest('#touchbar, #settings, [data-link]')) {
        if (bar.classList.contains('show')) bar.classList.remove('show');
        else showBar();
      }
    },
    true,
  );
  document.addEventListener('contextmenu', (e) => e.target.tagName !== 'INPUT' && e.preventDefault());

  /* settings */
  function openSettings() {
    form.region.value = cfg.weather.regionCode;
    form.up.value = cfg.markets.upColor;
    form.awake.checked = !!cfg.display.keepScreenOn;
    form.notify.checked = !!cfg.sky.notify;
    err.hidden = true;
    sheet.classList.add('show');
  }
  const close = () => {
    document.activeElement?.blur();
    sheet.classList.remove('show');
  };
  sheet.addEventListener('click', (e) => e.target === sheet && close());
  sheet.querySelector('.cancel').addEventListener('click', close);
  sheet.querySelector('a').addEventListener('click', (e) => {
    e.preventDefault();
    Native.openUrl('https://weather.naver.com');
  });
  // Typing in the sheet must not trigger the page's N / R shortcuts.
  sheet.addEventListener('keydown', (e) => e.stopPropagation());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = /(?:^|\D)(\d{8,10})(?:\D|$)/.exec(form.region.value)?.[1];
    err.hidden = !!code;
    if (!code) return;
    let user = {};
    try {
      user = JSON.parse(fs.readFileSync(configFile));
    } catch {
      /* start over */
    }
    user.weather = { ...user.weather, regionCode: code };
    user.markets = { ...user.markets, upColor: form.up.value };
    user.display = { ...user.display, keepScreenOn: form.awake.checked };
    user.sky = { ...user.sky, notify: form.notify.checked };
    fs.writeFileSync(configFile, JSON.stringify(user, null, 2));
    location.reload();
  });

  /* OLED care: nudge the static layout by up to 3 px, one step a minute, so digits and card edges don't burn in */
  const app = document.getElementById('app');
  const path = [[0, 0], [1, 0], [2, 1], [3, 2], [2, 3], [1, 2], [0, 1], [-1, 0], [-2, -1], [-3, -2], [-2, -3], [-1, -2], [0, -1]];
  let step = 0;
  setInterval(() => {
    const [x, y] = path[++step % path.length];
    app.style.translate = `${x}px ${y}px`;
  }, 60_000);
};
