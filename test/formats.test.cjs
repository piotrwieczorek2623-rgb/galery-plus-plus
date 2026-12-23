'use strict';
const test = require('node:test');
const assert = require('node:assert');
const sharp = require('sharp');
const { sniff, isAnimated, toViewable, embeddedJpeg } = require('../src/formats');
const { parseProbe, filter } = require('../src/play');
const ffmpeg = require('ffmpeg-static');

const px = (n) => sharp({ create: { width: n, height: n / 2, channels: 3, background: '#c33' } });
// GIF 1×1 z podaną liczbą klatek
const gif = (n) => Buffer.concat([Buffer.from('GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff', 'latin1'), ...Array(n).fill(Buffer.from('\x21\xf9\x04\0\x0a\0\0\0\x2c\0\0\0\0\x01\0\x01\0\0\x02\x02\x44\x01\0', 'latin1')), Buffer.from(';')]);

test('format rozpoznawany po zawartości, nie po nazwie', async () => {
  assert.equal(sniff(await px(40).png().toBuffer(), 'zdjecie.jpg'), 'png');
  assert.equal(sniff(await px(40).webp().toBuffer()), 'webp');
  assert.equal(sniff(await px(40).tiff().toBuffer(), 'skan.tif'), 'tiff');
  assert.equal(sniff(await px(40).tiff().toBuffer(), 'DSC1.NEF'), 'raw');
  assert.equal(sniff(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')), 'heic');
  assert.equal(sniff(Buffer.from('<?xml version="1.0"?><svg xmlns="x"></svg>'.padEnd(60))), 'svg');
});
test('animacja to więcej niż jedna klatka', () => {
  assert.equal(isAnimated(gif(1), 'gif'), false);
  assert.equal(isAnimated(gif(3), 'gif'), true);
});
test('RAW: największy podgląd JPEG, obrócony według EXIF', async () => {
  const small = await px(320).jpeg().toBuffer(), big = await px(800).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const raw = Buffer.concat([Buffer.from('FUJIFILMCCD-RAW ............'), small, Buffer.alloc(500, 7), big, Buffer.alloc(99, 3)]);
  assert.equal(embeddedJpeg(raw).w, 800);
  const m = await sharp((await toViewable(raw, 'a.raf', ffmpeg)).buf).metadata();
  assert.deepEqual([m.format, m.width, m.height], ['jpeg', 400, 800]);
});
test('TIFF staje się JPEG-iem, śmieci dają błąd', async () => {
  assert.equal((await toViewable(await px(400).tiff().toBuffer(), 'a.tiff', ffmpeg)).type, 'image/jpeg');
  await assert.rejects(toViewable(Buffer.from('to nie jest zdjęcie, tylko tekst w pliku'), 'a.jpg', ffmpeg));
});
test('opis filmu z ffmpeg', () => {
  const p = parseProbe('Input #0, mpegts, from x\n  Duration: 01:02:03.50, start: 0\n  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 60 fps\n  Stream #0:1: Audio: ac3, 48000 Hz');
  assert.deepEqual([p.video, p.w, p.h, p.duration, p.hdr, p.silent, p.ts], ['hevc', 3840, 2160, 3723.5, true, true, true]);
  assert.match(filter(p), /fps=30.*tonemap/);
  assert.equal(parseProbe('Invalid data'), null);
});
