'use strict';
const http = require('http');
const crypto = require('crypto');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('./ffmpeg');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const SIZES = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080] };
const FPS = 30;
const FADE = 0.8;
const LIVE = 3; // tyle trwa ruch z Live Photo

// ffmpeg czyta filmy przez lokalny pośrednik, więc klucz nie trafia do listy procesów,
// a z długiego nagrania pobierany jest tylko potrzebny fragment.
// getClient: klient może się zmienić po ponownym zalogowaniu.
async function videoProxy(getClient) {
  const token = crypto.randomBytes(16).toString('hex');
  const server = http.createServer(async (req, res) => {
    const m = req.url.match(/^\/([0-9a-f]{32})\/([0-9a-f-]{36})$/i);
    if (!m || m[1] !== token) { res.writeHead(404).end(); return; }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    try {
      const r = await getClient().request(`/assets/${m[2]}/video/playback`, {
        headers: req.headers.range ? { Range: req.headers.range } : {}, timeout: 0, signal: ac.signal,
      });
      const h = {};
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (r.headers.get(k)) h[k] = r.headers.get(k);
      res.writeHead(r.status, h);
      await pipeline(Readable.fromWeb(r.body), res);
    } catch { if (!res.headersSent) res.writeHead(502); res.end(); }
  });
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  return { url: (id) => `http://127.0.0.1:${server.address().port}/${token}/${id}`, close: () => { server.closeAllConnections(); server.close(); } };
}

function run(ffmpeg, args, signal, onTime) {
  return new Promise((ok, bad) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1', ...args], { signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-3000); });
    p.stdout.on('data', (d) => { const m = String(d).match(/out_time_us=(\d+)/); if (m && onTime) onTime(m[1] / 1e6); });
    p.on('error', bad);
    p.on('close', (c) => (c === 0 ? ok() : bad(new Error('ffmpeg: ' + (err.trim().split('\n').pop() || 'kod ' + c)))));
  });
}

