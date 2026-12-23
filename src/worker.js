'use strict';
// Osobny proces: rozpoznawanie twarzy nie blokuje okna i działa z niskim priorytetem.
const os = require('os');
const fsp = require('fs/promises');
const path = require('path');
const { Engine, FaceDb, facePath } = require('./faces');
const { Immich, pool } = require('./immich');
const { PlaceModel, PlaceDb, suggest } = require('./places');
const { Things } = require('./things');
const fallback = require('./fallback');

let dir, models, ffmpeg, db, engine, client, list = [], paused = false, running = null, again = false;
let placeDb, placeModel, things, stamp = 0, scan = null;
const port = process.parentPort;
const send = (m) => port.postMessage(m);
try { os.setPriority(10); } catch { /* bez znaczenia */ }

let last = 0;
function progress(state, done, total, force) {
  if (!force && Date.now() - last < 400) return;
  last = Date.now(); send({ event: 'progress', data: { state, done, total } });
}

// Miniatura z dysku albo z serwera -> wektor CLIP. Służy i do szukania, i do „Skanuj miejsca”.
const model = () => (placeModel ??= PlaceModel.load(models, threads()).catch((e) => { placeModel = null; throw e; }));
async function embed(c, id) {
  const net = await model();
  let buf = await fsp.readFile(path.join(dir, 'miniatury', 'thumb', id.slice(0, 2), id)).catch(() => null);
  try { buf ??= await fallback.get(c, ffmpeg, id, 'thumbnail'); }
  catch (e) { if (e.code !== 'server') throw e; }
  if (!buf) return;
  try { const v = await net.embed(buf); if (c === client) { placeDb.put(id, v); stamp++; } } catch (e) { console.error('Obraz: pominięto', id, e.message); }
}

// Co jest na zdjęciach: przegląda bibliotekę raz, od najnowszych. Zwraca false, gdy trzeba było przerwać.
async function look() {
  const have = placeDb.ids(), todo = list.filter((a) => !have.has(a[0])), total = list.length, c = client;
  let done = total - todo.length, last = 0;
  const tell = (state, force) => { if (!force && Date.now() - last < 400) return; last = Date.now(); send({ event: 'things', data: { state, done, total } }); };
  if (!todo.length) { tell('done', true); return true; }
  if (paused) { tell('paused', true); return true; }
  tell('working', true);
  const STOP = Symbol('stop');
  try {
    await pool(todo, 3, async ([id]) => {
      if (paused || c !== client) throw STOP;
      await embed(c, id);
      done++; tell('working');
    });
    tell('done', true);
    return true;
  } catch (e) {
    if (e !== STOP) console.error('Obraz:', e.message);
    tell(e === STOP ? 'paused' : e.code === 'offline' ? 'offline' : 'error', true);
    return e === STOP || (e.code !== 'offline' && e.code !== 'auth'); // twarze mogą liczyć się dalej
  }
}

