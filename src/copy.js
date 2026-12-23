'use strict';
// Kopiowanie oryginałów z Immicha do zwykłego folderu na komputerze.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const safeName = (s) => (String(s || '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '') || 'Bez tytułu').slice(0, 90);
function freePath(dir, name, ext) {
  let p = path.join(dir, name + ext);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${name} (${i})${ext}`);
  return p;
}
function fileName(headers, id) {
  const cd = headers.get('content-disposition') || '', star = cd.match(/filename\*=UTF-8''([^;]+)/i), plain = cd.match(/filename="?([^";]+)"?/i);
  let name = id;
  try { name = star ? decodeURIComponent(star[1]) : plain ? decodeURIComponent(plain[1]) : id; } catch { name = plain?.[1] || id; }
  const ext = path.extname(name) || '.' + ((headers.get('content-type') || '').split('/')[1] || 'bin').replace(/[^a-z0-9].*$/i, '');
  return { base: safeName(path.basename(name, path.extname(name))), ext: ext.replace(/[^.a-z0-9]/gi, '').slice(0, 10) };
}
async function same(a, b) { // ta sama zawartość, porównywana kawałkami, bo filmy bywają duże
  const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)]);
  if (!y.isFile() || x.size !== y.size) return false;
  const [f, g] = await Promise.all([fsp.open(a), fsp.open(b)]), p = Buffer.alloc(1 << 20), q = Buffer.alloc(1 << 20);
  try {
    for (let at = 0; at < x.size; at += p.length) {
      const [m, n] = await Promise.all([f.read(p, 0, p.length, at), g.read(q, 0, q.length, at)]);
      if (m.bytesRead !== n.bytesRead || !p.subarray(0, m.bytesRead).equals(q.subarray(0, n.bytesRead))) return false;
    }
    return true;
  } finally { await Promise.all([f.close(), g.close()]); }
}
// Ten sam plik już w folderze (także z dopiskiem „(2)”)? Wtedy nie robimy kolejnej kopii.
async function already(tmp, dir, base, ext) {
  for (let i = 1; ; i++) {
    const p = path.join(dir, i > 1 ? `${base} (${i})${ext}` : base + ext);
    if (!fs.existsSync(p)) return false;
    if (await same(tmp, p)) return true;
  }
}
// Zwraca, ile plików zapisano, ile już było i co się nie udało. Przerwanie i brak miejsca kończą całość.
async function copyOriginals({ client, ids, dir, signal, onProgress = () => {} }) {
  const r = { dir, n: 0, same: 0, failed: 0, files: [], stopped: '' };
  for (let i = 0; i < ids.length; i++) {
    const tmp = path.join(dir, `.galeria-${process.pid}-${i}.part`);
    try {
      signal?.throwIfAborted();
      const res = await client.request(`/assets/${ids[i]}/original`, { timeout: 0, signal });
      const { base, ext } = fileName(res.headers, ids[i]);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp, { flags: 'wx' }), { signal });
      if (await already(tmp, dir, base, ext)) r.same++;
      else { const out = freePath(dir, base, ext); await fsp.rename(tmp, out); r.files.push(out); r.n++; }
    } catch (e) {
      if (signal?.aborted) r.stopped = 'Przerwano.';
      else if (e.code === 'offline' || e.code === 'auth') r.stopped = e.message;
      else if (e.code === 'ENOSPC') r.stopped = 'Zabrakło miejsca na dysku.';
      else if (['EACCES', 'EPERM', 'EROFS'].includes(e.code)) r.stopped = 'Nie mam prawa zapisywać w tym folderze.';
      else if (e.code === 'ENOENT') r.stopped = 'Tego folderu już nie ma.';
      else { r.failed++; console.error('Kopiowanie', ids[i], e.message); }
    } finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
    if (r.stopped) break;
    onProgress({ done: i + 1, total: ids.length });
  }
  return r;
}
module.exports = { copyOriginals, safeName, freePath };
