'use strict';
// Oryginał w dowolnym formacie -> coś, co okno umie pokazać. Potrzebne tylko tam, gdzie Immich nie zrobił podglądu.
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('./ffmpeg');

const NATIVE = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml' };
const MAX = 2560;

function sniff(b, name = '') {
  const s = (a, z) => b.toString('latin1', a, z), ext = path.extname(name).toLowerCase();
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (s(1, 4) === 'PNG') return 'png';
  if (s(0, 4) === 'GIF8') return 'gif';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (s(4, 8) === 'ftyp') {
    const brands = s(8, Math.min(b.readUInt32BE(0), 80));
    return /^crx/.test(brands) ? 'raw' : /avif|avis/.test(brands) ? 'avif' : /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) ? 'heic' : 'video';
  }
  if (b.readUInt32BE(0) === 0x0c && s(4, 8) === 'JXL ' || (b[0] === 0xff && b[1] === 0x0a)) return 'jxl';
  if (b.readUInt32BE(0) === 0x0c && s(4, 6) === 'jP' || b.readUInt32BE(0) === 0xff4fff51) return 'jp2';
  if (s(0, 4) === '8BPS') return 'psd';
  if (/^(II\*\0|MM\0\*)/.test(s(0, 4)) && ['.tif', '.tiff', ''].includes(ext)) return 'tiff';
  if (s(0, 2) === 'BM' && b.length > 30) return 'bmp';
  if (/^\s*(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(s(0, 300).replace(/^\u00ef\u00bb\u00bf/, '')) && /<svg/i.test(s(0, 4000))) return 'svg';
  return 'raw';
}

// Czy to animacja? GIF z jedną klatką i zwykły PNG nią nie są.
function isAnimated(b, kind) {
  if (kind === 'gif') { // liczy bloki obrazów
    let p = 13 + (b[10] & 0x80 ? 3 << ((b[10] & 7) + 1) : 0), n = 0;
    const skip = () => { while (p < b.length && b[p]) p += b[p] + 1; p++; };
    while (p < b.length) {
      if (b[p] === 0x21) { p += 2; skip(); }
      else if (b[p] === 0x2c) { if (++n > 1) return true; p += 10 + (b[p + 9] & 0x80 ? 3 << ((b[p + 9] & 7) + 1) : 0) + 1; skip(); }
      else break;
    }
    return false;
  }
  if (kind === 'webp') return b.toString('latin1', 12, 16) === 'VP8X' && !!(b[20] & 2);
  if (kind === 'png') { const a = b.indexOf('acTL'); return a > 0 && a < b.indexOf('IDAT'); }
  return kind === 'avif' && b.toString('latin1', 8, 40).includes('avis');
}

// Wymiary JPEG-a od danego miejsca; null dla bezstratnych danych z matrycy i przypadkowych bajtów.
function jpegAt(b, p) {
  const start = p; let orientation = 0;
  for (p += 2; p + 9 < b.length;) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    const len = b.readUInt16BE(p + 2);
    if (len < 2) return null;
    if (m === 0xe1 && b.toString('latin1', p + 4, p + 8) === 'Exif') orientation = tiffOrientation(b.subarray(p + 10, p + 2 + len));
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
      const h = b.readUInt16BE(p + 5), w = b.readUInt16BE(p + 7);
      return m <= 0xc2 && b[p + 4] === 8 && w && h && [1, 3].includes(b[p + 9]) ? { start, w, h, orientation } : null;
    }
    if (m === 0xda || m < 0xc0) return null;
    p += 2 + len;
  }
  return null;
}
function tiffOrientation(b) {
  try {
    const le = b[0] === 0x49, u16 = (p) => (le ? b.readUInt16LE(p) : b.readUInt16BE(p)), ifd = le ? b.readUInt32LE(4) : b.readUInt32BE(4);
    for (let i = 0, n = u16(ifd); i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === 0x112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 0; } }
  } catch { /* uszkodzony nagłówek */ }
  return 0;
}
// Aparaty zapisują w RAW-ach gotowy podgląd JPEG, często w pełnej wielkości.
function embeddedJpeg(b) {
  let best = null;
  for (let p = b.indexOf('\xff\xd8\xff', 0, 'latin1'); p >= 0; p = b.indexOf('\xff\xd8\xff', p + 2, 'latin1')) {
    const j = jpegAt(b, p);
    if (j && (!best || j.w * j.h > best.w * best.h)) best = j;
  }
  return best && { ...best, buf: b.subarray(best.start) };
}

