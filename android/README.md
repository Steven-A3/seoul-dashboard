# Seoul Dashboard for Android tablets

The same dashboard as the Linux app, packaged as an APK. Made for the Galaxy Tab S9 Ultra (landscape, 16:10);
runs on any tablet with Android 13 or later.

## Install

1. Copy `seoul-dashboard.apk` to the tablet and open it.
2. Allow installs from the app you opened it with (Samsung: turn off **Auto Blocker** first if it refuses).
3. Open **Seoul Dashboard**.

## Use

| Touch | Action |
| --- | --- |
| Tap an empty area | Toolbar: 새 사진 (new photo), 새로고침 (refresh), 설정 (settings) |
| Swipe on World News | Previous / next page |
| Tap a headline | Open it in the browser |
| Swipe in from the top or bottom edge | Show the Android bars |

**Settings**: neighbourhood (paste the address of your 동 from weather.naver.com), up/down colour, keep the screen
on (default: on), and ISS / aurora notifications.

## Differences from the desktop app

- ISS notifications use Android's alarm clock, so they arrive even when the dashboard is closed. They cover the
  5 days after the dashboard was last open, with the cloud forecast from that time. A reboot clears them until the
  dashboard is opened again.
- Refreshing stops while the dashboard isn't visible and catches up when it is shown again.
- The layout shifts by up to 3 px, one step a minute, to protect the OLED panel from burn-in.

## Build

```bash
sudo apt install aapt apksigner zipalign dalvik-exchange default-jdk-headless curl
npm install
android/build.sh        # -> android/build/seoul-dashboard.apk
```

The first build creates `release.jks`, the signing key. Keep it (it is git-ignored): Android only installs an update
over the existing app when it is signed with the same key. For an update, raise `VERSION_CODE`, e.g.
`VERSION_CODE=2 VERSION_NAME=1.0.1 android/build.sh`.

## How it works

`java/` is a fullscreen WebView plus a small bridge for what a page can't do: cross-origin downloads, files and alarms.
`web/backend.js` replaces Electron's `main.js` and `preload.js`; `src/` and `renderer/` are used unchanged.
