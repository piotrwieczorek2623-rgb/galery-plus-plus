'use strict';
// Filmy, których okno nie odtworzy (AVI, WMV, MPEG, HEVC, ProRes…), zamieniane w locie na H.264. Liczy ten komputer, nie Raspberry Pi.
const { spawn } = require('./ffmpeg');
const { Readable } = require('stream');

const SOUND = ['aac', 'mp3', 'opus', 'vorbis', 'flac']; // te dźwięki okno odtwarza samo

function probe(ffmpeg, url) {
  return new Promise((ok, bad) => {
    let err = '';
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', url], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 40000 });
    p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    p.on('error', bad);
    p.on('close', () => { const r = parseProbe(err); if (r) ok(r); else bad(new Error('Tego filmu nie da się odczytać. Plik może być uszkodzony.')); });
  });
}
function parseProbe(text) {
  const lines = text.split('\n'), v = lines.find((l) => /Stream #.*Video: /.test(l) && !/attached pic/.test(l)), a = lines.find((l) => /Stream #.*Audio: /.test(l)), d = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  if (!v) return null;
  const size = /, (\d{2,5})x(\d{2,5})/.exec(v) || [], audio = a && /Audio: (\w+)/.exec(a)[1];
  return { video: /Video: (\w+)/.exec(v)[1], w: +size[1] || 0, h: +size[2] || 0, fps: +(/([\d.]+) fps/.exec(v)?.[1] || 0), hdr: /arib-std-b67|smpte2084/.test(v), duration: d ? d[1] * 3600 + d[2] * 60 + +d[3] : 0, audio: audio || '', ts: /Input #0, mpegts/.test(text), silent: !!audio && !SOUND.includes(audio) };
}
function filter(p) {
  const f = ['yadif=deint=interlaced'], max = p.hdr ? 1280 : 1920;
  if (p.fps > 31) f.push('fps=30');
  f.push(`scale=${max}:${max}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
  if (Math.max(p.w, p.h) && Math.max(p.w, p.h) <= max) f[f.length - 1] = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  if (p.hdr) f.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'tonemap=hable:desat=0', 'zscale=p=bt709:t=bt709:m=bt709:r=tv');
  return [...f, 'format=yuv420p', 'setsar=1'].join(',');
}
// Strumień MP4 od sekundy `at`. Znika razem z odbiorcą, więc przewinięcie nie zostawia pracujących procesów.
function stream(ffmpeg, url, p, at, signal) {
  // W plikach TS skok trafia czasem za ostatnią pełną klatkę, więc zaczynamy 10 s wcześniej i nadmiar odrzucamy.
  const lead = p.ts ? Math.min(at, 10) : 0; at -= lead;
  const c = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(at > 0 ? ['-ss', at.toFixed(2)] : []), '-i', url, ...(lead ? ['-ss', lead.toFixed(2)] : []), '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn',
    '-vf', filter(p), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '60', '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160k',
    '-max_muxing_queue_size', '2048', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  c.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
  c.on('error', (e) => c.stdout.destroy(e));
  c.on('close', (code) => { if (code && !c.killed) console.error('Zamiana filmu:', err.trim().split('\n').pop()); });
  const stop = () => { if (c.exitCode == null) c.kill('SIGKILL'); };
  c.stdout.on('close', stop); signal?.addEventListener('abort', stop, { once: true });
  return Readable.toWeb(c.stdout);
}
function frame(ffmpeg, url, at) {
  return new Promise((ok, bad) => {
    const out = [], p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(at > 0 ? ['-ss', at.toFixed(2)] : []), '-i', url, '-map', '0:V:0', '-frames:v', '1', '-vf', "scale='min(1440,iw)':-2", '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
    p.stdout.on('data', (d) => out.push(d)); p.on('error', bad);
    p.on('close', () => (out.length ? ok(Buffer.concat(out)) : bad(new Error('Film nie ma czytelnego obrazu.'))));
  });
}
module.exports = { probe, parseProbe, filter, stream, frame };
