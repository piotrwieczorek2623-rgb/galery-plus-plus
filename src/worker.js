'use strict';
// Osobny proces: rozpoznawanie twarzy nie blokuje okna i działa z niskim priorytetem.
const os = require('os');
const fsp = require('fs/promises');
const path = require('path');
const { Engine, FaceDb, facePath } = require('./faces');
const { Immich, pool } = require('./immich');

let dir, models, db, engine, client, list = [], paused = false, running = null, again = false;
const port = process.parentPort;
const send = (m) => port.postMessage(m);
try { os.setPriority(10); } catch { /* bez znaczenia */ }

let last = 0;
function progress(state, done, total, force) {
  if (!force && Date.now() - last < 400) return;
  last = Date.now(); send({ event: 'progress', data: { state, done, total } });
}

async function work() {
  const todo = db.todo(list), total = list.length;
  let done = total - todo.length, since = 0;
  if (!todo.length) { progress('done', total, total, true); return; }
  if (paused) { progress('paused', done, total, true); return; }
  progress('working', done, total, true);
  engine ??= await Engine.load(models, Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))));
  let gpu = Promise.resolve(); // sieć równolegle, obliczenia po kolei
  const STOP = Symbol('stop'), c = client;
  try {
    await pool(todo, 3, async ([asset, t]) => {
      if (paused || c !== client) throw STOP;
      let buf = null;
      try { buf = Buffer.from(await (await c.request(`/assets/${asset}/thumbnail?size=preview`)).arrayBuffer()); }
      catch (e) { if (e.code !== 'server') throw e; } // brak podglądu jednego pliku: pomiń do następnego uruchomienia
      const step = gpu.catch(() => {}).then(async () => {
        if (c !== client) throw STOP;
        if (buf) {
          let r = null;
          try { r = await engine.analyse(buf); } catch (e) { console.error('Twarze: pominięto', asset, e.message); }
          if (c !== client) throw STOP;
          const ids = db.add(asset, t, r ? r.faces : [], r ? r.img : { w: 1, h: 1 });
          for (let i = 0; i < ids.length; i++) {
            const file = facePath(dir, ids[i]);
            await fsp.mkdir(path.dirname(file), { recursive: true });
            await fsp.writeFile(file, await engine.crop(r.img, r.faces[i]));
          }
        }
        progress('working', ++done, total);
        if (++since >= 400) { since = 0; db.regroup(); send({ event: 'people' }); }
      });
      gpu = step;
      await step;
    });
    db.regroup();
    progress('done', total, total, true);
  } catch (e) {
    if (e !== STOP) { console.error('Twarze:', e.message); progress(e.code === 'offline' ? 'offline' : 'error', done, total, true); }
    else { await gpu.catch(() => {}); progress('paused', done, total, true); }
  }
  send({ event: 'people' });
}
function kick() {
  if (running) { again = true; return; }
  running = work().catch((e) => { console.error(e); progress('error', 0, list.length, true); }).finally(() => { running = null; if (again) { again = false; kick(); } });
}

const commands = {
  init(o) { dir = o.dir; models = o.models; db = new FaceDb(path.join(dir, 'twarze.db')); },
  client(o) { client = o ? new Immich(o.base, o.key) : null; },
  async library(items) { // [id, czas], od najnowszych
    list = items;
    if (items.length) for (const f of db.prune(new Set(items.map((a) => a[0])))) await fsp.rm(facePath(dir, f), { force: true });
    if (client) kick();
  },
  pause(v) { paused = !!v; if (!paused && client) kick(); else if (!running) progress('paused', list.length - db.todo(list).length, list.length, true); },
  async reset() {
    client = null; list = [];
    await running;
    db.close();
    for (const f of ['twarze.db', 'twarze.db-wal', 'twarze.db-shm', 'twarze']) await fsp.rm(path.join(dir, f), { recursive: true, force: true });
    db = new FaceDb(path.join(dir, 'twarze.db'));
  },
  people: () => db.people(),
  assets: (id) => db.assets(id),
  inAsset: (a) => db.inAsset(a),
  similar: (id) => db.similar(id),
  pairs: (ids) => db.pairs(ids),
  set: (id, patch) => db.set(id, patch),
  merge: (a, b) => db.merge(a, b),
  notSame: (a, b) => db.notSame(a, b),
  detach: (id, assets) => db.detach(id, assets),
};
port.on('message', async ({ data: { id, cmd, args } }) => {
  try { send({ id, result: await commands[cmd](...args) }); } catch (e) { console.error(cmd, e); send({ id, error: e.message }); }
});
