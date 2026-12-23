'use strict';
// Rozpoznawanie twarzy na tym komputerze: wykrycie (SCRFD), wyrównanie, odcisk (ArcFace), grupowanie w osoby.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const sharp = require('sharp');
const ort = require('onnxruntime-node');
const { facePath } = require('./faces-path');

const REC = 112, DIM = 512;
const JOIN = 0.42;       // podobieństwo do osoby, od którego twarz do niej trafia
const JOIN_WEAK = 0.5;   // ostrożniej dla małych, rozmytych i odwróconych twarzy
const MERGE = 0.5;       // łączenie dwóch grup w jedną osobę
const SUGGEST = 0.3;     // „czy to ta sama osoba?”
const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

class Engine {
  static async load(dir, threads) {
    const o = { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all', logSeverityLevel: 3 };
    const e = new Engine();
    e.det = await ort.InferenceSession.create(path.join(dir, 'det_10g.onnx'), o);
    e.rec = await ort.InferenceSession.create(path.join(dir, 'w600k_r50.onnx'), o);
    return e;
  }

  async decode(buf) {
    const { data, info } = await sharp(buf, { failOn: 'none' }).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  }

  // Najpierw całe zdjęcie w 640 px; gdy nic nie ma, jeszcze raz pomniejszone, bo twarz na cały kadr umyka detektorowi.
  async detect(img) {
    const f = await this.detectAt(img, 640, 640);
    return f.length ? f : this.detectAt(img, 320, 190);
  }
  async detectAt(img, DET, fit, minScore = 0.6) {
    const k = Math.min(fit / img.w, fit / img.h), w = Math.max(1, Math.round(img.w * k)), h = Math.max(1, Math.round(img.h * k));
    const small = await sharp(img.data, { raw: { width: img.w, height: img.h, channels: 3 } }).resize(w, h, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
    const x = new Float32Array(3 * DET * DET).fill(-127.5 / 128), P = DET * DET;
    for (let r = 0, i = 0; r < h; r++) for (let c = 0, j = r * DET; c < w; c++, j++, i += 3) {
      x[j] = (small[i] - 127.5) / 128; x[j + P] = (small[i + 1] - 127.5) / 128; x[j + 2 * P] = (small[i + 2] - 127.5) / 128;
    }
    const out = await this.det.run({ [this.det.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, DET, DET]) });
    const o = this.det.outputNames.map((n) => out[n].data), found = [];
    [8, 16, 32].forEach((s, l) => {
      const [sc, bb, kp] = [o[l], o[l + 3], o[l + 6]], n = DET / s;
      for (let i = 0; i < sc.length; i++) {
        if (sc[i] < minScore) continue;
        const cell = i >> 1, cx = (cell % n) * s, cy = Math.floor(cell / n) * s;
        found.push({ score: sc[i], x1: (cx - bb[i * 4] * s) / k, y1: (cy - bb[i * 4 + 1] * s) / k, x2: (cx + bb[i * 4 + 2] * s) / k, y2: (cy + bb[i * 4 + 3] * s) / k,
          kps: [0, 1, 2, 3, 4].map((p) => [(cx + kp[i * 10 + p * 2] * s) / k, (cy + kp[i * 10 + p * 2 + 1] * s) / k]) });
      }
    });
    found.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const f of found) if (!keep.some((g) => iou(f, g) > 0.4)) keep.push(f);
    return keep;
  }

