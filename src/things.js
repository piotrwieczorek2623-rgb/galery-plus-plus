'use strict';
// Szukanie po tym, co widać: gotowe kierunki w przestrzeni CLIP i progi dla ok. 480 haseł (kot, samochód, plaża…).
const fs = require('fs');
const path = require('path');

class Things {
  constructor(dir) {
    Object.assign(this, JSON.parse(fs.readFileSync(path.join(dir, 'things.json'), 'utf8')));
    const b = fs.readFileSync(path.join(dir, 'things.bin'));
    this.dirs = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    this.cache = new Map();
  }
  // rows: [{asset, v}]; `stamp` zmienia się, gdy przybywa przejrzanych zdjęć.
  // sure: około 8 na 10 trafień dobrych, maybe: około połowy.
  seen(list, rows, stamp) {
    if (this.stamp !== stamp) { this.cache.clear(); this.stamp = stamp; }
    const need = list.filter((k) => this.things[k] && !this.cache.has(k)), n = this.dim;
    if (need.length) {
      const out = need.map(() => ({ sure: [], maybe: [] }));
      for (const { asset, v } of rows()) need.forEach((k, j) => {
        const { i, t } = this.things[k];
        let level = 0;
        for (let q = 0; q < t.length && level < 2; q++) {
          let s = 0;
          for (let d = 0, o = (i + q) * n; d < n; d++) s += v[d] * this.dirs[o + d];
          level = Math.max(level, s >= t[q][0] ? 2 : s >= t[q][1] ? 1 : 0);
        }
        if (level) out[j][level === 2 ? 'sure' : 'maybe'].push(asset);
      });
      need.forEach((k, j) => this.cache.set(k, out[j]));
    }
    return list.map((k) => this.cache.get(k) || { sure: [], maybe: [] });
  }
}
module.exports = { Things };
