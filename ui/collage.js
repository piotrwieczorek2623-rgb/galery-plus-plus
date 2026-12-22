import { h, api, thumb, preview, toast, fail, dialog, loadImage } from './dom.js';
import { mosaic, heartCells, polaroids, rng, best } from './lib.js';

export const LAYOUTS = { mosaic: 'Mozaika', polaroid: 'Polaroidy', heart: 'Serce', booth: 'Fotobudka' };
const FORMATS = { '1:1': 'Kwadrat', '4:3': 'Poziomy', '3:4': 'Pionowy', '9:16': 'Na telefon' };
const BACK = ['#f6f1e7', '#ffffff', '#17171a', '#d9826a', '#5f7f78'];
const MAX = { mosaic: 16, polaroid: 14, heart: 40, booth: 8 };
const light = (c) => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 140; };

function cover(ctx, img, x, y, w, ht) {
  const s = Math.max(w / img.width, ht / img.height), sw = w / s, sh = ht / s;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) * (img.height > img.width ? 0.22 : 0.38), sw, sh, x, y, w, ht); // twarze są zwykle nad środkiem
}
export function pick(items, layout) {
  const photos = items.filter((a) => !a.v), l = photos.length ? photos : items;
  return l.length <= MAX[layout] ? l : best(l, MAX[layout], { videos: 0 });
}
export async function drawCollage(canvas, { items, layout, format = '1:1', back = BACK[0], title = '', seed = 1, big, width = 1000 }) {
  await document.fonts.load('700 40px Caveat', 'ąę Aa');
  const list = pick(items, layout);
  const imgs = (await Promise.all(list.map((a) => loadImage(big ? preview(a.id) : thumb(a.id)).catch(() => big ? loadImage(thumb(a.id)).catch(() => null) : null)))).filter(Boolean);
  if (!imgs.length) throw new Error('Nie udało się wczytać zdjęć do kolażu.');
  const [fw, fh] = format.split(':').map(Number), W = width, H = Math.round(width * fh / fw), rand = rng(seed), u = Math.sqrt(W * H) / 1000;
  const off = new OffscreenCanvas(W, H), ctx = off.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = back; ctx.fillRect(0, 0, W, H);
  const order = imgs.map((im) => [rand(), im]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), set = seed === 1 ? imgs : order;
  const m = 26 * u, foot = title ? 120 * u : 0, iw = W - 2 * m, ih = H - 2 * m - foot;
  if (layout === 'mosaic') {
    const g = 5 * u;
    mosaic(set.map((i) => i.width / i.height), iw, ih, rand).forEach((c, i) => cover(ctx, set[i], m + c.x + g, m + c.y + g, c.w - 2 * g, c.h - 2 * g));
  } else if (layout === 'heart') {
    const cell = Math.min(iw / 8, ih / 7), ox = (W - cell * 8) / 2, oy = m + (ih - cell * 7) / 2, g = 2.5 * u;
    heartCells().forEach((c, i) => cover(ctx, set[i % set.length], ox + c.x * cell + g, oy + c.y * cell + g, cell - 2 * g, cell - 2 * g));
  } else if (layout === 'polaroid') {
    const big = m * 0.6;
    for (const [i, p] of polaroids(set.length, W - 2 * big, ih + m, rand).entries()) {
      const s = p.size, b = s * 0.06;
      ctx.save(); ctx.translate(big + p.cx, big + p.cy); ctx.rotate(p.rot);
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18 * u; ctx.shadowOffsetY = 6 * u;
      ctx.fillStyle = '#fdfcf9'; ctx.fillRect(-s / 2, -s * 0.59, s, s * 1.18);
      ctx.shadowColor = 'transparent'; cover(ctx, set[i], -s / 2 + b, -s * 0.59 + b, s - 2 * b, s - 2 * b); ctx.restore();
    }
  } else {
    // Dwa paski po cztery kadry, jak z budki; w poziomie leżą.
    const wide = W > H, strips = 2, n = 4, L = wide ? iw : ih, T = wide ? ih : iw, sw = Math.min(T / strips * 0.94, L / n * 1.25), sl = Math.min(L, n * sw / 1.22), g = sw * 0.06;
    for (let k = 0; k < strips; k++) {
      ctx.save(); ctx.translate(W / 2, m + ih / 2); if (wide) ctx.rotate(-Math.PI / 2);
      ctx.translate((k - 0.5) * sw * 1.06, 0); ctx.rotate((k ? 1 : -1) * 0.018);
      ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 16 * u; ctx.fillStyle = light(back) ? '#1b1b1d' : '#fdfcf9'; ctx.fillRect(-sw / 2, -sl / 2, sw, sl); ctx.shadowColor = 'transparent';
      const ph = (sl - g * (n + 1)) / n, pw = sw - 2 * g;
      for (let j = 0; j < n; j++) {
        const im = set[(k * n + j) % set.length], x = -sw / 2 + g, y = -sl / 2 + g + j * (ph + g);
        if (!wide) cover(ctx, im, x, y, pw, ph);
        else { ctx.save(); ctx.translate(x + pw / 2, y + ph / 2); ctx.rotate(Math.PI / 2); cover(ctx, im, -ph / 2, -pw / 2, ph, pw); ctx.restore(); }
      }
      ctx.restore();
    }
  }
  if (title) {
    let f = 92 * u;
    ctx.font = `700 ${f}px Caveat`;
    f *= Math.min(1, (iw * 0.92) / ctx.measureText(title).width);
    ctx.font = `700 ${f}px Caveat`; ctx.fillStyle = light(back) ? '#26221d' : '#faf7f1'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(title, W / 2, H - m - foot / 2 + 8 * u);
  }
  canvas.width = W; canvas.height = H; canvas.getContext('2d').drawImage(off, 0, 0);
}