  async embed(img, face) {
    // Podobieństwo 2D (obrót + skala + przesunięcie) z wzorca na zdjęcie, metodą najmniejszych kwadratów.
    const m = (l, i) => l.reduce((s, p) => s + p[i], 0) / 5;
    const ux = m(TEMPLATE, 0), uy = m(TEMPLATE, 1), vx = m(face.kps, 0), vy = m(face.kps, 1);
    let a = 0, b = 0, d = 0;
    for (let i = 0; i < 5; i++) { const x = TEMPLATE[i][0] - ux, y = TEMPLATE[i][1] - uy, X = face.kps[i][0] - vx, Y = face.kps[i][1] - vy; a += x * X + y * Y; b += x * Y - y * X; d += x * x + y * y; }
    a /= d; b /= d;
    const t = new Float32Array(3 * REC * REC), P = REC * REC, { data, w, h } = img;
    for (let r = 0; r < REC; r++) for (let c = 0; c < REC; c++) {
      const sx = a * (c - ux) - b * (r - uy) + vx, sy = b * (c - ux) + a * (r - uy) + vy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy), j = r * REC + c;
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { t[j] = t[j + P] = t[j + 2 * P] = -1; continue; }
      const fx = sx - x0, fy = sy - y0, i = (y0 * w + x0) * 3, dn = w * 3;
      for (let q = 0; q < 3; q++) t[j + q * P] = ((data[i + q] * (1 - fx) + data[i + 3 + q] * fx) * (1 - fy) + (data[i + dn + q] * (1 - fx) + data[i + dn + 3 + q] * fx) * fy - 127.5) / 127.5;
    }
    const out = await this.rec.run({ [this.rec.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, REC, REC]) });
    return norm(Float32Array.from(out[this.rec.outputNames[0]].data));
  }

  async analyse(buf) {
    const img = await this.decode(buf), faces = [];
    for (const f of (await this.detect(img)).slice(0, 40)) {
      const size = Math.min(f.x2 - f.x1, f.y2 - f.y1);
      if (size < 22) continue;
      const [le, re, nose] = f.kps, eye = Math.hypot(re[0] - le[0], re[1] - le[1]);
      const turn = Math.min(1, Math.abs(Math.hypot(nose[0] - le[0], nose[1] - le[1]) - Math.hypot(nose[0] - re[0], nose[1] - re[1])) / Math.max(eye, 1));
      const good = f.score > 0.7 && size >= 44 && turn < 0.75;
      faces.push({ ...f, size, good, q: f.score * Math.min(size, 260) * (1 - turn * 0.6), emb: await this.embed(img, f) });
    }
    return { img, faces };
  }

  crop(img, f) {
    const s = Math.round(Math.min(Math.max(f.x2 - f.x1, f.y2 - f.y1) * 1.7, img.w, img.h));
    const left = Math.round(Math.max(0, Math.min(img.w - s, (f.x1 + f.x2) / 2 - s / 2))), top = Math.round(Math.max(0, Math.min(img.h - s, (f.y1 + f.y2) / 2 - s * 0.52)));
    return sharp(img.data, { raw: { width: img.w, height: img.h, channels: 3 } }).extract({ left, top, width: s, height: s }).resize(240, 240).jpeg({ quality: 82 }).toBuffer();
  }
}
function iou(a, b) {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1), h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - w * h);
}
function norm(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; for (let i = 0; i < v.length; i++) v[i] /= s; return v; }
function dot(a, b) { let s = 0; for (let i = 0; i < DIM; i++) s += a[i] * b[i]; return s; }