// Kadr wypełnia ekran, gdy przycięcie jest małe; w innym razie leży na rozmytym tle.
function frameFilter(ratio, W, H) {
  const a = W / H, loss = 1 - Math.min(ratio / a, a / ratio);
  if (loss < 0.27) return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-ow)/2:(ih-oh)*0.4,setsar=1`;
  const w = Math.round(W / 16) * 2, h = Math.round(H / 16) * 2;
  return `split[a][b];[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=9,eq=brightness=-0.12,scale=${W}:${H}[bg];` +
    `[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`;
}

async function makeMovie({ client, ffmpeg, still, anim, items, format, title, music, out, signal, onProgress }) {
  const [W, H] = SIZES[format] || SIZES['16:9'];
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'galeria-film-'));
  const proxy = await videoProxy(() => client);
  const enc = ['-r', String(FPS), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast'];
  try {
    const segs = [];
    let skipped = 0;
    for (let i = 0; i < items.length; i++) {
      signal?.throwIfAborted();
      const it = items[i], seg = path.join(tmp, `s${i}.mp4`);
      let len = it.v ? Math.min(5, Math.max(FADE * 2 + 0.4, it.d || 4)) : 3.6;
      // tpad: krótszy klip niż zapowiadany nie skraca segmentu
      const cut = (id, start, sec) => run(ffmpeg, ['-ss', start.toFixed(2), '-i', proxy.url(id), '-t', String(sec), '-an', '-filter_complex',
        `[0:v:0]${frameFilter(it.r, W, H)},fps=${FPS},tpad=stop_mode=clone:stop_duration=${sec}[v]`, '-map', '[v]', '-crf', '17', ...enc, seg], signal);
      const clip = async (id, start, sec) => {
        const empty = async () => (await fsp.stat(seg)).size < 1500; // plik bez ani jednej klatki
        await cut(id, start, sec);
        if (start > 0 && await empty()) await cut(id, 0, sec); // np. TS z rzadkimi klatkami kluczowymi
        if (await empty()) throw new Error('film bez czytelnego obrazu');
      };
      const gif = async (id, sec) => {
        const buf = await anim(id), png = buf[0] === 0x89, src = path.join(tmp, `g${i}`);
        if (!png && buf.toString('latin1', 0, 3) !== 'GIF') throw new Error('nieobsługiwana animacja');
        await fsp.writeFile(src, buf);
        await run(ffmpeg, ['-f', png ? 'apng' : 'gif', '-ignore_loop', '0', '-i', src, '-t', String(sec), '-an', '-filter_complex', `[0:v:0]fps=${FPS},${frameFilter(it.r, W, H)}[v]`, '-map', '[v]', '-crf', '17', ...enc, seg], signal);
        await fsp.rm(src);
      };
      try {
        // Gdy ruchu z Live Photo nie da się odczytać, zostaje samo zdjęcie.
        const moving = !it.v && it.m && await clip(it.m, 0, LIVE).then(() => true, (e) => { signal?.throwIfAborted(); console.error('Bez ruchu', it.id, e.message); return false; });
        // GIF i animowany PNG grają w pętli; pozostałe animacje zostają nieruchome.
        const loop = !it.v && !moving && it.g && await gif(it.id, len).then(() => true, (e) => { signal?.throwIfAborted(); console.error('Bez animacji', it.id, e.message); return false; });
        if (loop) { /* gotowe */ }
        else if (moving) len = LIVE;
        else if (it.v) await clip(it.id, Math.max(0, Math.min((it.d || 0) * 0.25, (it.d || 0) - len)), len);
        else {
          const src = path.join(tmp, `p${i}`), big = path.join(tmp, `c${i}.png`);
          await fsp.writeFile(src, await still(it.id));
          await run(ffmpeg, ['-i', src, '-filter_complex', `[0:v]${frameFilter(it.r, W * 2, H * 2)}[v]`, '-map', '[v]', '-frames:v', '1', '-update', '1', big], signal);
          const n = Math.round(len * FPS), z = i % 2 ? `1.10-0.10*on/${n}` : `1+0.10*on/${n}`;
          await run(ffmpeg, ['-i', big, '-vf', `zoompan=z='${z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*0.4':d=${n}:s=${W}x${H}:fps=${FPS}`,
            '-crf', '17', ...enc, seg], signal);
          await Promise.all([fsp.rm(src), fsp.rm(big)]);
        }
        segs.push({ file: seg, len });
      } catch (e) {
        if (signal?.aborted || e.code === 'offline' || e.code === 'auth') throw e;
        skipped++; // jedno uszkodzone zdjęcie nie psuje całego filmu
        console.error('Pominięto', it.id, e.message);
      }
      onProgress((i + 1) / items.length * 0.7);
    }
    if (!segs.length) throw new Error('Żadnego z wybranych zdjęć nie udało się użyć.');

    const args = [];
    for (const s of segs) args.push('-i', s.file);
    const f = [];
    let last = '0:v', total = segs[0].len;
    for (let i = 1; i < segs.length; i++) {
      f.push(`[${last}][${i}:v]xfade=transition=fade:duration=${FADE}:offset=${(total - FADE).toFixed(3)}[x${i}]`);
      last = `x${i}`; total += segs[i].len - FADE;
    }
    let idx = segs.length;
    if (title) {
      const png = path.join(tmp, 'title.png');
      await fsp.writeFile(png, title);
      args.push('-loop', '1', '-t', '3.4', '-i', png);
      f.push(`[${idx}:v]scale=${W}:${H},format=rgba,fade=t=in:st=0.3:d=0.5:alpha=1,fade=t=out:st=2.6:d=0.7:alpha=1[ti]`, `[${last}][ti]overlay=eof_action=pass[tt]`);
      last = 'tt'; idx++;
    }
    f.push(`[${last}]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 1).toFixed(3)}:d=1,format=yuv420p[v]`);
    if (music) {
      args.push('-stream_loop', '-1', '-i', music);
      f.push(`[${idx}:a:0]afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, total - 2.5).toFixed(3)}:d=2.5[au]`);
    }
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const part = path.join(tmp, 'out.mp4');
    await run(ffmpeg, [...args, '-filter_complex', f.join(';'), '-map', '[v]', ...(music ? ['-map', '[au]', '-c:a', 'aac', '-b:a', '192k'] : []),
      '-t', total.toFixed(3), '-crf', '20', '-movflags', '+faststart', ...enc, part], signal, (t) => onProgress(0.7 + 0.3 * Math.min(1, t / total)));
    await fsp.copyFile(part, out);
    onProgress(1);
    return { out, skipped, seconds: total };
  } finally {
    proxy.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
module.exports = { makeMovie, videoProxy, SIZES };
