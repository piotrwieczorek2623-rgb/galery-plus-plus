'use strict';
// „Skanuj miejsca”: łączy GPS zdjęć z tych samych dni, nazwy folderów i obraz (CLIP) w propozycje miejsc.
// Niczego nie zapisuje samo: wynik to lista do zatwierdzenia.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const SEEN = 0.35;      // od takiej pewności pojedyncze zdjęcie liczy się jako ślad miasta
const EVIDENCE = 0.8;   // suma śladów z co najmniej dwóch zdjęć: „prawdopodobne”
const SINGLE = 0.6;     // jedno mocne zdjęcie: „zgaduję”
const TWIN = 0.9;       // tak podobne kadry pochodzą z tego samego miejsca
const HINT = 2.5;        // premia dla miast podanych przez użytkownika (w logitach)
const HOUR = 36e5, DAY = 864e5;

const plain = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const vec = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

class PlaceModel {
  static async load(dir, threads) {
    const ort = require('onnxruntime-node');
    const m = new PlaceModel(dir);
    m.ort = ort;
    m.net = await ort.InferenceSession.create(path.join(dir, 'clip-vit-b16-int8.onnx'), { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all', logSeverityLevel: 3 });
    return m;
  }
  constructor(dir) {
    Object.assign(this, JSON.parse(fs.readFileSync(path.join(dir, 'places.json'), 'utf8')));
    const raw = fs.readFileSync(path.join(dir, 'places.bin'));
    const all = vec(raw), n = all.length / this.dim;
    this.text = Array.from({ length: n }, (_, i) => all.subarray(i * this.dim, (i + 1) * this.dim));
  }
  static cities(dir) { return JSON.parse(fs.readFileSync(path.join(dir, 'places.json'), 'utf8')).cities; }
  async embed(buf) {
    const sharp = require('sharp'), N = 224, P = N * N;
    const px = await sharp(buf, { failOn: 'none' }).flatten({ background: '#fff' }).toColourspace('srgb').resize(N, N, { fit: 'cover', kernel: 'cubic' }).raw().toBuffer();
    const x = new Float32Array(3 * P), mean = [0.48145466, 0.4578275, 0.40821073], std = [0.26862954, 0.26130258, 0.27577711];
    for (let i = 0; i < P; i++) for (let c = 0; c < 3; c++) x[i + c * P] = (px[i * 3 + c] / 255 - mean[c]) / std[c];
    const out = await this.net.run({ [this.net.inputNames[0]]: new this.ort.Tensor('float32', x, [1, 3, N, N]) });
    const v = Float32Array.from(out[this.net.outputNames[0]].data), len = Math.sqrt(dot(v, v)) || 1;
    return v.map((y) => y / len);
  }
  // Prawdopodobieństwa miast; „inne” (jedzenie, selfie, las…) zabierają pewność zwykłym zdjęciom.
  guess(v, hints = new Set()) {
    const best = new Float32Array(this.cities.length).fill(-1), label = [];
    this.entries.forEach(([c, name], i) => { const s = dot(v, this.text[i]) + (hints.has(c) ? HINT / 100 : 0); if (s > best[c]) { best[c] = s; label[c] = name; } });
    let other = -1;
    for (let i = this.entries.length; i < this.text.length; i++) other = Math.max(other, dot(v, this.text[i]));
    const top = Math.max(other, ...best);
    let sum = Math.exp(100 * (other - top));
    const p = Array.from(best, (s) => { const e = Math.exp(100 * (s - top)); sum += e; return e; });
    return p.map((e, c) => ({ c, p: e / sum, label: label[c] })).filter((g) => g.p >= 0.1).sort((a, b) => b.p - a.p).slice(0, 5);
  }
}

class PlaceDb {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS clip(asset TEXT PRIMARY KEY, emb BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS no(asset TEXT, city TEXT, PRIMARY KEY(asset, city));`);
    this.getQ = this.db.prepare('SELECT emb FROM clip WHERE asset=?');
    this.putQ = this.db.prepare('INSERT OR REPLACE INTO clip VALUES(?,?)');
  }
  get(id) { const r = this.getQ.get(id); return r && vec(r.emb); }
  ids() { return new Set(this.db.prepare('SELECT asset FROM clip').all().map((r) => r.asset)); }
  *rows() { for (const r of this.db.prepare('SELECT asset, emb FROM clip').iterate()) yield { asset: r.asset, v: vec(r.emb) }; }
  put(id, v) { this.putQ.run(id, Buffer.from(v.buffer, v.byteOffset, v.byteLength)); }
  reject(ids, city) { const q = this.db.prepare('INSERT OR IGNORE INTO no VALUES(?,?)'); this.db.exec('BEGIN'); for (const i of ids) q.run(i, city); this.db.exec('COMMIT'); }
  rejected() { return new Set(this.db.prepare('SELECT asset, city FROM no').all().map((r) => r.asset + '|' + r.city)); }
  prune(keep) {
    const gone = this.db.prepare('SELECT asset FROM clip').all().filter((r) => !keep.has(r.asset));
    const q = this.db.prepare('DELETE FROM clip WHERE asset=?');
    this.db.exec('BEGIN'); for (const r of gone) q.run(r.asset); this.db.exec('COMMIT');
  }
  close() { this.db.close(); }
}

// Miasto z nazwy folderu lub pliku: „2024 Mediolan”, „wyjazd do Mediolanu”.
function folderMatcher(cities) {
  const names = [];
  for (const [n, pl, cc] of cities) for (const x of new Set([n, pl].filter(Boolean).map(plain))) if (x.length >= 4 && !['nice', 'como', 'bari', 'male', 'split'].includes(x)) names.push([x, { city: n, cc }]);
  names.sort((a, b) => b[0].length - a[0].length);
  const cache = new Map();
  return (file) => {
    const dir = String(file || '').split('/').slice(0, -1).join('/');
    if (cache.has(dir)) return cache.get(dir);
    let hit = null;
    for (const part of dir.split('/').reverse()) {
      const text = ' ' + plain(part).replace(/[^a-z0-9]+/g, ' ') + ' ';
      const f = names.find(([x]) => new RegExp(` ${x.replace(/[^a-z0-9]+/g, ' ')}([a-z]{1,2})? `).test(text));
      if (f) { hit = { ...f[1], folder: part }; break; }
    }
    cache.set(dir, hit);
    return hit;
  };
}

// items: [{id, t, c?, k?}] (c/k = znane miejsce). guess(id) i emb(id) mogą zwrócić null.
function suggest({ items, paths, cities, guess, emb, rejected, twins = [] }) {
  const folder = folderMatcher(cities), days = new Map(), votes = [];
  for (const a of [...items].sort((x, y) => x.t - y.t)) { const d = Math.floor(a.t / DAY); if (!days.has(d)) days.set(d, []); days.get(d).push(a); }
  const allowed = (a, city) => !rejected.has(a.id + '|' + city);
  const cast = (a, city, extra, level, why, on = true) => { if (allowed(a, city)) votes.push({ a, city, ...extra, level, why, on }); };

  for (const [, day] of days) {
    const known = day.filter((a) => a.c), todo = day.filter((a) => !a.c);
    if (!todo.length) continue;
    const perCity = new Map();
    for (const a of known) perCity.set(a.c, (perCity.get(a.c) || 0) + 1);
    const main = [...perCity].sort((x, y) => y[1] - x[1])[0];

    // Ślady z obrazu dla całego dnia
    const seen = new Map();
    for (const a of todo) {
      const g = guess(a.id)?.[0];
      if (!g || g.p < SEEN) continue;
      if (!seen.has(g.c)) seen.set(g.c, { p: 0, max: 0, ids: new Set(), labels: new Map() });
      const s = seen.get(g.c);
      s.p += g.p; s.max = Math.max(s.max, g.p); s.ids.add(a.id);
      if (g.label) s.labels.set(g.label, (s.labels.get(g.label) || 0) + 1);
    }
    const ranked = [...seen].sort((x, y) => y[1].p - x[1].p), [bc, bs] = ranked[0] || [];
    const clear = bs && (!ranked[1] || ranked[1][1].p < bs.p / 2);
    const strong = clear && bs.ids.size >= 2 && bs.p >= EVIDENCE, weak = clear && !strong && bs.max >= SINGLE;

    for (const a of todo) {
      const f = folder(paths.get(a.id));
      if (f) { cast(a, f.city, { cc: f.cc }, 'sure', { kind: 'folder', text: f.folder }); continue; }
      let near = null;
      for (const b of known) if (!near || Math.abs(b.t - a.t) < Math.abs(near.t - a.t)) near = b;
      if (near && Math.abs(near.t - a.t) <= 3 * HOUR) { cast(a, near.c, { k: near.k }, 'sure', { kind: 'near' }); continue; }
      if (main && main[1] >= known.length * 0.7) { cast(a, main[0], { k: known.find((b) => b.c === main[0]).k }, 'likely', { kind: 'day' }); continue; }
      const v = emb(a.id);
      let twin = null;
      if (v) for (const [b, w] of twins) { const s = dot(v, w); if (s >= TWIN && (!twin || s > twin.s)) twin = { b, s }; }
      if (twin) { cast(a, twin.b.c, { k: twin.b.k }, 'likely', { kind: 'twin' }); continue; }
      if (strong || weak) {
        const [city, , cc] = cities[bc], own = bs.ids.has(a.id);
        // Dzień z setkami zdjęć to raczej dzień importu niż wyjazdu, więc zaznaczamy tylko zdjęcia z własnym śladem.
        cast(a, city, { cc }, strong ? 'likely' : 'guess', { kind: 'image', labels: [...bs.labels.keys()], own }, own || (strong && todo.length <= 200));
      } else {
        const g = guess(a.id)?.[0];
        if (g && g.p >= SINGLE) { const [city, , cc] = cities[g.c]; cast(a, city, { cc }, 'guess', { kind: 'image', labels: g.label ? [g.label] : [], own: true }); }
      }
    }
  }

  // Jeden wyjazd = jedna propozycja: to samo miasto, ta sama pewność, przerwy do trzech dni.
  const groups = [];
  const rank = { sure: 0, likely: 1, guess: 2 };
  for (const v of votes) {
    const place = v.city + '|' + (v.cc || v.k || '');
    let g = groups.findLast((x) => x.place === place && x.level === v.level && (v.level === 'sure' || v.a.t - x.last <= 3 * DAY));
    if (!g) groups.push(g = { place, city: v.city, cc: v.cc, k: v.k, level: v.level, ids: [], off: [], why: {}, labels: new Set(), folders: new Set(), first: v.a.t });
    g.last = v.a.t; g.ids.push(v.a.id); if (!v.on) g.off.push(v.a.id);
    if (v.why.kind !== 'image' || v.why.own) g.why[v.why.kind] = (g.why[v.why.kind] || 0) + 1;
    v.why.labels?.forEach((l) => g.labels.add(l)); if (v.why.text) g.folders.add(v.why.text);
  }
  return groups.sort((a, b) => rank[a.level] - rank[b.level] || b.ids.length - a.ids.length)
    .map(({ labels, folders, place, ...g }, i) => ({ ...g, key: i, labels: [...labels].slice(0, 4), folders: [...folders].slice(0, 3) }));
}

module.exports = { PlaceModel, PlaceDb, suggest, folderMatcher };