export function openStudio(items, title = '', layout = 'mosaic') {
  const o = { items, layout, format: '1:1', back: BACK[0], title, seed: 1 };
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Podgląd kolażu' }), info = h('p', { class: 'dim' });
  let n = 0;
  const redraw = async () => {
    const me = ++n, tmp = document.createElement('canvas');
    info.textContent = pick(items, o.layout).length < items.length ? `Wybrałem ${pick(items, o.layout).length} z ${items.length} zdjęć.` : '';
    try { await drawCollage(tmp, { ...o, width: 1100 }); if (me === n) { canvas.width = tmp.width; canvas.height = tmp.height; canvas.getContext('2d').drawImage(tmp, 0, 0); } } catch (e) { if (me === n) fail(e); }
  };
  const seg = (key, map) => { const el = h('div', { class: 'seg' }, Object.entries(map).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(o[key] === k), onclick: (e) => { o[key] = k; for (const b of el.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); redraw(); } }, l))); return el; };
  const sw = h('div', { class: 'sw' }, BACK.map((c, i) => h('button', { type: 'button', style: { background: c }, 'aria-label': 'Tło ' + (i + 1), 'aria-pressed': String(!i), onclick: (e) => { o.back = c; for (const b of sw.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); redraw(); } })));
  let t;
  const save = h('button', { class: 'btn main', onclick: async () => {
    save.disabled = true; save.textContent = 'Zapisuję…';
    try {
      const c = document.createElement('canvas');
      await drawCollage(c, { ...o, big: true, width: { '1:1': 3000, '4:3': 3600, '3:4': 2700, '9:16': 2160 }[o.format] });
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
      const file = await api('saveCollage', { data: new Uint8Array(await blob.arrayBuffer()), title: o.title });
      d.close();
      toast(`Kolaż zapisany w ${short(file)}`, { time: 12000, actions: [['Otwórz', () => api('openFile', file)], ['Pokaż w folderze', () => api('showFile', file)]] });
    } catch (e) { fail(e); save.disabled = false; save.textContent = 'Zapisz kolaż'; }
  } }, 'Zapisz kolaż');
  const d = dialog('studio', h('div', {}, h('div', { class: 'canvas' }, canvas), h('div', { class: 'opts' },
    h('h2', {}, 'Kolaż'), seg('layout', LAYOUTS), seg('format', FORMATS), sw,
    h('label', { class: 'f' }, 'Podpis', h('input', { class: 'field', value: title, maxLength: 60, oninput: (e) => { o.title = e.target.value.trim(); clearTimeout(t); t = setTimeout(redraw, 250); } })),
    h('button', { class: 'btn', onclick: () => { o.seed++; redraw(); } }, 'Wymieszaj zdjęcia'), info,
    h('div', { class: 'end' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Anuluj'), save))));
  redraw();
}

const short = (p) => p.split('/').slice(-3).join('/');

/* ---------- film ---------- */
async function titleCard(title, sub, format) {
  const [W, H] = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080] }[format];
  const c = new OffscreenCanvas(W, H), x = c.getContext('2d'), k = Math.min(W, H) / 1080;
  const g = x.createLinearGradient(0, H * 0.5, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  const font = (w, s) => `${w} ${s}px system-ui, Ubuntu, "Noto Sans", sans-serif`;
  let f = 118 * k; x.font = font(700, f); f *= Math.min(1, (W * 0.86) / x.measureText(title).width); x.font = font(700, f);
  x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 24 * k; x.fillText(title, W * 0.07, H * 0.86);
  x.font = font(400, 40 * k); if (sub) x.fillText(sub, W * 0.07, H * 0.86 + 62 * k);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
export const movie = { progress: null };
export function openMovieDialog(items, title, sub, state) {
  const list = items.length > 40 ? best(items, 40) : items;
  const fmtSel = h('select', { class: 'field' }, h('option', { value: '16:9' }, 'Poziomy (komputer, telewizor)'), h('option', { value: '9:16' }, 'Pionowy (telefon, stories)'), h('option', { value: '1:1' }, 'Kwadrat'));
  const name = h('input', { class: 'field', value: title, maxLength: 60 });
  const label = h('span', { class: 'grow' }), none = h('button', { type: 'button', class: 'btn', onclick: () => api('clearMusic').then(upd, fail) }, 'Bez muzyki');
  const upd = (s) => { state.music = s.music; label.textContent = s.music || 'Bez muzyki'; none.hidden = !s.music; };
  const secs = list.reduce((s, a) => s + (a.v ? Math.min(5, Math.max(2, a.d || 4)) : a.m ? 3 : 3.6) - 0.8, 0.8);
  const d = dialog('', h('form', { onsubmit: async (e) => {
    e.preventDefault(); d.close();
    const t = toast('Robię film…', { time: 0 }), stop = [['Przerwij', () => api('cancelMovie')]];
    movie.progress = (p) => t.set(`Robię film… ${Math.round(p * 100)}%`, { progress: p, actions: stop });
    movie.progress(0);
    try {
      const text = name.value.trim();
      const r = await api('makeMovie', { items: list, format: fmtSel.value, title: text, titlePng: text ? await titleCard(text, text === title ? sub : '', fmtSel.value) : null, useMusic: !!state.music }).finally(() => { movie.progress = null; });
      t.set(`Film zapisany w ${short(r.out)}` + (r.skipped ? `. Pominięte pliki, których nie dało się odczytać: ${r.skipped}.` : ''), { actions: [['Obejrzyj', () => api('openFile', r.out)], ['Pokaż w folderze', () => api('showFile', r.out)], ['Zamknij', (x) => x.close()]] });
    } catch (err) { t.close(); if (err.code === 'cancelled') toast('Przerwane, film nie powstał.'); else fail(err); }
  } }, h('h2', {}, 'Nowy film'),
    h('p', { class: 'dim' }, `${list.length < items.length ? `Najlepsze ${list.length} z ${items.length} ujęć` : `Ujęć: ${list.length}`}, około ${Math.round(secs)} sekund.`),
    h('label', { class: 'f' }, 'Tytuł', name), h('label', { class: 'f' }, 'Format', fmtSel),
    h('div', { class: 'f' }, h('span', { class: 'dim' }, 'Muzyka'), h('div', { class: 'row' }, label, h('button', { type: 'button', class: 'btn', onclick: () => api('pickMusic').then(upd, fail) }, 'Wybierz plik'), none)),
    h('div', { class: 'end' }, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Anuluj'), h('button', { class: 'btn main' }, 'Zrób film'))));
  upd(state);
}
