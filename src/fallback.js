'use strict';
// Podgląd i miniatura zrobione tutaj z oryginału, gdy Immich ich nie ma.
const { toViewable, ffmpegImage } = require('./formats');
const { probe, frame } = require('./play');
const { videoProxy } = require('./movie');

const missing = (e) => e.code === 'server' && [400, 404, 500].includes(e.status);
let proxy; // jeden pośrednik dla ffmpeg; klient może się zmienić

// Oryginały bywają wielkie, więc najwyżej dwa naraz.
let busy = 0; const queue = [];
async function make(...args) {
  if (busy >= 2) await new Promise((ok) => queue.push(ok)); else busy++;
  try { return await build(...args); } finally { const next = queue.shift(); if (next) next(); else busy--; }
}
async function build(c, ffmpeg, id) {
  const a = await c.json(`/assets/${id}`);
  if (a.type === 'VIDEO') {
    proxy ??= videoProxy(() => proxy.client); const p = await proxy;
    proxy.client = c;
    const url = p.url(id), { duration } = await probe(ffmpeg, url);
    return { type: 'image/jpeg', buf: await frame(ffmpeg, url, Math.min(1, duration / 3)).catch(() => frame(ffmpeg, url, 0)) };
  }
  if ((a.exifInfo?.fileSizeInByte || 0) > 5e8) throw new Error('Za duży plik na podgląd.');
  const buf = Buffer.from(await (await c.request(`/assets/${id}/original`, { timeout: 180000 })).arrayBuffer());
  return toViewable(buf, a.originalFileName || '', ffmpeg);
}
async function get(c, ffmpeg, id, size) { // z Immicha, a gdy go tam nie ma, z oryginału
  try { const r = await c.request(`/assets/${id}/thumbnail?size=${size}`); return Buffer.from(await r.arrayBuffer()); }
  catch (e) { if (!missing(e)) throw e; }
  return Buffer.from(await rescue(c, ffmpeg, id, size));
}
// size: 'thumbnail' (kafelek), 'preview' (zwykły obraz także dla ffmpeg i modeli), 'view' (dla okna, które samo umie SVG i BMP)
const failed = new Map(); // plików nie do odczytania nie pobieramy drugi raz
async function rescue(c, ffmpeg, id, size) {
  if (failed.has(id)) throw failed.get(id);
  try { return new Uint8Array(await convert(c, ffmpeg, id, size)); } // kopia: pamięci WebAssembly nie da się przesłać do innego procesu
  catch (e) {
    if (e.code) throw e; // sieć albo serwer: następnym razem może się udać
    console.error('Bez podglądu', id, e.message);
    const x = Object.assign(new Error(`Nie da się odczytać pliku: ${e.message}`), { code: 'format' });
    failed.set(id, x); throw x;
  }
}
async function convert(c, ffmpeg, id, size) {
  const { type, buf } = await make(c, ffmpeg, id);
  if (size === 'thumbnail') return shrink(buf, ffmpeg);
  if (size === 'preview' && type === 'image/svg+xml') return require('sharp')(buf).flatten({ background: '#fff' }).jpeg({ quality: 90 }).toBuffer();
  if (size === 'preview' && type === 'image/bmp') return ffmpegImage(ffmpeg, buf, '.bmp');
  return buf;
}
async function shrink(buf, ffmpeg) {
  const sharp = require('sharp'), run = (b) => sharp(b, { failOn: 'none' }).rotate().resize(250, 250, { fit: 'outside' }).flatten({ background: '#fff' }).webp({ quality: 80 }).toBuffer();
  return run(buf).catch(async () => run(await ffmpegImage(ffmpeg, buf, '')));
}
module.exports = { rescue, get, missing };
