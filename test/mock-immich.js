'use strict';
// Udawany serwer Immich do testów: te same ścieżki i kształty odpowiedzi co prawdziwy (openapi 2.x–4.x).
// MEDIA=katalog z podkatalogami scenes/, faces/ (dowolne .jpg/.png) i videos/ (.mp4). OLD=1 udaje format czasu z 2.x.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const uuid = (n) => { const h = crypto.createHash('md5').update('a' + n).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`; };
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d).sort().map((f) => path.join(d, f)) : []);

const VIDEO = /\.(3gp|avi|flv|insv|m2ts|m4v|mkv|mov|mp4|mpg|mts|mxf|ts|vob|webm|wmv)$/i;
const MIME = { gif: 'image/gif', webp: 'image/webp', png: 'image/png', avif: 'image/avif', heic: 'image/heic', svg: 'image/svg+xml' };
function build(media, now) {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const scenes = ls(path.join(media, 'scenes')), faces = ls(path.join(media, 'faces')), videos = ls(path.join(media, 'videos')), out = [];
  const D = 864e5, add = (t, o = {}) => { const roll = rnd(); out.push({ id: uuid(out.length), t, city: 'Kraków', country: 'Poland', fav: rnd() < 0.05, ...(videos.length && roll < 0.05 ? { video: videos[Math.floor(rnd() * videos.length)] } : faces.length && roll < 0.3 ? { file: faces[Math.floor(rnd() * faces.length)] } : { file: scenes[Math.floor(rnd() * scenes.length)] }), ...o }); };
  for (let d = 1; d < 1300; d++) if (rnd() < 0.45) for (let i = 0, n = 1 + Math.floor(rnd() * 3); i < n; i++) add(now - d * D - rnd() * 4e7);
  const trip = (ago, days, city, country, n) => { for (let i = 0; i < n; i++) add(now - ago * D + (i / n) * days * D, { city: Array.isArray(city) ? city[i % city.length] : city, country }); };
  trip(160, 8, ['Rome', 'Naples'], 'Italy', 70); trip(520, 5, 'Gdańsk', 'Poland', 45); trip(890, 7, 'Lisbon', 'Portugal', 55);
  for (const y of [1, 2, 3]) { const n = new Date(now); for (let i = 0; i < 7; i++) add(Date.UTC(n.getUTCFullYear() - y, n.getUTCMonth(), n.getUTCDate(), 10 + i)); }
  out.sort((a, b) => b.t - a.t);
  // Wyjazdy bez GPS: po jednym na podkatalog places/<nazwa>, jedne zdjęcia dziennie z tego samego wieczoru.
  const root = path.join(media, 'places');
  if (fs.existsSync(root)) fs.readdirSync(root).sort().forEach((name, k) => ls(path.join(root, name)).forEach((file, i) => out.push({ id: uuid(name + i), t: now - (30 + k * 40) * D + i * 6e5, file, dir: name })));
  out.sort((a, b) => b.t - a.t);
  // formats/: każdy plik to osobny materiał. Podgląd mają tylko animacje, reszta udaje pliki, z którymi Immich sobie nie poradził.
  ls(path.join(media, 'formats')).forEach((file, i) => { const film = VIDEO.test(file); out.push({ id: uuid('format' + i), t: now - 36e5 - i * 6e4, format: true, anim: /anim/.test(file), noThumb: !/anim/.test(file), ...(film ? { video: file } : { file }) }); });
  out.sort((a, b) => b.t - a.t);
  // Co piąte zdjęcie to Live Photo; klipy z live/ (np. HEVC z iPhone'a), a bez tego katalogu z videos/.
  const clips = ls(path.join(media, 'live')).length ? ls(path.join(media, 'live')) : videos;
  if (clips.length) out.forEach((a, i) => { if (a.file && !a.dir && !a.format && Number('0x' + a.id.slice(0, 6)) % 5 === 0) a.motion = { id: uuid('live' + i), video: clips[parseInt(a.id.slice(6, 8), 16) % clips.length] }; });
  return process.env.EVERY ? out.filter((a, i) => a.dir || a.format || i % process.env.EVERY === 0) : out;
}