async function work() {
  const todo = db.todo(list), total = list.length;
  let done = total - todo.length, since = 0;
  if (!todo.length) { progress('done', total, total, true); return; }
  if (paused) { progress('paused', done, total, true); return; }
  progress('working', done, total, true);
  engine ??= await Engine.load(models, threads());
  let gpu = Promise.resolve(); // sieć równolegle, obliczenia po kolei
  const STOP = Symbol('stop'), c = client;
  try {
    await pool(todo, 3, async ([asset, t]) => {
      if (paused || c !== client) throw STOP;
      let buf = null;
      try { buf = await fallback.get(c, ffmpeg, asset, 'preview'); }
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
  running = look().then((ok) => (ok ? work() : progress('offline', list.length - db.todo(list).length, list.length, true))).catch((e) => { console.error(e); progress('error', 0, list.length, true); }).finally(() => { running = null; if (again) { again = false; kick(); } });
}

const threads = () => Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

// items: wszystkie zdjęcia [{id, t, c?, k?}]; `c` ma to, czego miejsce już znamy.
async function scanPlaces(items, hints = []) {
  if (!client) throw Object.assign(new Error('Najpierw połącz się z Immichem.'), { code: 'auth' });
  if (scan) throw new Error('Skanowanie już trwa.');
  const me = scan = { stop: false }, c = client;
  const tell = (stage, done, total) => send({ event: 'places', data: { stage, done, total } });
  const check = () => { if (me.stop || c !== client) throw Object.assign(new Error('Przerwano.'), { code: 'cancelled' }); };
  try {
    tell('paths', 0, items.length);
    let paths = new Map();
    try { paths = await c.paths((n) => { tell('paths', n, items.length); return !me.stop; }); }
    catch (e) { if (e.code === 'offline' || e.code === 'auth') throw e; console.error('Miejsca: bez nazw folderów,', e.message); }
    check();
    const todo = items.filter((a) => !a.c), known = new Map();
    for (const a of items) if (a.c) { if (!known.has(a.c)) known.set(a.c, []); known.get(a.c).push(a); }
    const sample = [...known.values()].flatMap((l) => l.filter((_, i) => i % Math.ceil(l.length / 30) === 0)).slice(0, 900);
    const need = [...todo, ...sample].filter((a) => !placeDb.get(a.id)), total = need.length;
    let done = 0, last = 0;
    tell('images', 0, total);
    await pool(need, 3, async ({ id }) => {
      check();
      if (!placeDb.get(id)) await embed(c, id); // mogło je w międzyczasie policzyć przeglądanie w tle
      done++;
      if (Date.now() - last > 300) { last = Date.now(); tell('images', done, total); }
    });
    check();
    tell('match', total, total);
    const net = await model(), memo = new Map(), hinted = new Set(net.cities.flatMap(([n, , cc], i) => (hints.includes(n + '|' + cc) ? [i] : [])));
    const guess = (id) => { if (!memo.has(id)) { const v = placeDb.get(id); memo.set(id, v ? net.guess(v, hinted) : null); } return memo.get(id); };
    const groups = suggest({ items, paths, cities: net.cities, guess, emb: (id) => placeDb.get(id), rejected: placeDb.rejected(), twins: sample.map((a) => [a, placeDb.get(a.id)]).filter((x) => x[1]) });
    return { groups, todo: todo.length };
  } finally { scan = null; }
}

const commands = {
  init(o) { dir = o.dir; models = o.models; ffmpeg = o.ffmpeg; db = new FaceDb(path.join(dir, 'twarze.db')); placeDb = new PlaceDb(path.join(dir, 'miejsca.db')); things = new Things(models); },
  client(o) { client = o ? new Immich(o.base, o.key) : null; },
  async library(items) { // [id, czas], od najnowszych
    list = items;
    if (items.length) for (const f of db.prune(new Set(items.map((a) => a[0])))) await fsp.rm(facePath(dir, f), { force: true });
    if (items.length && !scan) { placeDb.prune(new Set(items.map((a) => a[0]))); stamp++; }
    if (client) kick();
  },
  pause(v) { paused = !!v; if (!paused && client) kick(); else if (!running) { const have = placeDb.ids(); send({ event: 'things', data: { state: 'paused', done: list.filter((a) => have.has(a[0])).length, total: list.length } }); progress('paused', list.length - db.todo(list).length, list.length, true); } },
  async reset() {
    client = null; list = [];
    if (scan) scan.stop = true;
    await running;
    while (scan) await new Promise((r) => setTimeout(r, 50));
    db.close(); placeDb.close();
    for (const f of ['twarze.db', 'twarze.db-wal', 'twarze.db-shm', 'twarze', 'miejsca.db', 'miejsca.db-wal', 'miejsca.db-shm']) await fsp.rm(path.join(dir, f), { recursive: true, force: true });
    db = new FaceDb(path.join(dir, 'twarze.db'));
    placeDb = new PlaceDb(path.join(dir, 'miejsca.db')); stamp++;
  },
  // Podgląd z oryginału dla okna, gdy Immich go nie ma.
  // Animowany WebP jako GIF, bo ffmpeg takich nie czyta.
  toGif: async (buf) => new Uint8Array(await require('sharp')(Buffer.from(buf), { animated: true, limitInputPixels: 1e9 }).resize({ width: 960, withoutEnlargement: true }).gif({ effort: 1 }).toBuffer()),
  rescue: (id, size) => fallback.rescue(client, ffmpeg, id, size),
  scanPlaces,
  words: () => ({ things: things.things.map(({ n, a }) => ({ n, a })), forms: things.forms }),
  seen: (ks) => things.seen(ks, () => placeDb.rows(), stamp),
  placeCities: () => PlaceModel.cities(models),
  stopScan() { if (scan) scan.stop = true; },
  rejectPlace: (ids, city) => placeDb.reject(ids, city),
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
  try { send({ id, result: await commands[cmd](...args) }); } catch (e) { if (!e.code) console.error(cmd, e); send({ id, error: e.message, code: e.code }); }
});
