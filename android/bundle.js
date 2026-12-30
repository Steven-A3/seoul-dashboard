'use strict';
// Assembles the web part of the app: node android/bundle.js <out-dir>
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const web = path.join(__dirname, 'web');
const out = path.resolve(process.argv[2]);

const shims = {
  name: 'android-shims',
  setup(b) {
    b.onResolve({ filter: /^(fs|path)$/ }, (a) => ({ path: path.join(web, `${a.path}.js`) }));
    b.onResolve({ filter: /^\.\/http$/ }, () => ({ path: path.join(web, 'http.js') }));
    // satellite.js' optional WASM build pulls in Node modules and isn't used.
    b.onResolve({ filter: /wasm\/index\.js$/ }, () => ({ path: 'empty', namespace: 'empty' }));
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export {}' }));
  },
};

const copy = (rel, filter) => fs.cpSync(path.join(root, rel), path.join(out, rel), { recursive: true, filter });

fs.rmSync(out, { recursive: true, force: true });
copy('renderer');
copy('node_modules/pretendard/dist/web/variable/pretendardvariable.css');
copy('node_modules/pretendard/dist/web/variable/woff2');
copy('node_modules/pretendard/dist/LICENSE.txt');
fs.copyFileSync(path.join(web, 'touch.css'), path.join(out, 'renderer', 'touch.css'));

esbuild
  .build({
    entryPoints: [path.join(web, 'backend.js')],
    outfile: path.join(out, 'renderer', 'backend.js'),
    bundle: true,
    format: 'iife',
    conditions: ['module-sync'], // lets require() load satellite.js, an ES module, as Node 22 does
    target: 'chrome110',
    minifySyntax: true,
    plugins: [shims],
    logLevel: 'info',
  })
  .then(() => {
    const page = path.join(out, 'renderer', 'index.html');
    let html = fs.readFileSync(page, 'utf8');
    const put = (before, add) => {
      if (!html.includes(before)) throw new Error(`index.html changed: ${before} not found`);
      html = html.replace(before, add + before);
    };
    put('</head>', '<meta name="viewport" content="width=device-width, initial-scale=1" />\n<link rel="stylesheet" href="touch.css" />\n');
    put('<script src="app.js">', '<script src="backend.js"></script>\n');
    fs.writeFileSync(page, html);
  })
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
