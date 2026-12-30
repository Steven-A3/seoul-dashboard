'use strict';
module.exports = {
  join: (...p) => p.filter(Boolean).join('/').replace(/\/+/g, '/'),
  basename: (p) => String(p).split('/').pop(),
};
