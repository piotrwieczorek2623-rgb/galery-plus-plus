'use strict';
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// iPhone nagrywa ruch Live Photos w HEVC, a Immich nie zawsze go przerabia.
// Okno na Linuksie HEVC nie odtworzy, więc taki klip zamieniamy na H.264 tutaj, a nie na Raspberry Pi.
const isH264 = (b) => b.includes('avc1') && !b.includes('hvc1') && !b.includes('hev1');

async function toPlayable(buf, ffmpeg) {
  if (isH264(buf)) return buf;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'galeria-live-'));
  try {
    const src = path.join(dir, 'in.mov'), out = path.join(dir, 'out.mp4');
    await fsp.writeFile(src, buf);
    await new Promise((ok, bad) => {
      let err = '';
      const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', 'scale=1440:1440:force_original_aspect_ratio=decrease:force_divisible_by=2', '-pix_fmt', 'yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000 });
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      p.on('error', bad);
      p.on('close', (c) => (c === 0 ? ok() : bad(new Error('ffmpeg: ' + (err.trim().split('\n').pop() || 'kod ' + c)))));
    });
    return await fsp.readFile(out);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
}
module.exports = { toPlayable, isH264 };
