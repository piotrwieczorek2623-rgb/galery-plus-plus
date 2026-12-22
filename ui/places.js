import { h, api, thumb, toast, fail, dialog } from './dom.js';
import { countryPl, countryEn, cityPl, findCities, plain, dateRange, photosN, plural } from './lib.js';

// Kraj zapisujemy tak, jak już występuje w bibliotece, żeby nie powstały dwa „Włochy”.
function countryFor(cc, assets) {
  const pl = countryPl(countryEn(cc));
  return assets.find((a) => a.k && countryPl(a.k) === pl)?.k || countryEn(cc);
}

/* ---------- „Ustaw miejsce” ---------- */
export function placeDialog(items, assets, save, start = '') {
  const known = new Map();
  for (const a of assets) if (a.c) known.set(a.c + '|' + (a.k || ''), { c: a.c, k: a.k || '' });
  const list = h('div', { class: 'choices', role: 'listbox' }), input = h('input', { class: 'field', placeholder: 'np. Mediolan', value: start, 'aria-label': 'Miejsce', oninput: () => draw(), onkeydown: (e) => {
    if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('button')?.focus(); }
  } });
  const choose = async (p) => {
    try {
      await save(items.map((a) => [a.id, p]));
      d.close();
      toast(p ? `${cityPl(p.c, p.k)}: ustawione dla ${items.length === 1 ? 'jednego zdjęcia' : photosN(items.length).replace('zdjęcia', 'zdjęć')}.` : 'Przywrócone miejsce z Immicha.');
    } catch (e) { fail(e); }
  };
  const option = (p, note) => h('button', { type: 'button', role: 'option', onclick: () => choose(p) }, h('span', {}, cityPl(p.c, p.k)), h('small', { class: 'dim' }, note ?? countryPl(p.k)));
  function draw() {
    const q = input.value.trim(), w = plain(q), out = new Map();
    for (const p of known.values()) if (!w || [p.c, cityPl(p.c, p.k)].some((x) => plain(x).startsWith(w))) out.set(p.c + '|' + countryPl(p.k), option(p));
    for (const c of findCities(q)) { const k = countryFor(c.cc, assets), key = c.n + '|' + countryPl(k); if (!out.has(key)) out.set(key, option({ c: c.n, k })); }
    const rows = [...out.values()].slice(0, 8);
    if (q && ![...out.keys()].some((k) => { const [c, l] = k.split('|'); return plain(c) === w || plain(cityPl(c, l)) === w; })) rows.push(option({ c: q, k: '' }, 'własna nazwa'));
    list.replaceChildren(...rows);
  }
  list.addEventListener('keydown', (e) => { const n = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key]; if (n) { e.preventDefault(); (document.activeElement[n] || input).focus(); } });
  const own = items.some((a) => a.c0 !== a.c);
  const d = dialog('', h('div', { class: 'stack' }, h('h2', {}, 'Ustaw miejsce'), h('p', { class: 'dim' }, `${items.length === 1 ? 'Jedno zdjęcie lub film' : 'Zaznaczone: ' + items.length}. Miejsce zapisze się w galerii na tym komputerze, nie w Immichu.`), input, list,
    h('div', { class: 'end' }, own ? h('button', { class: 'btn', onclick: () => choose(null) }, 'Przywróć z Immicha') : null, h('button', { class: 'btn', onclick: () => d.close() }, 'Anuluj'))));
  draw(); input.focus();
}

