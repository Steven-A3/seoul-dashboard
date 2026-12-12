# Seoul Dashboard

A fullscreen Linux desktop dashboard (Electron) that shows, on top of a daily 4K nature photo:

- **Clock**: Seoul time, the date in English and Korean, plus New York and London.
- **Weather (기상청 KMA via Naver)** for your 동: current temperature and conditions, feels-like, change vs. yesterday, humidity, wind, 미세먼지/초미세먼지, UV, a 24-hour forecast, a 7-day forecast and 기상특보 warnings.
- **Sky (천문)**, calculated for the location's exact coordinates with [astronomy-engine](https://github.com/cosinekitty/astronomy) (offline, KASI-style rise/set):
  - **Moon**: the current phase drawn to scale, illumination, 월령, 월출/월몰, and the next 보름 and 삭.
  - **Sun**: 일출/일몰, day length, and the fully dark stargazing window (astronomical twilight).
  - **Tonight's planets**: when each is visible (저녁/밤새/새벽), which direction, and how bright.
  - **Upcoming events**: 유성우 극대 (with a moonlight rating for the peak night), 월식/일식 visible from Korea, 슈퍼문, 행성 충, 수성/금성 최대이각, 달–행성 and 행성–행성 근접, 춘분/하지/추분/동지. The list rotates every 20 s; the next big event gets a highlighted D-day badge.
  - **ISS passes**: every visible pass of the International Space Station over the next 5 days (≥25° high, in sunlight, dark sky), with direction, peak height and brightness. Orbits come from [CelesTrak](https://celestrak.org) and are propagated locally (SGP4); times match Heavens-Above within seconds.
  - **Aurora**: NOAA SWPC's Kp index (live chip in the events header) and 3-day forecast. Nights with a geomagnetic storm (G1+) appear as events, rated for your geomagnetic latitude. From Seoul (~29°) only severe storms (upper G4/G5) give even a slim chance: faint red low in the north, usually only in long-exposure photos away from city lights.
  - **Alerts**: a banner appears on the dashboard 15 min before an ISS pass (and stays while it's overhead), and when an aurora-capable storm is forecast for tonight or under way after dark. The same alerts are sent as desktop notifications, so you see them in other apps too.
  - **Will it be clear?** ISS passes, meteor showers, eclipses, close approaches, supermoons and aurora nights get a sky rating from the 기상청 forecast (hourly for ~3 days, 오전/오후 up to 10 days): 맑음, 구름많음, 흐림 or 비·눈. Night events are rated over the dark hours, split into evening and pre-dawn (e.g. "흐림→구름많음"). A clouded-out event loses its highlight, its banner dims, and no ISS notification is sent.
- **Markets (Naver Finance)**: S&P 500, NASDAQ, Dow Jones, KOSPI, KOSDAQ, each with a 3-month sparkline.
- **Exchange rates (하나은행 rates via Naver)**: USD/KRW, JPY/KRW (per 100엔), EUR/KRW, CNY/KRW.
- **World news**: BBC World, NYT World, Al Jazeera and NPR World, merged and de-duplicated, newest first. Pages rotate every 25 s.
- **Background**: Windows Spotlight images (the same source Windows uses), with Bing's image of the day as a fallback. You get a new photo each day, landmarks and cities are skipped, and the overlay darkens automatically on bright photos.


![Seoul Dashboard: clock, 기상청 weather, sky panel with moon, planets and ISS passes, markets and world news over a Windows Spotlight photo](assets/screenshot.jpg)

## Run

```bash
npm install          # first time only
npm start            # fullscreen on the primary display
```

Or launch **Dashboard** from the app menu after running `scripts/install-desktop.sh`.

| Key | Action |
| --- | --- |
| `N` | Switch to a new photo now |
| `R` | Refresh all data |
| `F` / `F11` | Toggle fullscreen (`Esc` leaves fullscreen) |
| `←` `→` | Previous / next news page |
| `Ctrl+Q` | Quit |

Click a headline to open it in your browser. The mouse cursor hides after 3 s of no movement.

## Ubuntu 23.10+ (incl. 24.04): one-time setup

Ubuntu blocks the user namespaces that Electron's security sandbox needs unless the app has an
AppArmor profile, so launching from the app menu or at login aborts with a `chrome-sandbox` error.
Run once (asks for your password):

```bash
scripts/enable-sandbox.sh
```

It installs `/etc/apparmor.d/seoul-dashboard`, the same kind of profile Ubuntu ships for Chrome,
VS Code and Slack: it doesn't restrict the app, it only allows the sandbox to work.
Undo: `sudo rm /etc/apparmor.d/seoul-dashboard && sudo systemctl reload apparmor`.

## Start at login

```bash
scripts/install-desktop.sh --autostart
```

To undo, delete `~/.config/autostart/seoul-dashboard.desktop`.

## Settings

On first run the app creates `~/.config/seoul-dashboard/config.json`. Any option in
[`src/config.js`](src/config.js) can be overridden there. Restart the app after editing.

```json
{
  "weather": { "regionCode": "09140104" },
  "markets": {
    "upColor": "red",
    "indices": [
      { "name": "S&P 500", "code": ".INX", "type": "foreign" },
      { "name": "Nikkei 225", "code": ".N225", "type": "foreign" },
      { "name": "KOSPI", "code": "KOSPI", "type": "domestic" }
    ]
  },
  "wallpaper": { "source": "spotlight", "natureOnly": true },
  "display": { "kenBurns": true, "keepScreenOn": true }
}
```

- **Your neighbourhood**: open <https://weather.naver.com>, pick your 동, and copy the number in the URL (`/today/09140104`) into `regionCode`. The default is 중구 을지로1가. The sky panel follows the same location; to calculate it for another spot (e.g. a dark-sky site), set `"sky": { "lat": 37.5665, "lon": 126.978 }`.
- **Sky alerts**: `"sky": { "issMinAltitude": 25, "alertMinutes": 15, "notify": true, "skipCloudy": true }`. Lower `issMinAltitude` to include low passes, set `notify` to `false` to keep alerts on the dashboard only, or `skipCloudy` to `false` to be notified even when the forecast is overcast. Preview the banner with `npm run dev -- --preview-alert=iss` (or `=aurora`).
- **Up/down colours**: `"red"` follows the Korean convention (up is red, down is blue). `"green"` follows the US convention.
- **Indices**: Naver codes such as `.INX`, `.IXIC`, `.DJI`, `.N225`, `.HSI` (`foreign`), or `KOSPI` and `KOSDAQ` (`domestic`).
- **Exchange rates**: Naver codes such as `FX_USDKRW` or `FX_GBPKRW`.
- **keepScreenOn**: stops the screen from blanking while the dashboard is open.

## How it works

```
main.js            Electron main process: fullscreen window, refresh schedule, cache
preload.js         Safe bridge between main and the page
src/weather.js     Reads the JSON that weather.naver.com embeds in its page
src/markets.js     Naver Finance APIs (index/FX quotes plus daily history)
src/news.js        RSS → merged, de-duplicated headline list
src/wallpaper.js   Windows Spotlight / Bing daily photo, cached in ~/.config/seoul-dashboard/wallpapers
src/sky.js         Sun, moon, planets and astronomical events (astronomy-engine)
src/space.js       ISS passes (CelesTrak + satellite.js) and aurora outlook (NOAA SWPC Kp)
renderer/skywx.js  Sky-clarity rating from the 기상청 forecast (shared by the page and notifications)
renderer/          The dashboard page (HTML/CSS/JS)
```

Refresh intervals: weather every 10 min, markets every 2 min, news every 10 min, ISS and Kp every 15 min (the ISS orbit itself is downloaded at most every 8 h). The photo is checked every 10 min and only changes when the date changes. The last good data is cached, so the dashboard still shows something offline. A failing source shows "Offline · retrying" in its card.

Run `npm run probe` to test every data source from the terminal without opening the window.

Naver doesn't offer an official public API for this data. If Naver changes its pages, `npm run probe` will show which source broke.

## Credits

Weather icons are [Meteocons](https://github.com/basmilius/weather-icons) by Bas Milius (MIT). The font is [Pretendard](https://github.com/orioncactus/pretendard) (OFL). Photos belong to their credited photographers, via Microsoft Windows Spotlight and Bing.
