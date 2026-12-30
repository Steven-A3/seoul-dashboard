'use strict';
// The few `fs` calls src/ makes, on top of the native bridge. Paths are relative to the app's data folder.
/* global Native */

const fail = (op, p) => {
  throw new Error(`${op} failed: ${p}`);
};

module.exports = {
  existsSync: (p) => Native.exists(p),
  readFileSync: (p) => Native.read(p) ?? fail('read', p),
  writeFileSync(p, data) {
    // Downloads (see http.js getBuffer) are already on disk: move them into place.
    const ok = data && data.savedAs ? Native.rename(data.savedAs, p) : Native.write(p, String(data));
    if (!ok) fail('write', p);
  },
  mkdirSync: (p) => Native.mkdirs(p) || fail('mkdir', p),
  renameSync: (a, b) => Native.rename(a, b) || fail('rename', a),
  unlinkSync: (p) => Native.remove(p) || fail('unlink', p),
  readdirSync: (p) => JSON.parse(Native.list(p)),
  statSync: (p) => ({ mtimeMs: Native.mtime(p) }),
};