/* ---------- „Skanuj miejsca” ---------- */
// Podpowiedź bardzo pomaga: wśród setek miast model częściej się waha, niż myli.
export function hintBox(hints) {
  const chips = h('span', { class: 'row' }), list = h('div', { class: 'row' });
  const input = h('input', { class: 'field', placeholder: 'np. Mediolan', 'aria-label': 'Miasta, w których byłeś', oninput: () => draw(), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); } } });
  let cities = [];
  api('placeCities').then((l) => { cities = l.map(([n, pl, cc]) => ({ n, cc, name: pl || n })); }, console.error);
  function draw() {
    chips.replaceChildren(...hints.map((x) => h('button', { type: 'button', class: 'chip', 'aria-label': `Usuń: ${x.name}`, onclick: () => { hints.splice(hints.indexOf(x), 1); draw(); } }, x.name + ' ×')));
    const w = plain(input.value.trim());
    const hit = w.length < 2 ? [] : cities.filter((c) => [c.name, c.n].some((x) => plain(x).startsWith(w)) && !hints.some((x) => x.n === c.n && x.cc === c.cc)).slice(0, 5);
    list.replaceChildren(...hit.map((c) => h('button', { type: 'button', class: 'btn', onclick: () => { hints.push(c); input.value = ''; draw(); input.focus(); } }, c.name)), w.length > 2 && !hit.length && cities.length ? h('small', { class: 'dim' }, 'Tego miasta nie umiem rozpoznać po obrazie.') : '');
  }
  draw();
  return h('div', { class: 'hints' }, h('span', { class: 'dim' }, 'Wiesz, gdzie byłeś? Podaj miasta, a skan będzie ich szukał uważniej.'), h('div', { class: 'row' }, chips, input, list));
}

let bar = null;
export function progress(s) {
  if (!bar?.isConnected) return;
  bar.text.textContent = { paths: 'Czytam nazwy folderów…', images: `Oglądam zdjęcia: ${s.done.toLocaleString('pl-PL')} z ${s.total.toLocaleString('pl-PL')}`, match: 'Dopasowuję miejsca…' }[s.stage];
  bar.fill.style.width = (s.total ? s.done / s.total * 100 : 0) + '%';
}
const LEVEL = { sure: 'Pewne', likely: 'Prawdopodobne', guess: 'Zgaduję' };
function reason(g) {
  const out = [], n = (x) => plural(x, 'element', 'elementy', 'elementów');
  if (g.why.near) out.push(`Z tych samych godzin co zdjęcia o znanym miejscu: ${n(g.why.near)}.`);
  if (g.why.day) out.push(`Z tych samych dni co zdjęcia o znanym miejscu: ${n(g.why.day)}.`);
  if (g.why.folder) out.push(`Nazwa folderu: ${g.folders.map((f) => `„${f}”`).join(', ')}.`);
  if (g.why.twin) out.push(`Wygląda jak inne Twoje zdjęcia stąd: ${n(g.why.twin)}.`);
  if (g.why.image) out.push(`Rozpoznane po obrazie: ${n(g.why.image)}${g.labels.length ? ` (${g.labels.join(', ')})` : ''}.${g.ids.length > g.why.image ? ' Reszta jest z tych samych dni.' : ''}`);
  return out.join(' ');
}

