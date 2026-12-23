import { h, api, thumb, preview, motion, anim, played, face, fail, fmtDur } from './dom.js';
import { fmt, cap, countryPl, cityPl, nameOf } from './lib.js';

const media = (a) => `/m/video/${a.id}`;
function idle(root) {
  let t;
  const wake = () => { root.classList.remove('idle'); clearTimeout(t); t = setTimeout(() => root.classList.add('idle'), 2600); };
  root.addEventListener('pointermove', wake); root.addEventListener('keydown', wake); wake();
  return () => clearTimeout(t);
}

export function openViewer(items, start, { person, copy, folder, place, remove, close }) {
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
      h('button', { class: 'btn', onclick: () => folder([items[i]]) }, 'Do folderu'),
      h('button', { class: 'btn', title: 'Zapisz oryginał w folderze na komputerze', onclick: () => copy([items[i]]) }, 'Przekopiuj do…'),
      h('button', { class: 'btn', title: 'Przenieś do kosza (Delete)', onclick: drop }, 'Usuń'),
      h('button', { class: 'btn', onclick: end }, 'Zamknij')), prev, next, chips, live);
  const stopIdle = idle(root);

  function show() {
    const a = items[i], me = ++seq;
    zoom = 1; dropClip(); dropVideo();
    live.hidden = !a.m; live.disabled = false; live.lastChild.textContent = 'Live';
    root.classList.toggle('no-video', !a.v);
    if (a.v) {
      showVideo(a, me);
    } else {
      const img = h('img', { src: thumb(a.id), alt: '', draggable: false });
      stage.replaceChildren(img);
      const big = new Image();
      let moving = false;
      const animate = () => { const g = new Image(); g.onload = () => { if (me === seq) { moving = true; img.src = g.src; } }; g.src = anim(a.id); };
      big.onload = () => { if (me === seq && !moving) img.src = big.src; };
      big.onerror = () => { if (me === seq && !moving) api('info', a.id).catch(() => ({ name: '' })).then((x) => { if (me === seq && !moving) stage.append(h('p', { class: 'cant' }, `Nie da się pokazać tego pliku${x.name ? ' (' + x.name + ')' : ''}. Możesz przekopiować oryginał na komputer.`)); }); };
      if (a.g) animate();
      // Starszy Immich nie mówi, że to animacja, więc sprawdzamy rodzaj pliku.
      else if (!a.m) api('info', a.id).then((x) => { if (me === seq && /gif|webp/.test(x.mime)) animate(); }, () => {});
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
  function showVideo(a, me) {
    let done = false;
    const v = h('video', { src: media(a), poster: preview(a.id), controls: true, autoplay: true });
    const swap = (at) => { if (me === seq && !done) { done = true; convert(a, me, at); } };
    v.addEventListener('error', () => swap(0));
    v.addEventListener('loadedmetadata', () => { if (!v.videoWidth) swap(0); }); // sam dźwięk: obraz w nieznanym formacie
    const quiet = () => { // jest obraz, ale okno nie zna formatu dźwięku
      if (v.currentTime < 1) return;
      v.removeEventListener('timeupdate', quiet);
      if (!v.webkitAudioDecodedByteCount) api('probe', a.id).then((p) => { if (p.silent) swap(v.currentTime); }, () => {});
    };
    v.addEventListener('timeupdate', quiet);
    stage.replaceChildren(v);
  }
  // Odtwarzacz dla filmów zamienianych w locie: strumień nie zna długości, więc pasek czasu robimy sami.
  async function convert(a, me, at) {
    const note = h('p', { class: 'cant' }, 'Przygotowuję film…');
    stage.replaceChildren(h('img', { src: preview(a.id), alt: '' }), note);
    let p;
    try { p = await api('probe', a.id); } catch (e) { if (me === seq) note.textContent = e.code === 'offline' ? e.message : 'Nie udało się odczytać tego filmu. Możesz przekopiować oryginał na komputer.'; return; }
    if (me !== seq) return;
    const total = p.duration || a.d || 0;
    let base = at, drag = false;
    const time = h('span', {}), bar = h('input', { type: 'range', min: 0, max: Math.max(total, 0.1), step: 0.1, value: at, 'aria-label': 'Czas', oninput: () => { drag = true; tick(); }, onchange: () => { drag = false; seek(+bar.value); } });
    const btn = h('button', { class: 'btn', onclick: () => toggle() }, 'Pauza'), mute = h('button', { class: 'btn', onclick: () => { v.muted = !v.muted; mute.textContent = v.muted ? 'Włącz dźwięk' : 'Wycisz'; } }, 'Wycisz');
    const v = h('video', { poster: preview(a.id), autoplay: true, onclick: () => toggle(), ontimeupdate: () => tick(), onplay: () => { btn.textContent = 'Pauza'; }, onpause: () => { btn.textContent = 'Odtwarzaj'; }, onplaying: () => note.remove(),
      onerror: () => { if (me === seq && v.getAttribute('src')) { note.textContent = 'Nie udało się odtworzyć tego filmu. Możesz przekopiować oryginał na komputer.'; stage.append(note); } } });
    const now = () => (drag ? +bar.value : Math.min(total || Infinity, base + v.currentTime));
    const tick = () => { if (!drag) bar.value = now(); time.textContent = `${fmtDur(now())} / ${fmtDur(total)}`; };
    const seek = (t) => { base = Math.min(t, Math.max(0, total - 0.3)); v.src = played(a.id, base); v.play().catch(() => {}); tick(); };
    const toggle = () => { if (v.ended) seek(0); else if (v.paused) v.play().catch(() => {}); else v.pause(); };
    stage.replaceChildren(v, note, h('div', { class: 'vbar' }, btn, bar, time, p.audio ? mute : null));
    seek(at);
  }
  // Zdjęcie źródła zamyka strumień, a z nim proces, który zamienia film.
  const dropVideo = () => stage.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
  async function drop() {
    const a = items[i];
    if (!await remove(a) || !root.isConnected) return;
    const k = items.indexOf(a), now = items[i];
    items = items.filter((x) => x !== a);
    if (!items.length) return end();
    i = now === a ? Math.min(k, items.length - 1) : items.indexOf(now); // w międzyczasie można było przejść dalej
    show();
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
    if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'Delete') drop(); else return;
    e.preventDefault(); e.stopPropagation();
  }
  function end() { document.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); dropClip(); dropVideo(); seq++; stopIdle(); root.remove(); close?.(items[i]); if (document.activeElement === document.body) back?.focus?.({ preventScroll: true }); }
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
  const load = async (a, live) => (await attempt(a, live)) || (a.v || a.g ? attempt(a, live, true) : null);
  const attempt = (a, live, second) => new Promise((ok) => {
    const moving = a.v || live;
    const el = live ? h('video', { src: motion(a.m), poster: preview(a.id), muted: true, preload: 'auto' }) : a.v ? h('video', { src: second ? played(a.id, a.d > 12 ? a.d * 0.25 : 0) : media(a), poster: preview(a.id), muted: true, preload: 'auto' }) : h('img', { src: a.g && !second && !calm ? anim(a.id) : preview(a.id), alt: '' });
    if (second) el.from = true; // strumień zaczyna się już we właściwym miejscu
    // Pion na poziomym ekranie pokazujemy w całości na rozmytym tle, zamiast ucinać ludziom głowy.
    const fit = (a.r < 1) !== (innerWidth < innerHeight) && Math.abs(Math.log(a.r / (innerWidth / innerHeight))) > 0.5;
    const box = fit ? h('div', { class: 'fit' }, h('img', { class: 'blur', src: thumb(a.id), alt: '' }), el) : el;
    const t = setTimeout(() => ok(box), 6000), done = (e) => { clearTimeout(t); ok(e); };
    el.addEventListener(moving ? 'canplay' : 'load', () => done(a.v && !second && !el.videoWidth ? null : box), { once: true });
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
    setTimeout(() => old.forEach((o) => { const x = video(o); if (x) { x.pause(); x.removeAttribute('src'); x.load(); } o.remove(); }), 850);
    if (clip) { if (a.v && a.d > 12 && !clip.from) clip.currentTime = a.d * 0.25; clip.play().catch(() => {}); }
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
    alive = false; stage.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); }); clearTimeout(timer); cancelAnimationFrame(raf); stopIdle(); audio?.pause();
    document.removeEventListener('keydown', onKey, true); root.remove(); back?.focus?.({ preventScroll: true });
  }
  document.addEventListener('keydown', onKey, true);
  document.body.append(root); root.focus();
  audio?.play().catch(fail);
  go(0); tick();
}
