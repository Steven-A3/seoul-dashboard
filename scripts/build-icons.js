'use strict';

// Copies the Meteocons weather icons (MIT, Bas Milius) into renderer/icons:
//   anim/   animated originals (used for the big "now" icon)
//   static/ same icons with SMIL animation removed (used for the many small icons, saves CPU)
// Runs automatically after `npm install`.

const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'node_modules', '@bybas', 'weather-icons', 'production', 'fill', 'all');
const out = path.join(__dirname, '..', 'renderer', 'icons');

for (const d of ['anim', 'static']) fs.mkdirSync(path.join(out, d), { recursive: true });

let n = 0;
for (const f of fs.readdirSync(src)) {
  if (!f.endsWith('.svg')) continue;
  const svg = fs.readFileSync(path.join(src, f), 'utf8');
  fs.writeFileSync(path.join(out, 'anim', f), svg);
  fs.writeFileSync(path.join(out, 'static', f), svg.replace(/<(animate|animateTransform|animateMotion|set)\b[^>]*\/>/g, ''));
  n++;
}
fs.copyFileSync(path.join(src, '..', '..', '..', 'LICENSE'), path.join(out, 'LICENSE-meteocons.txt'));
console.log(`[icons] ${n} icons -> renderer/icons/{anim,static}`);
