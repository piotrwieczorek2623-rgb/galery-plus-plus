'use strict';
const { app, BrowserWindow, protocol, ipcMain, dialog, safeStorage, shell, Menu, utilityProcess } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { Immich, ImmichError, findServer, loginForKey, pool } = require('./immich');
const { Store } = require('./store');
const { makeMovie, videoProxy } = require('./movie');
const { sniff, isAnimated, NATIVE } = require('./formats');
const { probe, stream } = require('./play');
const { copyOriginals, safeName, freePath } = require('./copy');
const { missing } = require('./fallback');
const { toPlayable } = require('./motion');
const { facePath } = require('./faces-path');

if (process.env.GALERIA_DATA) app.setPath('userData', process.env.GALERIA_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: 'galeria', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const UI = path.join(__dirname, '..', 'ui');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png' };
const ffmpegPath = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');

let win, store, config, client, thumbs, motions, anims, views, movieAbort;

/* ---------- ustawienia ---------- */
const saveConfig = () => store.write('config', config);
async function loadClient() {
  client = null;
  if (!config.url || !config.key) return;
  try {
    const raw = Buffer.from(config.key.data, 'base64');
    client = new Immich(config.url, config.key.enc ? (await safeStorage.decryptStringAsync(raw)).result : raw.toString('utf8'));
  } catch { /* zmieniony pęk kluczy: trzeba zalogować się ponownie */ }
}
async function packKey(key) {
  return await safeStorage.isAsyncEncryptionAvailable()
    ? { enc: true, data: (await safeStorage.encryptStringAsync(key)).toString('base64') }
    : { enc: false, data: Buffer.from(key).toString('base64') };
}
const publicState = () => ({
  connected: !!client, url: config.url || '', paused: !!config.paused, minPhotos: config.minPhotos ?? 20,
  size: config.size || 150, isFull: !!win?.isFullScreen(), music: config.music ? path.basename(config.music) : '',
});
const need = () => { if (!client) throw new ImmichError('auth', 'Najpierw połącz się z Immichem.'); return client; };
const checkId = (id) => { if (!UUID.test(id)) throw new Error('Niepoprawny identyfikator.'); return id; };

/* ---------- miniatury i ruch z Live Photos: pamięć podręczna na dysku, najnowsze żądania pierwsze ---------- */
class DiskCache {
  constructor(dir, limit, load) { this.dir = dir; this.limit = limit; this.load = load; this.active = 0; this.waiting = []; this.inflight = new Map(); }
  file(kind, id) { return path.join(this.dir, kind, id.slice(0, 2), id); }
  async get(kind, id) {
    const file = this.file(kind, id);
    const hit = await fsp.readFile(file).catch(() => null);
    if (hit) return hit;
    const k = kind + id;
    if (!this.inflight.has(k)) this.inflight.set(k, this.fetch(kind, id, file).finally(() => this.inflight.delete(k)));
    return this.inflight.get(k);
  }
  async fetch(kind, id, file) {
    if (this.active >= this.limit) await new Promise((r) => this.waiting.push(r)); else this.active++;
    try {
      const buf = await this.load(id);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, buf).then(() => fsp.rename(tmp, file)).catch(() => {}); // pełny dysk nie blokuje podglądu
      return buf;
    } finally { const next = this.waiting.pop(); if (next) next(); else this.active--; }
  }
}
const original = async (id) => Buffer.from(await (await need().request(`/assets/${id}/original`, { timeout: 180000 })).arrayBuffer());
const loadThumb = async (id) => {
  try { return Buffer.from(await (await need().request(`/assets/${id}/thumbnail?size=thumbnail`)).arrayBuffer()); }
  catch (e) { if (!missing(e)) throw e; return Buffer.from(await faces.call('rescue', id, 'thumbnail')); }
};
const loadAnim = async (id) => { const b = await original(id); if (!isAnimated(b, sniff(b))) throw new Error('To nie jest animacja.'); return b; };
const loadPhoto = async (id) => Buffer.from(await faces.call('rescue', id, 'view'));
// Podgląd dla kolaży i filmów: z Immicha, a gdy go nie ma, z oryginału.
async function still(id) {
  try { return Buffer.from(await (await need().request(`/assets/${id}/thumbnail?size=preview`)).arrayBuffer()); }
  catch (e) { if (!missing(e)) throw e; return Buffer.from(await faces.call('rescue', id, 'preview')); }
}
// Pośrednik, przez który ffmpeg czyta filmy bez klucza w liście procesów; żyje tak długo jak apka.
let proxy; const probes = new Map();
const source = async (id) => (await (proxy ??= videoProxy(need))).url(id);
async function probeOf(id) {
  if (!probes.has(id)) probes.set(id, source(id).then((u) => probe(ffmpegPath, u)).catch((e) => { probes.delete(id); throw e; }));
  return probes.get(id);
}
const loadMotion = async (id) => toPlayable(Buffer.from(await (await need().request(`/assets/${id}/video/playback`, { timeout: 60000 })).arrayBuffer()), ffmpegPath);
const typeOf = (b) => NATIVE[sniff(b)] || 'application/octet-stream';