function ffmpegImage(ffmpeg, buf, ext) {
  return new Promise((ok, bad) => {
    fsp.mkdtemp(path.join(os.tmpdir(), 'galeria-foto-')).then(async (dir) => {
      const src = path.join(dir, 'in' + ext), out = path.join(dir, 'out.png');
      try {
        await fsp.writeFile(src, buf);
        await new Promise((o, b) => {
          let err = '';
          const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', src, '-frames:v', '1', '-update', '1', '-pix_fmt', 'rgb24', out], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000 });
          p.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
          p.on('error', b); p.on('close', (c) => (c === 0 ? o() : b(new Error('ffmpeg: ' + (err.trim().split('\n').pop() || c)))));
        });
        ok(await fsp.readFile(out));
      } catch (e) { bad(e); } finally { await fsp.rm(dir, { recursive: true, force: true }); }
    }, bad);
  });
}

let heif, jxl;
async function decodeHeic(buf) {
  heif ??= require('libheif-js/wasm-bundle');
  const list = new heif.HeifDecoder().decode(buf), img = list?.[0];
  if (!img) throw new Error('Nie da się odczytać HEIC.');
  const width = img.get_width(), height = img.get_height(), data = new Uint8ClampedArray(width * height * 4);
  await new Promise((ok, bad) => img.display({ data, width, height }, (d) => (d ? ok() : bad(new Error('Nie da się odczytać HEIC.')))));
  for (const i of list) i.free?.();
  return { data, width, height };
}
async function decodeJxl(buf) {
  if (!jxl) {
    const file = require.resolve('@jsquash/jxl/codec/dec/jxl_dec.wasm');
    globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
    jxl = await import('@jsquash/jxl/decode.js');
    await jxl.init(await WebAssembly.compile(fs.readFileSync(file)));
  }
  return jxl.default(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

async function toViewable(buf, name, ffmpeg) {
  const kind = sniff(buf, name);
  if (NATIVE[kind]) return { type: NATIVE[kind], buf };
  const sharp = require('sharp');
  const save = async (img) => ({ type: 'image/jpeg', buf: await img.resize(MAX, MAX, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).toColourspace('srgb').jpeg({ quality: 88 }).toBuffer() });
  const raw = ({ data, width, height }) => save(sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } }));
  if (kind === 'heic') return raw(await decodeHeic(buf));
  if (kind === 'jxl') return raw(await decodeJxl(buf));
  if (kind === 'tiff') return save(sharp(buf, { failOn: 'none', limitInputPixels: 4e8 }).rotate());
  if (kind === 'jp2' || kind === 'psd') return save(sharp(await ffmpegImage(ffmpeg, buf, '.' + kind)));
  if (kind === 'raw') {
    const j = embeddedJpeg(buf);
    if (j && Math.max(j.w, j.h) >= 300) {
      const turn = j.orientation || tiffOrientation(buf);
      return save(sharp(await sharp(j.buf, { failOn: 'none' }).withMetadata({ orientation: turn || 1 }).jpeg({ quality: 95 }).toBuffer()).rotate());
    }
    for (const f of [() => sharp(buf, { failOn: 'none' }).rotate(), async () => sharp(await ffmpegImage(ffmpeg, buf, path.extname(name) || '.tif'))]) try { return await save(await f()); } catch { /* następny sposób */ }
  }
  throw new Error('Tego formatu nie da się odczytać.');
}
module.exports = { sniff, isAnimated, toViewable, embeddedJpeg, tiffOrientation, ffmpegImage, NATIVE };
