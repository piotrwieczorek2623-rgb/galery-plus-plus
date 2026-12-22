'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

class Store {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); this.queue = Promise.resolve(); }
  read(name, fallback) {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, name + '.json'), 'utf8')); } catch { return fallback; }
  }
  write(name, data) { // zapis atomowy, po kolei
    const file = path.join(this.dir, name + '.json');
    const text = JSON.stringify(data);
    this.queue = this.queue.catch(() => {}).then(async () => {
      await fsp.writeFile(file + '.tmp', text, { mode: 0o600 });
      await fsp.rename(file + '.tmp', file);
    });
    return this.queue;
  }
  remove(name) {
    this.queue = this.queue.catch(() => {}).then(() => fsp.rm(path.join(this.dir, name + '.json'), { force: true }));
    return this.queue;
  }
}
module.exports = { Store };