async function createMock({ media, now = Date.now(), old = false }) {
  const assets = build(media, now), byId = new Map(assets.flatMap((a) => [[a.id, a], ...(a.motion ? [[a.motion.id, a.motion]] : [])])), sizes = new Map(), keys = new Map([['test-key', ['all']], ['stary', ['asset.read', 'asset.view', 'asset.download']]]), bin = [], log = [];
  for (const f of new Set(assets.map((a) => a.file).filter(Boolean))) { const m = await sharp(f).metadata().catch(() => ({ width: 3, height: 2 })); sizes.set(f, m.width / m.height); }
  const month = (a) => new Date(a.t).toISOString().slice(0, 7) + '-01';
  const cache = new Map();
  const state = { down: false, trash: true };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/^\/api/, '');
    const json = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    let body = ''; for await (const c of req) body += c;
    log.push(req.method + ' ' + p);
    if (state.down) { req.socket.destroy(); return; }
    if (p === '/server/ping') return json(200, { res: 'pong' });
    if (p === '/auth/login') { const b = JSON.parse(body); return b.password === 'haslo' ? json(201, { accessToken: 'tok' }) : json(401, { message: 'Incorrect email or password' }); }
    if (p === '/api-keys' && req.method === 'POST') { if (req.headers.authorization !== 'Bearer tok') return json(401, {}); keys.set('nowy', JSON.parse(body).permissions); return json(201, { secret: 'nowy', permissions: JSON.parse(body).permissions }); }
    if (p === '/auth/logout') return json(200, { successful: true });
    if (!keys.has(req.headers['x-api-key'])) return json(401, { message: 'Invalid API key' });
    if (p === '/search/metadata' && req.method === 'POST') { const { page, size } = JSON.parse(body), l = assets.slice((page - 1) * size, page * size); return json(200, { assets: { items: l.map((a) => ({ id: a.id, originalFileName: path.basename(a.file || a.video), originalPath: `/data/${a.dir || 'Camera'}/${path.basename(a.file || a.video)}` })), nextPage: page * size < assets.length ? String(page + 1) : null } }); }
    if (p === '/server/features') return json(200, { trash: state.trash });
    if (p === '/server/config') return json(200, { trashDays: 30 });
    const move = p === '/assets' && req.method === 'DELETE' ? [assets, bin] : p === '/trash/restore/assets' && req.method === 'POST' ? [bin, assets] : null;
    if (move) {
      if (!keys.get(req.headers['x-api-key']).some((x) => ['all', 'asset.delete'].includes(x))) return json(403, { message: 'Missing required permission: asset.delete' });
      const b = JSON.parse(body), [from, to] = move;
      if (b.force) return json(500, { message: 'galeria nigdy nie kasuje na stałe' });
      if (!b.ids.every((id) => from.some((a) => a.id === id))) return json(400, { message: 'Not found or no asset.delete access' });
      for (const id of b.ids) to.push(...from.splice(from.findIndex((a) => a.id === id), 1));
      to.sort((x, y) => y.t - x.t);
      res.writeHead(204); return res.end();
    }
    if (req.method !== 'GET') return json(405, {}); // poza koszem galeria ma tylko czytać
    if (p === '/timeline/buckets') { const m = new Map(); for (const a of assets) m.set(month(a), (m.get(month(a)) || 0) + 1); return json(200, [...m].map(([timeBucket, count]) => ({ timeBucket, count }))); }
    if (p === '/timeline/bucket') {
      const l = assets.filter((a) => month(a) === u.searchParams.get('timeBucket')), col = (f) => l.map(f);
      return json(200, { id: col((a) => a.id), fileCreatedAt: col((a) => new Date(a.t - 36e5).toISOString()), localOffsetHours: col(() => 1), isImage: col((a) => !a.video), isFavorite: col((a) => a.fav), isTrashed: col(() => false),
        ratio: col((a) => (a.video ? 16 / 9 : sizes.get(a.file))), duration: col((a) => (a.video ? (old ? '0:00:06.000' : 6000) : a.anim && !old ? 2000 : null)), city: col((a) => a.city || null), country: col((a) => a.country || null), thumbhash: col(() => null), livePhotoVideoId: col((a) => a.motion?.id || null), projectionType: col(() => null), ownerId: col(() => uuid('o')), visibility: col(() => 'timeline') });
    }
    const one = p.match(/^\/assets\/([^/]+)$/), info = one && byId.get(one[1]);
    if (info) { const f = info.file || info.video; return json(200, { id: info.id, type: info.video ? 'VIDEO' : 'IMAGE', originalFileName: path.basename(f), originalMimeType: info.video ? 'video/mp4' : MIME[path.extname(f).slice(1).toLowerCase()] || 'image/jpeg', exifInfo: { fileSizeInByte: fs.statSync(f).size } }); }
    const m = p.match(/^\/assets\/([^/]+)\/(thumbnail|video\/playback|original)$/), a = m && byId.get(m[1]);
    if (!a) return json(404, {});
    if (m[2] === 'thumbnail' && a.noThumb) return json(404, { message: 'Asset media not found' });
    if (m[2] === 'thumbnail') {
      const preview = u.searchParams.get('size') === 'preview', src = a.file || a.video.replace(/videos(.*)\.mp4$/, 'posters$1.jpg'), k = src + preview;
      if (!cache.has(k)) cache.set(k, preview ? sharp(src).resize(1440, 1440, { fit: 'inside', withoutEnlargement: true }).flatten().jpeg().toBuffer() : sharp(src).resize(250, 250, { fit: 'outside' }).flatten().webp().toBuffer());
      res.writeHead(200, { 'Content-Type': preview ? 'image/jpeg' : 'image/webp' }); return res.end(await cache.get(k));
    }
    const file = m[2] === 'original' ? a.file || a.video : a.video, size = fs.statSync(file).size, r = (req.headers.range || '').match(/bytes=(\d+)-(\d*)/);
    const from = r ? +r[1] : 0, to = r && r[2] ? Math.min(+r[2], size - 1) : size - 1;
    res.writeHead(r ? 206 : 200, { 'Content-Type': a.video ? (file.endsWith('.mov') ? 'video/quicktime' : 'video/mp4') : 'image/jpeg', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, ...(r ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}), ...(m[2] === 'original' ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Zdjęcie ' + path.basename(file))}` } : {}) });
    fs.createReadStream(file, { start: from, end: to }).pipe(res);
  });
  await new Promise((r) => server.listen(Number(process.env.PORT) || 0, '127.0.0.1', r));
  return { url: 'http://127.0.0.1:' + server.address().port, assets, bin, state, log, close: () => server.close() };
}
module.exports = { createMock };
if (require.main === module) createMock({ media: process.env.MEDIA, old: !!process.env.OLD }).then((m) => console.log(m.url, m.assets.length));