export function scanView(scan, ctx) {
  const box = h('div', { class: 'scroll' }), root = h('div', { class: 'view' }, box);
  if (scan.state === 'working') {
    bar = h('div', { class: 'empty' }); bar.text = h('p', {}); bar.fill = h('i');
    bar.append(bar.text, h('div', { class: 'bar wide' }, bar.fill), h('p', { class: 'dim' }, 'Możesz w tym czasie normalnie korzystać z galerii.'), h('button', { class: 'btn', onclick: ctx.stop }, 'Przerwij'));
    box.append(bar);
    queueMicrotask(() => progress(scan));
    return root;
  }
  const place = (g) => g.place || { c: g.city, k: g.k || (g.cc ? countryFor(g.cc, ctx.assets()) : '') };
  const chosen = (g) => g.ids.filter((id) => !g.off.includes(id) && ctx.byId.has(id));
  const finish = (gs) => { scan.groups = scan.groups.filter((g) => !gs.includes(g)); ctx.chrome(); draw(); };
  async function approve(gs) {
    const list = gs.flatMap((g) => chosen(g).map((id) => [id, place(g)]));
    if (!list.length) return toast('Nic nie jest zaznaczone.');
    try {
      const at = scan.groups.slice();
      await ctx.save(list); finish(gs);
      toast(`Zapisane: ${list.length}. Album znajdziesz w Miejscach.`, { time: 12000, actions: [['Cofnij', async (t) => { t.close(); try { await ctx.save(list.map(([id]) => [id, null])); scan.groups = at; if (root.isConnected) draw(); } catch (e) { fail(e); } }]] });
    } catch (e) { fail(e); }
  }
  async function reject(g) { try { await api('rejectPlace', g.ids, g.city); finish([g]); } catch (e) { fail(e); } }

  function group(g) {
    const items = g.ids.map((id) => ctx.byId.get(id)).filter(Boolean), p = place(g), ok = h('button', { class: 'btn main', onclick: () => approve([g]) });
    const label = () => { ok.textContent = `Zatwierdź (${chosen(g).length})`; all.textContent = chosen(g).length ? 'Odznacz wszystkie' : 'Zaznacz wszystkie'; };
    const tiles = h('div', { class: 'tiles' });
    const all = h('button', { class: 'link', onclick: () => { g.off = chosen(g).length ? [...g.ids] : []; for (const t of tiles.children) t.sync?.(); label(); } });
    const tile = (a, i) => {
      const flip = () => { g.off = g.off.includes(a.id) ? g.off.filter((x) => x !== a.id) : [...g.off, a.id]; t.sync(); label(); };
      const tick = h('button', { class: 'tick', 'aria-label': 'Należy do tego miejsca', onclick: flip }, '✓');
      const t = h('div', { class: 'cell tile' }, h('button', { class: 'pic', 'aria-label': 'Powiększ', onclick: () => ctx.look(items, i) }, h('img', { class: 'in', src: thumb(a.id), alt: '', loading: 'lazy' })), tick);
      t.sync = () => { const on = !g.off.includes(a.id); t.classList.toggle('sel', on); tick.setAttribute('aria-pressed', String(on)); };
      t.sync(); return t;
    };
    const more = (n) => { tiles.replaceChildren(...items.slice(0, n).map(tile)); if (items.length > n) tiles.append(h('button', { class: 'btn', onclick: () => more(n + 200) }, `Pokaż więcej (${items.length - n})`)); };
    more(24); label();
    return h('section', { class: 'found' }, h('div', { class: 'row' }, h('h2', {}, cityPl(p.c, p.k)), h('span', { class: 'level ' + g.level }, LEVEL[g.level]), h('span', { class: 'dim' }, [countryPl(p.k), items.length ? dateRange(g.first, g.last) : ''].filter(Boolean).join(' · '))),
      h('p', { class: 'dim' }, reason(g)), tiles,
      h('div', { class: 'row' }, ok, h('button', { class: 'btn', onclick: () => placeDialog(chosen(g).map((id) => ctx.byId.get(id)), ctx.assets(), async (l) => { await ctx.save(l); finish([g]); }) }, 'Inne miejsce'), h('button', { class: 'btn', onclick: () => reject(g) }, 'To nie tu'), all));
  }
  function draw() {
    const gs = scan.groups, sure = gs.filter((g) => g.level === 'sure');
    box.replaceChildren(...(gs.length ? [
      h('div', { class: 'row head' }, h('span', { class: 'dim grow' }, `Propozycje: ${gs.length}. Odznacz zdjęcia, które nie pasują.`), sure.length > 1 ? h('button', { class: 'btn', onclick: () => approve(sure) }, 'Zatwierdź wszystkie pewne') : null, h('button', { class: 'btn', onclick: ctx.again }, 'Skanuj ponownie')), hintBox(ctx.hints),
      ...gs.map(group)] : [h('div', { class: 'empty' }, h('p', {}, 'Nie mam więcej propozycji.'), h('p', { class: 'dim' }, 'Pozostałym zdjęciom możesz nadać miejsce sam: zaznacz je w Bibliotece i wybierz „Ustaw miejsce”. Potem warto zeskanować jeszcze raz, bo skan korzysta z miejsc, które już zna.'), hintBox(ctx.hints), h('button', { class: 'btn', onclick: ctx.again }, 'Skanuj ponownie'))]));
  }
  draw();
  return root;
}
