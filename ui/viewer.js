import { h, api, thumb, preview, motion, face, fail } from './dom.js';
import { fmt, cap, countryPl, cityPl, nameOf } from './lib.js';

const media = (a) => `/m/video/${a.id}`;
function idle(root) {
  let t;
  const wake = () => { root.classList.remove('idle'); clearTimeout(t); t = setTimeout(() => root.classList.add('idle'), 2600); };
  root.addEventListener('pointermove', wake); root.addEventListener('keydown', wake); wake();
  return () => clearTimeout(t);
}

export function openViewer(items, start, { person, download, place, close }) {
  let i = start, zoom = 1, seq = 0;
  const back = document.activeElement;
  // Live Photo: ruch z dźwiękiem po najechaniu na znaczek, kliknięciu w niego albo przytrzymaniu zdjęcia.
  let clip = null, loading, hold, held = false;
  const live = h('button', { class: 'btn live-btn', hidden: true, title: 'Najedź tutaj albo przytrzymaj zdjęcie', onpointerenter: (e) => { if (e.pointerType === 'mouse') play(); }, onpointerleave: () => still(), onclick: () => play() }, h('span', { class: 'live' }), 'Live');
  function loadClip() {
    clearTimeout(loading);
    if (clip || !items[i].m) return clip;
    const v = clip = h('video', { class: 'motion', src: motion(items[i].m), preload: 'auto', onplaying: () => v.classList.add('on'), onended: still, onerror: () => { if (clip !== v) return; still(); live.disabled = true; live.lastChild.textContent = 'Nie udało się wczytać ruchu'; } });
    stage.append(v);
    return v;
  }
  function dropClip() { clearTimeout(loading); clearTimeout(hold); held = false; if (clip) { const v = clip; clip = null; v.pause(); v.removeAttribute('src'); v.load(); v.remove(); } }
  function play() { if (live.disabled) return; const v = loadClip(); if (!v) return; setZoom(1); v.currentTime = 0; v.play().catch(() => {}); }
  function still() { held = false; clearTimeout(hold); if (clip) { clip.pause(); clip.classList.remove('on'); } }
  const release = () => { clearTimeout(hold); if (held) still(); };
  const stage = h('div', { class: 'stage' }), info = h('div', { class: 'grow' }), chips = h('div', { class: 'faces' });
  const prev = h('button', { class: 'side-btn', style: { left: '12px' }, 'aria-label': 'Poprzednie', onclick: () => go(-1) }, '‹');
  const next = h('button', { class: 'side-btn', style: { right: '12px' }, 'aria-label': 'Następne', onclick: () => go(1) }, '›');
  const root = h('div', { class: 'full', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Podgląd', tabIndex: -1 },
    stage, h('div', { class: 'chrome', style: { top: 0 } }, info,
      h('button', { class: 'btn', onclick: () => place(items[i], show) }, 'Ustaw miejsce'),
      h('button', { class: 'btn', onclick: () => download([items[i].id]) }, 'Pobierz oryginał'),
      h('button', { class: 'btn', onclick: end }, 'Zamknij')), prev, next, chips, live);
  const stopIdle = idle(root);

  function show() {
    const a = items[i], me = ++seq;
    zoom = 1; dropClip();
    live.hidden = !a.m; live.disabled = false; live.lastChild.textContent = 'Live';
    root.classList.toggle('no-video', !a.v);
    if (a.v) {
      stage.replaceChildren(h('video', { src: media(a), poster: preview(a.id), controls: true, autoplay: true, onerror: () => { if (me === seq) info.append(h('span', {}, 'Nie udało się wczytać filmu.')); } }));
    } else {
      const img = h('img', { src: thumb(a.id), alt: '', draggable: false });
      stage.replaceChildren(img);
      const big = new Image();
      big.onload = () => { if (me === seq) img.src = big.src; };
      big.src = preview(a.id);
      if (a.m) loading = setTimeout(loadClip, 300); // szybkie przewijanie nie ściąga każdego klipu
      for (const n of [i + 1, i - 1]) if (items[n] && !items[n].v) new Image().src = preview(items[n].id);
    }
    info.replaceChildren(h('b', {}, cap(fmt(a.t, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))),
      [fmt(a.t, { hour: '2-digit', minute: '2-digit' }), a.c && cityPl(a.c, a.k), a.k && countryPl(a.k)].filter(Boolean).join(' · '));
    prev.hidden = i === 0; next.hidden = i === items.length - 1;
    chips.replaceChildren();
    api('faces', 'inAsset', a.id).then((l) => { if (me === seq) chips.replaceChildren(...l.map((f) => person.chip(f)).filter(Boolean).map((p) => h('button', { onclick: () => { end(); person.open(p.id); } }, h('img', { src: face(p.face), alt: '' }), nameOf(p) || 'Bez imienia'))); }, () => {});
  }
  const go = (d) => { if (items[i + d]) { i += d; show(); } };
  function setZoom(z, x = innerWidth / 2, y = innerHeight / 2) {
    const img = stage.querySelector('img');
    if (!img) return;
    zoom = Math.max(1, Math.min(6, z));
    img.style.transformOrigin = `${x}px ${y}px`; img.style.transform = zoom > 1 ? `scale(${zoom})` : '';
  }
  stage.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY); }, { passive: false });
  stage.addEventListener('pointermove', (e) => { const img = stage.querySelector('img'); if (zoom > 1 && img) img.style.transformOrigin = `${e.clientX}px ${e.clientY}px`; });
  stage.addEventListener('dblclick', (e) => setZoom(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY));
  stage.addEventListener('pointerdown', (e) => { if (e.button === 0 && items[i].m && zoom === 1) hold = setTimeout(() => { held = true; play(); }, 220); });
  window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release);
  function onKey(e) {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); else return;
    e.preventDefault(); e.stopPropagation();
  }
  function end() { document.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); dropClip(); stopIdle(); root.remove(); close?.(i); if (document.activeElement === document.body) back?.focus?.({ preventScroll: true }); }
  document.addEventListener('keydown', onKey, true);
  document.body.append(root); root.focus(); show();
}

