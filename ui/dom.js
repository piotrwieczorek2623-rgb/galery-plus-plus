export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? e.style.setProperty(p, x) : (e.style[p] = x);
    else if (k in e && k !== 'list' && !k.startsWith('aria')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}
export async function api(name, ...args) {
  const r = await window.api[name](...args);
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.ok;
}
export const thumb = (id) => `/m/thumb/${id}`;
export const preview = (id) => `/m/preview/${id}`;
export const motion = (id) => `/m/motion/${id}`;
export const anim = (id) => `/m/anim/${id}`;
export const played = (id, at = 0) => `/m/play/${id}?t=${at.toFixed(2)}`; // film zamieniony w locie na format, który okno odtworzy
export const face = (id) => `/m/face/${id}`;

export function toast(text, { actions = [], time = 6000 } = {}) {
  const p = h('p', {}, text), bar = h('i'), wrap = h('div', { class: 'bar', hidden: true }, bar), row = h('div', { class: 'row' });
  const el = h('div', { class: 'toast' }, p, wrap, row);
  const t = {
    close: () => el.remove(),
    set(text, { actions = [], time = 0, progress } = {}) {
      p.textContent = text;
      wrap.hidden = progress == null;
      if (progress != null) bar.style.width = progress * 100 + '%';
      row.hidden = !actions.length;
      if (actions !== t.last) row.replaceChildren(...actions.map(([label, fn]) => h('button', { class: 'btn', onclick: () => fn(t) }, label)));
      t.last = actions;
      clearTimeout(t.timer);
      if (time) t.timer = setTimeout(t.close, time);
    },
  };
  document.getElementById('toasts').append(el);
  t.set(text, { actions, time });
  return t;
}
export const fail = (e) => { if (e?.code !== 'cancelled') { console.error(e); toast(e.message || 'Coś poszło nie tak.'); } };

export function dialog(cls, ...kids) {
  const d = h('dialog', { class: cls }, ...kids);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}
export const fmtDur = (s) => { s = Math.round(s || 0); const m = Math.floor(s / 60), g = Math.floor(m / 60); return (g ? g + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
export const loadImage = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('Nie udało się wczytać zdjęcia.')); i.src = src; });
