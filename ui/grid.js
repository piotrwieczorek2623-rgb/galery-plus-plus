import { h, thumb, anim, fmtDur } from './dom.js';
import { monthName, fmt } from './lib.js';
import { thumbHashToAverageRGBA } from './vendor/thumbhash.js';

const HEAD = 52, GAP = 3;
const colors = new Map();
function average(a) {
  if (!a.h) return '';
  let c = colors.get(a.h);
  if (!c) {
    try { const { r, g, b } = thumbHashToAverageRGBA(Uint8Array.from(atob(a.h), (x) => x.charCodeAt(0))); c = `rgb(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0})`; } catch { c = 'transparent'; }
    colors.set(a.h, c);
  }
  return c;
}

// Siatka rysuje tylko to, co widać, więc działa tak samo przy 500 i przy 100 000 zdjęć.
export class Grid {
  constructor({ size, open, onSelect, before }) {
    this.size = size; this.open = open; this.onSelect = onSelect;
    this.items = []; this.sections = []; this.cells = new Map(); this.heads = new Map(); this.selected = new Set();
    this.body = h('div', { class: 'grid', role: 'list' });
    this.scroll = h('div', { class: 'scroll', tabIndex: -1 }, before, this.body);
    this.before = before;
    this.years = h('div', { class: 'years', 'aria-label': 'Przejdź do roku' });
    this.el = h('div', { class: 'view has-years' }, this.scroll, this.years);
    this.scroll.addEventListener('scroll', () => { this.raf ??= requestAnimationFrame(() => { this.raf = null; this.draw(); }); }, { passive: true });
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.scroll); if (before) this.ro.observe(before);
    this.body.addEventListener('click', (e) => this.click(e));
    this.body.addEventListener('keydown', (e) => this.key(e));
  }
  destroy() { this.ro.disconnect(); if (this.raf) cancelAnimationFrame(this.raf); }
  setItems(items) {
    this.items = items;
    this.sections = [];
    let key = null, s;
    items.forEach((a, i) => { const d = new Date(a.t), k = d.getUTCFullYear() * 12 + d.getUTCMonth(); if (k !== key) { key = k; this.sections.push(s = { t: a.t, from: i, n: 0, year: d.getUTCFullYear() }); } s.n++; });
    for (const c of this.cells.values()) c.remove();
    for (const c of this.heads.values()) c.remove();
    this.cells.clear(); this.heads.clear();
    this.width = 0; this.layout();
  }
  setSize(s) { this.size = s; this.width = 0; this.layout(true); }
  layout(keep) {
    const w = this.body.clientWidth;
    if (!w) return;
    if (w !== this.width) {
      const anchor = keep || this.width ? this.topItem() : null;
      this.width = w;
      this.cols = Math.max(2, Math.round((w + GAP) / (this.size + GAP)));
      this.step = (w + GAP) / this.cols;
      let y = 0;
      for (const s of this.sections) { s.top = y; s.rows = Math.ceil(s.n / this.cols); y += HEAD + s.rows * this.step; }
      this.body.style.height = y + 'px';
      for (const [i, c] of this.cells) this.place(c, i);
      for (const [i, c] of this.heads) c.style.top = this.sections[i].top + 'px';
      if (anchor != null) this.scrollTo(anchor);
      this.drawYears(y);
    }
    this.draw();
  }
  offset() { return this.body.offsetTop; }
  sectionAt(y) { let lo = 0, hi = this.sections.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.sections[m].top <= y) lo = m; else hi = m - 1; } return lo; }
  topItem() {
    const y = this.scroll.scrollTop - this.offset();
    if (y <= 0 || !this.sections.length || this.step == null) return null;
    const s = this.sections[this.sectionAt(y)];
    return Math.min(s.from + s.n - 1, s.from + Math.max(0, Math.floor((y - s.top - HEAD) / this.step)) * this.cols);
  }
  pos(i) {
    let lo = 0, hi = this.sections.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.sections[m].from <= i) lo = m; else hi = m - 1; }
    const s = this.sections[lo], j = i - s.from;
    return { x: (j % this.cols) * this.step, y: s.top + HEAD + Math.floor(j / this.cols) * this.step };
  }
  scrollTo(i, center) { const { y } = this.pos(i); this.scroll.scrollTop = this.offset() + y - (center ? this.scroll.clientHeight / 2 - this.step / 2 : HEAD); }
  place(c, i) { const { x, y } = this.pos(i), d = this.step - GAP + 'px'; Object.assign(c.style, { left: x + 'px', top: y + 'px', width: d, height: d }); }
  draw() {
    if (!this.width) return;
    const H = this.scroll.clientHeight, y0 = this.scroll.scrollTop - this.offset() - H * 0.6, y1 = y0 + H * 2.2;
    const want = new Set(), heads = new Set();
    if (this.sections.length) for (let k = this.sectionAt(Math.max(0, y0)); k < this.sections.length && this.sections[k].top < y1; k++) {
      const s = this.sections[k];
      heads.add(k);
      const r0 = Math.max(0, Math.floor((y0 - s.top - HEAD) / this.step)), r1 = Math.min(s.rows, Math.ceil((y1 - s.top - HEAD) / this.step));
      for (let i = s.from + r0 * this.cols; i < Math.min(s.from + s.n, s.from + r1 * this.cols); i++) want.add(i);
    }
    const focus = document.activeElement;
    for (const [i, c] of this.cells) if (!want.has(i) && c !== focus) { c.querySelector('img').src = ''; c.remove(); this.cells.delete(i); }
    for (const [i, c] of this.heads) if (!heads.has(i)) { c.remove(); this.heads.delete(i); }
    for (const k of heads) if (!this.heads.has(k)) { const e = h('h2', { style: { top: this.sections[k].top + 'px', height: HEAD + 'px' } }, monthName(this.sections[k].t)); this.heads.set(k, e); this.body.append(e); }
    for (const i of want) if (!this.cells.has(i)) this.make(i);
  }
  make(i) {
    const a = this.items[i];
    const img = h('img', { alt: '', draggable: false, decoding: 'async', onload: () => img.classList.add('in'), onerror: () => { const src = img.getAttribute('src'); if (src) fetch(src).then((r) => { if (r.status !== 504) c.classList.add('bad'); }, () => {}); } /* 504: brak połączenia, a nie zły plik */ });
    const c = h('button', { class: 'cell' + (this.selected.has(a.id) ? ' sel' : ''), role: 'listitem', 'aria-label': `${a.v ? 'Film' : a.m ? 'Live Photo' : a.g ? 'GIF' : 'Zdjęcie'}, ${fmt(a.t, { day: 'numeric', month: 'long', year: 'numeric' })}`, style: { background: average(a) } },
      img, a.v ? h('span', { class: 'dur' }, fmtDur(a.d)) : null, a.m ? h('span', { class: 'live', title: 'Live Photo' }) : null, a.g ? h('span', { class: 'gif' }, 'GIF') : null, a.f ? h('span', { class: 'fav' }, '♥') : null, h('span', { class: 'tick', title: 'Zaznacz' }, '✓'));
    c.i = i; this.place(c, i);
    img.src = thumb(a.id);
    if (a.g) this.animate(c, a);
    this.cells.set(i, c); this.body.append(c);
    return c;
  }
  animate(c, a) { // rusza się pod kursorem, żeby siatka pełna GIF-ów nie obciążała sieci
    let t, run = null;
    c.addEventListener('pointerenter', () => { t = setTimeout(() => {
      run = h('img', { class: 'run', alt: '', draggable: false, onload: () => run?.classList.add('in'), onerror: () => { a.g = 0; c.querySelector('.gif')?.remove(); run?.remove(); run = null; } });
      run.src = anim(a.id); c.firstChild.after(run);
    }, 120); });
    c.addEventListener('pointerleave', () => { clearTimeout(t); run?.remove(); run = null; });
  }
  click(e) {
    const c = e.target.closest('.cell');
    if (!c) return;
    if (e.target.classList.contains('tick') || this.selected.size || e.ctrlKey || e.shiftKey) this.toggle(c.i, e.shiftKey);
    else this.open(this.items, c.i);
  }
  key(e) {
    const c = e.target.closest('.cell');
    if (!c) return;
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: this.cols, ArrowUp: -this.cols }[e.key];
    if (d) {
      e.preventDefault();
      const i = Math.max(0, Math.min(this.items.length - 1, c.i + d)), { y } = this.pos(i), top = this.scroll.scrollTop - this.offset();
      if (y < top || y + this.step > top + this.scroll.clientHeight) this.scrollTo(i, true);
      this.draw(); (this.cells.get(i) || this.make(i)).focus({ preventScroll: true });
    } else if (e.key === 'x' || (e.key === ' ' && this.selected.size)) { e.preventDefault(); this.toggle(c.i, e.shiftKey); }
  }
  toggle(i, range) {
    const on = !this.selected.has(this.items[i].id);
    const [a, b] = range && this.last != null ? [Math.min(i, this.last), Math.max(i, this.last)] : [i, i];
    for (let k = a; k <= b; k++) { const id = this.items[k].id; if (on || range) this.selected.add(id); else this.selected.delete(id); }
    this.last = i; this.mark();
  }
  selectAll() { for (const a of this.items) this.selected.add(a.id); this.mark(); }
  clear() { this.selected.clear(); this.last = null; this.mark(); }
  mark() {
    this.el.classList.toggle('selecting', this.selected.size > 0);
    for (const [i, c] of this.cells) c.classList.toggle('sel', this.selected.has(this.items[i].id));
    this.onSelect(this.items.filter((a) => this.selected.has(a.id)));
  }
  drawYears(total) {
    const out = [], H = this.years.clientHeight;
    let prev = null, last = -99;
    for (const s of this.sections) {
      if (s.year === prev) continue;
      prev = s.year;
      const y = (s.top / total) * H;
      if (y - last < 22) continue;
      last = y;
      out.push(h('button', { style: { top: Math.max(10, y) + 'px' }, onclick: () => { this.scroll.scrollTop = this.offset() + s.top; } }, String(s.year)));
    }
    this.years.replaceChildren(...(out.length > 1 ? out : []));
  }
}