// Wspomnienie odtwarzane na pełnym ekranie: przenikanie, powolny najazd, podpis i muzyka.
export function openPlayer(mem, { music, actions }) {
  const items = mem.items;
  let i = -1, timer, paused = false, began = 0, left = 0, len = 0, anims = [], raf, alive = true;
  const back = document.activeElement;
  const stage = h('div', { class: 'stage' }), segs = h('div', { class: 'segs' }, items.map(() => h('i')));
  const caption = h('div', { class: 'caption' }, h('b', {}, mem.title), h('span', {}, mem.sub));
  const toggle = h('button', { class: 'btn', onclick: () => pause(!paused) }, 'Pauza');
  const audio = music ? h('audio', { src: '/m/music?' + encodeURIComponent(music), loop: true, volume: 0.8 }) : null;
  const root = h('div', { class: 'full player', role: 'dialog', 'aria-modal': 'true', 'aria-label': mem.title, tabIndex: -1 }, stage, segs, caption,
    h('div', { class: 'chrome' }, h('div', { class: 'grow' }), toggle, ...actions.map(([l, fn]) => h('button', { class: 'btn', onclick: () => { end(); fn(); } }, l)), h('button', { class: 'btn', onclick: end }, 'Zamknij')),
    h('button', { class: 'side-btn', style: { left: '12px' }, 'aria-label': 'Poprzednie', onclick: () => go(i - 1) }, '‹'),
    h('button', { class: 'side-btn', style: { right: '12px' }, 'aria-label': 'Następne', onclick: () => go(i + 1) }, '›'));
  const stopIdle = idle(root);

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = async (a) => (a.m && !calm && await load(a, true)) || load(a, false);
  const load = (a, live) => new Promise((ok) => {
    const moving = a.v || live;
    const el = live ? h('video', { src: motion(a.m), poster: preview(a.id), muted: true, preload: 'auto' }) : a.v ? h('video', { src: media(a), poster: preview(a.id), muted: true, preload: 'auto' }) : h('img', { src: preview(a.id), alt: '' });
    // Pion na poziomym ekranie pokazujemy w całości na rozmytym tle, zamiast ucinać ludziom głowy.
    const fit = (a.r < 1) !== (innerWidth < innerHeight) && Math.abs(Math.log(a.r / (innerWidth / innerHeight))) > 0.5;
    const box = fit ? h('div', { class: 'fit' }, h('img', { class: 'blur', src: thumb(a.id), alt: '' }), el) : el;
    const t = setTimeout(() => ok(box), 6000), done = (e) => { clearTimeout(t); ok(e); };
    el.addEventListener(moving ? 'canplay' : 'load', () => done(box), { once: true });
    el.addEventListener('error', () => done(null), { once: true });
  });
  const video = (e) => (e?.tagName === 'VIDEO' ? e : e?.querySelector('video'));
  let queued = null, token = 0;
  async function go(n, dir = n < i ? -1 : 1) {
    if (n < 0) n = 0;
    if (n >= items.length) return end();
    const me = ++token;
    clearTimeout(timer);
    const el = await (queued?.n === n ? queued.p : ready(items[n]));
    if (me !== token || !alive) return;
    if (!el) { i = n; return go(n + dir, dir); }
    i = n;
    queued = items[n + 1] ? { n: n + 1, p: ready(items[n + 1]) } : null;
    const a = items[n], old = [...stage.children];
    const clip = video(el), live = clip && !a.v;
    len = a.v ? Math.min(6, Math.max(2, a.d)) * 1000 : live ? Math.min(4, Math.max(2.5, clip.duration || 3)) * 1000 : n === 0 ? 5000 : 4200;
    stage.append(el);
    const z = n % 2 ? [1.1, 1] : [1, 1.1], still = calm || clip;
    anims = [el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 800, fill: 'both' })];
    if (!still) anims.push(el.animate([{ transform: `scale(${z[0]})` }, { transform: `scale(${z[1]})` }], { duration: len + 900, fill: 'both' }));
    setTimeout(() => old.forEach((o) => { video(o)?.pause(); o.remove(); }), 850);
    if (clip) { if (a.v && a.d > 12) clip.currentTime = a.d * 0.25; clip.play().catch(() => {}); }
    caption.style.opacity = n === 0 ? 1 : 0;
    began = performance.now(); left = len;
    if (paused) { anims.forEach((x) => x.pause()); video(el)?.pause(); } else timer = setTimeout(() => go(i + 1), len);
  }
  function tick() {
    const p = i < 0 ? 0 : 1 - (paused ? left : left - (performance.now() - began)) / (len || 1);
    [...segs.children].forEach((s, k) => s.style.setProperty('--p', k < i ? '100%' : k === i ? Math.min(100, p * 100) + '%' : '0%'));
    raf = requestAnimationFrame(tick);
  }
  function pause(v) {
    if (v === paused) return;
    paused = v; toggle.textContent = v ? 'Odtwarzaj' : 'Pauza';
    const el = video(stage.lastElementChild);
    if (v) { clearTimeout(timer); left -= performance.now() - began; anims.forEach((a) => a.pause()); el?.pause(); audio?.pause(); }
    else { began = performance.now(); anims.forEach((a) => a.play()); el?.play().catch(() => {}); audio?.play().catch(() => {}); timer = setTimeout(() => go(i + 1), Math.max(200, left)); }
  }
  function onKey(e) {
    if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === ' ' && e.target.tagName !== 'BUTTON') pause(!paused); else return;
    e.preventDefault(); e.stopPropagation();
  }
  function end() {
    if (!alive) return;
    alive = false; clearTimeout(timer); cancelAnimationFrame(raf); stopIdle(); audio?.pause();
    document.removeEventListener('keydown', onKey, true); root.remove(); back?.focus?.({ preventScroll: true });
  }
  document.addEventListener('keydown', onKey, true);
  document.body.append(root); root.focus();
  audio?.play().catch(fail);
  go(0); tick();
}
