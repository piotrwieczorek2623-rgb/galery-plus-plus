'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const { toPlayable, isH264 } = require('../src/motion.js');

test('ruch z Live Photo: HEVC zamieniony na H.264 z dźwiękiem, H.264 bez zmian', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-test-'));
  try {
    const make = (name, ...codec) => { const f = path.join(dir, name); execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=321x241:d=1:r=15', '-f', 'lavfi', '-i', 'sine=d=1', '-vf', 'crop=320:240', '-pix_fmt', 'yuv420p', ...codec, '-c:a', 'pcm_s16le', '-shortest', f]); return fs.readFileSync(f); };
    const hevc = make('a.mov', '-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1'), h264 = make('b.mov', '-c:v', 'libx264');
    assert.ok(!isH264(hevc)); assert.equal(await toPlayable(h264, ffmpeg), h264);
    const out = await toPlayable(hevc, ffmpeg);
    assert.ok(isH264(out)); assert.ok(out.includes('mp4a'));
    await assert.rejects(toPlayable(Buffer.from('to nie jest film'), ffmpeg), /ffmpeg/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