async function serve(request) {
  const u = new URL(request.url);
  const [, root, kind, id] = u.pathname.split('/');
  try {
    if (root !== 'm') {
      const file = path.join(UI, path.normalize(decodeURIComponent(u.pathname)));
      if (!file.startsWith(UI + path.sep)) return new Response('', { status: 404 });
      return new Response(await fsp.readFile(file), { headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' } });
    }
    if (kind === 'music') return config.music ? new Response(await fsp.readFile(config.music)) : new Response('', { status: 404 });
    if (kind === 'face' && /^\d{1,12}$/.test(id)) return new Response(await fsp.readFile(facePath(app.getPath('userData'), Number(id))), { headers: { 'Content-Type': 'image/jpeg' } });
    checkId(id);
    if (kind === 'thumb') {
      const b = await thumbs.get(kind, id);
      return new Response(b, { headers: { 'Content-Type': typeOf(b), 'Cache-Control': 'max-age=86400' } });
    }
    if (kind === 'preview') {
      let r;
      try { r = await need().request(`/assets/${id}/thumbnail?size=preview`, { signal: request.signal }); }
      catch (e) { if (!missing(e)) throw e; const b = await views.get('photo', id); return new Response(b, { headers: { 'Content-Type': typeOf(b), 'Cache-Control': 'max-age=86400' } }); }
      return new Response(r.body, { headers: { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
    }
    if (kind === 'anim') {
      const b = await anims.get(kind, id);
      return new Response(b, { headers: { 'Content-Type': typeOf(b), 'Cache-Control': 'max-age=86400' } });
    }
    if (kind === 'play') { // film zamieniany w locie, od podanej sekundy
      const p = await probeOf(id), at = Math.max(0, Number(u.searchParams.get('t')) || 0);
      return new Response(stream(ffmpegPath, await source(id), p, at, request.signal), { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } });
    }
    if (kind === 'motion') {
      const b = await motions.get(kind, id), h = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
      const m = (request.headers.get('range') || '').match(/^bytes=(\d+)-(\d*)$/); // bez zakresów odtwarzacz nie umie przewijać
      if (!m) return new Response(b, { headers: { ...h, 'Content-Length': String(b.length) } });
      const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : Infinity, b.length - 1);
      if (from > to) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${b.length}` } });
      return new Response(b.subarray(from, to + 1), { status: 206, headers: { ...h, 'Content-Length': String(to - from + 1), 'Content-Range': `bytes ${from}-${to}/${b.length}` } });
    }
    if (kind === 'video') {
      const range = request.headers.get('range');
      const r = await need().request(`/assets/${id}/video/playback`, { headers: range ? { Range: range } : {}, timeout: 0, signal: request.signal });
      const h = {};
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (r.headers.get(k)) h[k] = r.headers.get(k);
      return new Response(r.body, { status: r.status, headers: h });
    }
  } catch (e) { return new Response('', { status: e.code === 'offline' ? 504 : 404 }); }
  return new Response('', { status: 404 });
}

/* ---------- biblioteka ---------- */
// Usunięte i przywrócone w galerii. Wczytywanie, które zaczęło się wcześniej, jeszcze o tym nie wie.
let syncing = null, settling;
const removed = new Map(), restored = new Map(); // id -> { a, at }
const newest = (l) => l.sort((x, y) => y.t - x.t);
function reconcile(items, since) {
  const late = (m) => [...m].filter(([, x]) => x.at >= since), out = new Set(late(removed).map(([id]) => id));
  let l = out.size ? items.filter((a) => !out.has(a.id)) : items;
  const back = late(restored);
  if (back.length) { const have = new Set(l.map((a) => a.id)); l = newest([...l, ...back.filter(([id]) => !have.has(id)).map(([, x]) => x.a)]); }
  return l;
}
async function syncLibrary() {
  const c = need(), since = Date.now();
  const buckets = await c.buckets();
  const total = buckets.reduce((s, b) => s + b.count, 0);
  const ready = new Array(buckets.length);
  let sent = 0;
  const flush = () => {
    const items = [];
    const first = sent === 0;
    while (sent < ready.length && ready[sent]) items.push(...ready[sent++]);
    if (items.length || first) win?.webContents.send('libraryPart', { items, first, total });
  };
  await pool(buckets, 4, async (b, i) => { ready[i] = await c.bucket(b.timeBucket); flush(); });
  const items = reconcile(ready.flat(), since);
  if (c === client) {
    await store.write('library', items);
    faces.call('library', items.map((a) => [a.id, a.t])).catch(console.error);
  }
  return items;
}

// Twarze i miniatury usuniętych zdjęć znikają dopiero, gdy minie czas na „Cofnij”.
function settle() {
  clearTimeout(settling);
  settling = setTimeout(async () => {
    try {
      const lib = store.read('library', []);
      if (!client || syncing) { if (client) settle(); return; }
      await faces.call('library', lib.map((a) => [a.id, a.t]));
      const have = new Set(lib.map((a) => a.id));
      for (const [id, { a }] of removed) if (!have.has(id)) for (const [kind, x] of [['thumb', id], ['anim', id], ['photo', id], ['motion', a?.m]]) if (x) await fsp.rm(thumbs.file(kind, x), { force: true });
      win?.webContents.send('peopleChanged');
    } catch (e) { console.error(e); }
  }, 20000);
}

// Rozszerzenia plików. Oś czasu ich nie podaje, więc pytamy osobno, a potem już tylko o nowe zdjęcia.
let formatting = null;
async function fileFormats() {
  const c = need(), known = store.read('formats', {}), left = new Set(store.read('library', []).map((a) => a.id).filter((id) => !(id in known)));
  if (!left.size) return known;
  await c.paths((_n, items) => {
    for (const a of items) if (left.delete(a.id)) known[a.id] = path.extname(a.originalFileName || a.originalPath || '').slice(1).toLowerCase();
    return left.size > 0;
  });
  for (const id of left) known[id] = ''; // Immich ich nie wymienił, nie pytaj w kółko
  if (c === client) await store.write('formats', known);
  return known;
}

/* ---------- twarze: osobny proces ---------- */
const faces = {
  seq: 0, waiting: new Map(), proc: null,
  start() {
    const root = path.join(__dirname, '..').replace('app.asar', 'app.asar.unpacked');
    const p = this.proc = utilityProcess.fork(path.join(__dirname, 'worker.js'), [], { serviceName: 'Galeria++ twarze' });
    p.on('message', (m) => {
      if (m.event === 'progress') { this.progress = m.data; win?.webContents.send('facesProgress', m.data); return; }
      if (m.event === 'things') { win?.webContents.send('thingsProgress', m.data); return; }
      if (m.event === 'places') { win?.webContents.send('placesProgress', m.data); return; }
      if (m.event === 'people') { win?.webContents.send('peopleChanged'); return; }
      const w = this.waiting.get(m.id); this.waiting.delete(m.id);
      if (m.error) w?.bad(Object.assign(new Error(m.error), m.code && { code: m.code })); else w?.ok(m.result);
    });
    p.on('exit', (code) => {
      if (this.proc !== p) return;
      this.proc = null;
      for (const w of this.waiting.values()) w.bad(new Error('Rozpoznawanie zdjęć przerwało pracę.'));
      this.waiting.clear();
      if (quitting) return;
      console.error('Proces twarzy zakończył się, kod', code);
      win?.webContents.send('facesProgress', this.progress = { state: 'error', done: 0, total: 0 });
    });
    this.call('init', { dir: app.getPath('userData'), models: path.join(root, 'models'), ffmpeg: ffmpegPath }).catch(console.error);
    this.call('pause', !!config.paused).catch(console.error);
    this.login();
  },
  login() { this.call('client', client && { base: client.base, key: client.key }).catch(console.error); },
  call(cmd, ...args) {
    if (!this.proc) return Promise.reject(new Error('Rozpoznawanie zdjęć nie działa. Uruchom aplikację ponownie.'));
    return new Promise((ok, bad) => { const id = ++this.seq; this.waiting.set(id, { ok, bad }); this.proc.postMessage({ id, cmd, args }); });
  },
};
let quitting = false;

/* ---------- pliki wynikowe ---------- */
const produced = new Set(), picked = new Set();
let copyAbort = null;

async function forget() { // wszystko, co pochodzi z poprzedniego serwera
  clearTimeout(settling); removed.clear(); restored.clear();
  probes.clear();
  await store.remove('library');
  await store.remove('places');
  await store.remove('folders');
  await store.remove('formats');
  await faces.call('reset');
  await fsp.rm(thumbs.dir, { recursive: true, force: true });
}

/* ---------- polecenia z okna ---------- */
const handlers = {
  state: publicState,
  async connect({ address, email, password, apiKey }) {
    const base = await findServer(address);
    const key = apiKey?.trim() || await loginForKey(base, email, password, `Galeria++ (${os.hostname()})`);
    const c = new Immich(base, key);
    await c.buckets();
    if (config.url && config.url !== base) await forget();
    config.url = base; config.key = await packKey(key);
    await saveConfig();
    client = c;
    faces.login();
    return publicState();
  },
  async disconnect() {
    client = null; delete config.key; delete config.url;
    await saveConfig(); await forget();
    return publicState();
  },
  cached: () => store.read('library', null),
  sync: () => (syncing ??= syncLibrary().finally(() => { syncing = null; })),
  formats: () => (formatting ??= fileFormats().finally(() => { formatting = null; })),
  trashInfo: () => need().trashInfo(),
  async trash(ids) {
    const r = await need().trash(ids.map(checkId)), gone = new Set(r.done), at = Date.now();
    await store.queue.catch(() => {});
    const lib = store.read('library', []);
    const known = new Map(lib.map((a) => [a.id, a]));
    for (const id of gone) { removed.set(id, { a: known.get(id), at }); restored.delete(id); }
    await store.write('library', lib.filter((a) => !gone.has(a.id)));
    settle();
    return r;
  },
  async restore(ids) {
    const r = await need().restore(ids.map(checkId)), at = Date.now(), back = [];
    for (const id of r.done) { const x = removed.get(id); if (x?.a) { back.push(x.a); removed.delete(id); restored.set(id, { a: x.a, at }); } }
    await store.queue.catch(() => {});
    const lib = store.read('library', []), have = new Set(lib.map((a) => a.id));
    await store.write('library', newest([...lib, ...back.filter((a) => !have.has(a.id))]));
    settle();
    return r;
  },
  setFullScreen: (v) => { win?.setFullScreen(!!v); },
  quit: () => { win?.close(); },
  people: () => faces.call('people'),
  // Odczyty i poprawki osób; lista poleceń jest zamknięta.
  faces(cmd, ...args) {
    if (!['assets', 'inAsset', 'similar', 'pairs', 'set', 'merge', 'notSame', 'detach'].includes(cmd)) throw new Error('Nieznane polecenie.');
    return faces.call(cmd, ...args);
  },
  // Miejsca nadane w galerii. Zostają na tym komputerze; Immich ich nie widzi.
  places: () => store.read('places', {}),
  async setPlaces(list) { // [[id, {c, k}]] albo [id, null], gdy ma wrócić miejsce z Immicha
    const all = store.read('places', {});
    for (const [id, p] of list) {
      checkId(id);
      if (p?.c) all[id] = { c: String(p.c).slice(0, 80), k: String(p.k || '').slice(0, 80) }; else delete all[id];
    }
    await store.write('places', all);
  },
  scanPlaces: (items, hints) => faces.call('scanPlaces', items, hints),
  words: () => faces.call('words'),
  seen: (ks) => faces.call('seen', ks.map(Number).slice(0, 40)),
  async info(id) { const a = await need().json(`/assets/${checkId(id)}`); return { name: a.originalFileName || '', mime: a.originalMimeType || '' }; },
  probe: (id) => probeOf(checkId(id)),
  placeCities: () => faces.call('placeCities'),
  stopScan: () => faces.call('stopScan'),
  rejectPlace: (ids, city) => faces.call('rejectPlace', ids.map(checkId), String(city)),
  async pauseFaces(v) { config.paused = !!v; await saveConfig(); await faces.call('pause', !!v); return publicState(); },
  async setOption(k, v) { if (['minPhotos', 'size'].includes(k)) { config[k] = Number(v); await saveConfig(); } return publicState(); },
  async pickMusic() {
    const r = await dialog.showOpenDialog(win, { title: 'Wybierz muzykę', defaultPath: app.getPath('music'), properties: ['openFile'],
      filters: [{ name: 'Muzyka', extensions: ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'wav'] }] });
    if (!r.canceled) { config.music = r.filePaths[0]; await saveConfig(); }
    return publicState();
  },
  async clearMusic() { delete config.music; await saveConfig(); return publicState(); },
  async saveCollage({ data, title }) {
    const dir = path.join(app.getPath('pictures'), 'Galeria++');
    await fsp.mkdir(dir, { recursive: true });
    const out = freePath(dir, safeName(title || 'Kolaż'), '.jpg');
    await fsp.writeFile(out, Buffer.from(data));
    produced.add(out);
    return out;
  },
  async makeMovie({ items, format, title, titlePng, useMusic }) {
    if (movieAbort) throw new Error('Jeden film już się robi. Poczekaj, aż skończy.');
    const list = items.slice(0, 40).map((i) => ({ id: checkId(i.id), v: !!i.v, m: i.m ? checkId(i.m) : null, g: !!i.g, d: Number(i.d) || 0, r: Number(i.r) || 1 }));
    if (!list.length) throw new Error('Wybierz przynajmniej jedno zdjęcie.');
    const music = useMusic && config.music && fs.existsSync(config.music) ? config.music : null;
    movieAbort = new AbortController();
    try {
      const r = await makeMovie({ client: need(), ffmpeg: ffmpegPath, still, anim: async (id) => { const b = await anims.get('anim', id); return sniff(b) === 'webp' ? Buffer.from(await faces.call('toGif', b)) : b; }, items: list, format, title: titlePng ? Buffer.from(titlePng) : null, music,
        out: freePath(path.join(app.getPath('videos'), 'Galeria++'), safeName(title || 'Film'), '.mp4'),
        signal: movieAbort.signal, onProgress: (p) => win?.webContents.send('movieProgress', p) });
      produced.add(r.out);
      return r;
    } catch (e) {
      if (movieAbort.signal.aborted) throw new ImmichError('cancelled', 'Przerwano.');
      throw e;
    } finally { movieAbort = null; }
  },
  cancelMovie: () => { movieAbort?.abort(); },
  // Foldery użytkownika. Żyją w galerii: to listy zdjęć, a pliki zostają w Immichu.
  folders: () => store.read('folders', []),
  async setFolders(list) {
    await store.write('folders', list.slice(0, 1000).map((f) => ({ id: checkId(f.id), name: String(f.name).trim().slice(0, 80) || 'Bez nazwy', ids: [...new Set(f.ids.map(checkId))] })));
  },
  // Foldery na komputerze, do których ostatnio coś skopiowano.
  copyDirs: () => (config.copyDirs || []).filter((d) => fs.existsSync(d)),
  async pickDir() {
    const last = handlers.copyDirs()[0];
    const r = await dialog.showOpenDialog(win, { title: 'Dokąd przekopiować?', defaultPath: last || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Kopiuj tutaj' });
    if (r.canceled) return null;
    picked.add(r.filePaths[0]);
    return r.filePaths[0];
  },
  async copyTo(ids, dir) { // tylko do folderu wskazanego w oknie systemowym, teraz albo wcześniej
    if (!picked.has(dir) && !config.copyDirs?.includes(dir)) throw new Error('Najpierw wybierz folder.');
    if (copyAbort) throw new Error('Jedno kopiowanie już trwa. Poczekaj, aż się skończy.');
    ids.forEach(checkId);
    copyAbort = new AbortController();
    try {
      const { files, ...r } = await copyOriginals({ client: need(), ids, dir, signal: copyAbort.signal, onProgress: (p) => win?.webContents.send('downloadProgress', p) });
      if (r.n + r.same) { config.copyDirs = [dir, ...(config.copyDirs || []).filter((d) => d !== dir)].slice(0, 6); await saveConfig(); }
      return r;
    } finally { copyAbort = null; }
  },
  cancelCopy: () => { copyAbort?.abort(); },
  openDir: (d) => { if (picked.has(d) || config.copyDirs?.includes(d)) return shell.openPath(d).then(() => undefined); },
  showFile: (p) => { if (produced.has(p)) shell.showItemInFolder(p); },
  openFile: (p) => { if (produced.has(p)) return shell.openPath(p).then(() => undefined); },
  async cacheInfo() {
    let bytes = 0;
    const walk = async (d) => { for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) { const f = path.join(d, e.name); if (e.isDirectory()) await walk(f); else bytes += (await fsp.stat(f).catch(() => ({ size: 0 }))).size; } };
    await walk(thumbs.dir);
    return bytes;
  },
  clearCache: () => fsp.rm(thumbs.dir, { recursive: true, force: true }),
};
for (const [ch, fn] of Object.entries(handlers)) {
  ipcMain.handle(ch, async (e, ...a) => {
    if (!e.senderFrame?.url.startsWith('galeria://app/')) throw new Error('Odmowa');
    try { return await fn(...a); } catch (err) {
      if (!err.code) console.error(ch, err);
      return { __error: { message: err.message, code: err.code } };
    }
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 820, minHeight: 560, backgroundColor: '#131315', title: 'Galeria++', show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); }); // na cały ekran, ale z paskiem zadań
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F11') win.setFullScreen(!win.isFullScreen()); });
  for (const [ev, on] of [['enter-full-screen', true], ['leave-full-screen', false]]) win.on(ev, () => win?.webContents.send('fullscreen', on));
  win.on('closed', () => { win = null; movieAbort?.abort(); copyAbort?.abort(); });
  win.loadURL('galeria://app/index.html');
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'));
  config = store.read('config', {});
  const cacheDir = path.join(app.getPath('userData'), 'miniatury');
  thumbs = new DiskCache(cacheDir, 10, loadThumb);
  motions = new DiskCache(cacheDir, 2, loadMotion);
  anims = new DiskCache(cacheDir, 4, loadAnim);
  views = new DiskCache(cacheDir, 2, loadPhoto);
  await loadClient();
  protocol.handle('galeria', serve);
  faces.start();
  createWindow();
});