class FaceDb {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS scanned(asset TEXT PRIMARY KEY, t INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS persons(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '', grp TEXT NOT NULL DEFAULT '', show TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS faces(id INTEGER PRIMARY KEY AUTOINCREMENT, asset TEXT NOT NULL, x REAL, y REAL, w REAL, h REAL, good INTEGER, q REAL, emb BLOB NOT NULL, person INTEGER);
      CREATE INDEX IF NOT EXISTS f_asset ON faces(asset); CREATE INDEX IF NOT EXISTS f_person ON faces(person);
      CREATE TABLE IF NOT EXISTS rejected(face INTEGER, person INTEGER, PRIMARY KEY(face, person));
      CREATE TABLE IF NOT EXISTS different(a INTEGER, b INTEGER, PRIMARY KEY(a, b));`);
    this.sql = new Map();
    this.loadCentroids();
  }
  q(s) { let p = this.sql.get(s); if (!p) this.sql.set(s, p = this.db.prepare(s)); return p; }
  tx(fn) { this.db.exec('BEGIN'); try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); this.loadCentroids(); throw e; } }

  // Środek osoby liczą tylko dobre ujęcia; `c` to znormalizowana suma.
  loadCentroids() {
    this.cent = new Map();
    for (const { person, emb, good } of this.q('SELECT person, emb, good FROM faces WHERE person IS NOT NULL').iterate()) this.addTo(person, vec(emb), good);
  }
  addTo(id, v, good) {
    let p = this.cent.get(id);
    if (!p) this.cent.set(id, p = { sum: new Float32Array(DIM), n: 0 });
    if (good || !p.n) for (let i = 0; i < DIM; i++) p.sum[i] += v[i];
    p.n++; p.c = null;
  }
  center(p) { return (p.c ??= norm(Float32Array.from(p.sum))); }

  match(v, good, taken, faceId) {
    let bestId = null, bestSim = good ? JOIN : JOIN_WEAK;
    for (const [id, p] of this.cent) {
      if (taken.has(id)) continue;
      const s = dot(v, this.center(p));
      if (s > bestSim && !(faceId && this.q('SELECT 1 FROM rejected WHERE face=? AND person=?').get(faceId, id))) { bestSim = s; bestId = id; }
    }
    return bestId && { id: bestId, sim: bestSim };
  }

  add(asset, t, faces, size) {
    return this.tx(() => {
      this.q('INSERT OR REPLACE INTO scanned VALUES(?,?)').run(asset, t);
      this.q('DELETE FROM faces WHERE asset=?').run(asset);
      // Jedna osoba może być na zdjęciu tylko raz: najpewniejsze dopasowania mają pierwszeństwo.
      const taken = new Set(), left = faces.map((f, i) => ({ f, i, m: this.match(f.emb, f.good, taken) })).sort((a, b) => (b.m?.sim || 0) - (a.m?.sim || 0));
      const ids = [];
      for (const { f, i, m } of left) {
        let person = (m && !taken.has(m.id) ? m : this.match(f.emb, f.good, taken))?.id ?? null;
        if (person == null && f.good) person = Number(this.q('INSERT INTO persons DEFAULT VALUES').run().lastInsertRowid);
        if (person != null) { taken.add(person); this.addTo(person, f.emb, f.good); }
        ids[i] = Number(this.q('INSERT INTO faces(asset,x,y,w,h,good,q,emb,person) VALUES(?,?,?,?,?,?,?,?,?)').run(asset, f.x1 / size.w, f.y1 / size.h,
          (f.x2 - f.x1) / size.w, (f.y2 - f.y1) / size.h, f.good ? 1 : 0, f.q, Buffer.from(f.emb.buffer), person).lastInsertRowid);
      }
      return ids;
    });
  }

  together(a, b) { return this.q('SELECT COUNT(DISTINCT x.asset) n FROM faces x JOIN faces y ON x.asset=y.asset WHERE x.person=? AND y.person=?').get(a, b).n; }
  areDifferent(a, b) { return !!this.q('SELECT 1 FROM different WHERE a=? AND b=?').get(Math.min(a, b), Math.max(a, b)); }

  // Porządki: łączy rozbite grupy i przygarnia pojedyncze twarze.
  regroup() {
    return this.tx(() => {
      const named = new Set(this.q("SELECT id FROM persons WHERE name<>'' OR grp<>'' OR show='gone'").all().map((r) => r.id));
      let list = [...this.cent].sort((a, b) => b[1].n - a[1].n).map(([id]) => id);
      for (let i = 0; i < list.length; i++) {
        const a = list[i], pa = this.cent.get(a);
        if (!pa || pa.n < 2) continue;
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j], pb = this.cent.get(b);
          if (!pb || !this.cent.has(a) || (named.has(a) && named.has(b))) continue;
          if (dot(this.center(pa), this.center(pb)) < (pb.n === 1 ? JOIN : MERGE)) continue;
          if (this.areDifferent(a, b) || this.together(a, b) > Math.floor(pb.n * 0.05)) continue;
          if (named.has(b)) { this.join(b, a); break; }
          this.join(a, b);
        }
      }
      for (const f of this.q('SELECT id, asset, emb FROM faces WHERE person IS NULL').all()) {
        const taken = new Set(this.q('SELECT person FROM faces WHERE asset=? AND person IS NOT NULL').all(f.asset).map((r) => r.person));
        const v = vec(f.emb), m = this.match(v, false, taken, f.id);
        if (m) { this.q('UPDATE faces SET person=? WHERE id=?').run(m.id, f.id); this.addTo(m.id, v, 0); }
      }
    });
  }
  join(a, b) { // b wchodzi do a
    this.q('UPDATE faces SET person=? WHERE person=?').run(a, b);
    const B = this.q('SELECT * FROM persons WHERE id=?').get(b);
    if (B) this.q("UPDATE persons SET name=CASE name WHEN '' THEN ? ELSE name END, grp=CASE grp WHEN '' THEN ? ELSE grp END, show=CASE show WHEN '' THEN ? ELSE show END WHERE id=?").run(B.name, B.grp, B.show, a);
    this.q('DELETE FROM persons WHERE id=?').run(b);
    this.q('DELETE FROM different WHERE a=? OR b=?').run(b, b);
    const pa = this.cent.get(a), pb = this.cent.get(b);
    if (pa && pb) { for (let i = 0; i < DIM; i++) pa.sum[i] += pb.sum[i]; pa.n += pb.n; pa.c = null; } else if (pb) this.cent.set(a, pb);
    this.cent.delete(b);
  }
  merge(a, b) { if (a !== b) this.tx(() => this.join(a, b)); }
  notSame(a, b) { this.q('INSERT OR IGNORE INTO different VALUES(?,?)').run(Math.min(a, b), Math.max(a, b)); }
  detach(person, assets) {
    this.tx(() => { for (const a of assets) for (const f of this.q('SELECT id FROM faces WHERE asset=? AND person=?').all(a, person)) {
      this.q('INSERT OR IGNORE INTO rejected VALUES(?,?)').run(f.id, person); this.q('UPDATE faces SET person=NULL WHERE id=?').run(f.id);
    } });
    this.loadCentroids();
  }
  set(id, patch) {
    for (const [k, col] of [['name', 'name'], ['group', 'grp'], ['show', 'show']]) if (k in patch) this.db.prepare(`UPDATE persons SET ${col}=? WHERE id=?`).run(String(patch[k] || '').trim().slice(0, 80), id);
  }
  people() {
    const faces = this.q(`SELECT id, person, MAX(q) FROM faces WHERE person IS NOT NULL GROUP BY person`).all();
    const cover = new Map(faces.map((f) => [f.person, f.id]));
    return this.q(`SELECT p.id, p.name, p.grp, p.show, COUNT(DISTINCT f.asset) count, COUNT(DISTINCT strftime('%Y-%m', s.t/1000, 'unixepoch')) months
      FROM persons p JOIN faces f ON f.person=p.id JOIN scanned s ON s.asset=f.asset GROUP BY p.id HAVING count > 1 OR p.name<>'' ORDER BY count DESC`).all()
      .map((p) => ({ id: p.id, name: p.name, group: p.grp, show: p.show, count: p.count, months: p.months, face: cover.get(p.id) }));
  }
  assets(id) { return this.q('SELECT DISTINCT asset FROM faces WHERE person=?').all(id).map((r) => r.asset); }
  inAsset(asset) { return this.q('SELECT person, id face, x, y, w, h FROM faces WHERE asset=? AND person IS NOT NULL').all(asset).map((r) => ({ ...r })); }
  similar(id) {
    const me = this.cent.get(id);
    if (!me) return [];
    const gone = new Set(this.q("SELECT id FROM persons WHERE show='gone'").all().map((r) => r.id)); // usunięci z Osób
    return [...this.cent].filter(([o, p]) => o !== id && !gone.has(o) && p.n >= 3 && !this.areDifferent(id, o))
      .map(([o, p]) => ({ id: o, sim: dot(this.center(me), this.center(p)) })).filter((x) => x.sim >= SUGGEST && this.together(id, x.id) < 3)
      .sort((a, b) => b.sim - a.sim).slice(0, 3);
  }
  pairs(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = this.q('SELECT DISTINCT x.asset FROM faces x JOIN faces y ON x.asset=y.asset WHERE x.person=? AND y.person=?').all(ids[i], ids[j]);
      if (a.length >= 12) out.push({ a: ids[i], b: ids[j], assets: a.map((r) => r.asset) });
    }
    return out.sort((x, y) => y.assets.length - x.assets.length).slice(0, 6);
  }
  // Usuwa dane po zdjęciach, których nie ma już w bibliotece. Zwraca twarze do skasowania z dysku.
  prune(keep) {
    const gone = this.q('SELECT asset FROM scanned').all().map((r) => r.asset).filter((a) => !keep.has(a));
    if (!gone.length) return [];
    const faces = [];
    this.tx(() => { for (const a of gone) { faces.push(...this.q('SELECT id FROM faces WHERE asset=?').all(a).map((r) => r.id)); this.q('DELETE FROM faces WHERE asset=?').run(a); this.q('DELETE FROM scanned WHERE asset=?').run(a); } });
    this.loadCentroids();
    return faces;
  }
  todo(list) { const done = new Set(this.q('SELECT asset FROM scanned').all().map((r) => r.asset)); return list.filter((a) => !done.has(a[0])); }
  close() { this.db.close(); }
}
const vec = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

module.exports = { Engine, FaceDb, facePath, dot, DIM };
