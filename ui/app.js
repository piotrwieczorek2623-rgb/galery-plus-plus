import { h, api, thumb, preview, face, toast, fail, dialog } from './dom.js';
import { Grid } from './grid.js';
import { openViewer, openPlayer } from './viewer.js';
import { drawCollage, openStudio, openMovieDialog, movie, LAYOUTS } from './collage.js';
import * as L from './lib.js';
import { parseDates, Things, understand } from './search.js';
import * as F from './filters.js';
import { newFolder, pickFolder, copyDialog } from './folders.js';
import { placeDialog, scanView, hintBox, progress as scanProgress } from './places.js';

const S = { state: null, assets: [], byId: new Map(), people: [], gone: [], main: [], rest: [], memories: [], personal: [], view: ['library'], places: {}, folders: [], scan: null, hints: [], filters: {}, sets: new Map(), things: null, look: null, offline: false, faces: null, syncing: null };
const root = document.getElementById('app');
let ui = null, grid = null;

// Miejsca nadane tutaj mają pierwszeństwo przed tymi z Immicha.
const withPlaces = (l) => { for (const a of l) { if (!('c0' in a)) { a.c0 = a.c; a.k0 = a.k; } const p = S.places[a.id]; a.c = p ? p.c : a.c0; a.k = p ? p.k : a.k0; } return l; };
async function savePlaces(list) { // [[id, {c, k} | null]]
  await api('setPlaces', list);
  for (const [id, p] of list) if (p) S.places[id] = p; else delete S.places[id];
  setAssets(S.assets);
}
const setAssets = (l) => { S.assets = withPlaces(l); S.byId = new Map(l.map((a) => [a.id, a])); S.memStale = true; };
const pickIds = (ids) => ids.map((i) => S.byId.get(i)).filter(Boolean).sort((a, b) => b.t - a.t);
// Usunięci z Osób (show: gone) nie biorą udziału w niczym poza listą na dole zakładki, z której można ich przywrócić.
const setPeople = (l) => { S.gone = l.filter((p) => p.show === 'gone'); S.people = l.filter((p) => p.show !== 'gone'); Object.assign(S, L.splitPeople(S.people, S.state.minPhotos)); S.personalStale = true; };
const personById = (id) => S.people.find((p) => p.id === id) || S.gone.find((p) => p.id === id);

/* ---------- logowanie ---------- */
function login(msg = '') {
  ui = null; dropGrid();
  let byKey = false;
  const addr = h('input', { class: 'field', name: 'address', required: true, placeholder: 'np. 192.168.1.10', value: S.state.url, autofocus: true });
  const mail = h('input', { class: 'field', type: 'email', required: true, autocomplete: 'username' }), pass = h('input', { class: 'field', type: 'password', required: true });
  const key = h('input', { class: 'field', type: 'password' });
  const err = h('p', { class: 'err', role: 'alert' }, msg), go = h('button', { class: 'btn main' }, 'Połącz');
  const a = [h('label', { class: 'f' }, 'E-mail w Immichu', mail), h('label', { class: 'f' }, 'Hasło', pass)], b = h('label', { class: 'f', hidden: true }, 'Klucz API', key);
  const swap = h('button', { type: 'button', class: 'link', onclick: () => { byKey = !byKey; a.forEach((x) => { x.hidden = byKey; x.querySelector('input').required = !byKey; }); b.hidden = !byKey; key.required = byKey; swap.textContent = byKey ? 'Zaloguj się e-mailem i hasłem' : 'Mam klucz API'; } }, 'Mam klucz API');
  root.replaceChildren(h('div', { class: 'login' }, winBox(), h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; go.disabled = true; go.textContent = 'Łączę…';
    try {
      S.state = await api('connect', byKey ? { address: addr.value, apiKey: key.value } : { address: addr.value, email: mail.value, password: pass.value });
      S.places = await api('places'); S.folders = await api('folders'); setAssets([]); setPeople([]); start();
    } catch (x) { err.textContent = x.message; go.disabled = false; go.textContent = 'Połącz'; }
  } }, h('div', {}, h('h1', {}, 'Galeria++'), h('p', { class: 'dim' }, 'Połącz się ze swoim Immichem. Hasła nie zapisuję, a w Immichu niczego nie zmieniam. Do kosza trafia tylko to, co usuniesz.')),
    h('label', { class: 'f' }, 'Adres serwera', addr), a, b, err, h('div', { class: 'row' }, go, swap))));
}

/* ---------- szkielet ---------- */
// Pełny ekran nie ma paska okna, więc przyciski do niego są w apce.
const winBox = () => h('div', { class: 'win' }, h('button', { class: 'btn', title: 'Wyjdź z pełnego ekranu (F11)', 'aria-label': 'Wyjdź z pełnego ekranu', onclick: () => api('setFullScreen', false).catch(fail) }, '❐'), h('button', { class: 'btn', title: 'Zamknij galerię', 'aria-label': 'Zamknij galerię', onclick: () => api('quit').catch(fail) }, '✕'));
const fullscreen = (on) => document.body.classList.toggle('fs', on);
const NAV = [['library', 'Biblioteka'], ['memories', 'Wspomnienia'], ['people', 'Osoby'], ['places', 'Miejsca'], ['folders', 'Foldery'], ['favorites', 'Ulubione'], ['videos', 'Filmy'], ['live', 'Live Photos']];
function shell() {
  ui = { back: h('button', { class: 'btn back', hidden: true, onclick: () => goBack() }), nav: h('nav'), foot: h('div', { class: 'foot' }), title: h('h1'), sub: h('span', { class: 'dim' }), tools: h('div', { class: 'row' }), banner: h('div', { class: 'banner', hidden: true }), filters: h('div', { class: 'filters', id: 'filtry', hidden: true }), fbtn: h('button', { class: 'btn filter fbtn', hidden: true, 'aria-controls': 'filtry', onclick: () => { S.filtersOpen = !S.filtersOpen; drawFilters(); if (S.filtersOpen) loadFormats(); } }), view: h('div', { class: 'view' }) };
  ui.search = h('input', { class: 'field', type: 'search', placeholder: 'Kot, plaża, 2 lipca, Kraków…', 'aria-label': 'Szukaj', oninput: () => { clearTimeout(ui.st); ui.st = setTimeout(() => { const q = ui.search.value.trim(); if (q) open('search', q); else if (S.view[0] === 'search') open('library'); }, 250); } });
  ui.main = h('main', { class: 'main' }, h('header', { class: 'top' }, ui.back, h('div', { class: 'grow' }, ui.title, ui.sub), ui.tools, ui.fbtn, ui.search, winBox()), ui.banner, ui.filters, ui.view);
  root.replaceChildren(h('div', { class: 'shell' }, h('aside', { class: 'side' }, h('div', { class: 'brand' }, 'Galeria++'), ui.nav, ui.foot), ui.main));
}
const PARENT = { person: ['people', 'Osoby'], place: ['places', 'Miejsca'], folder: ['folders', 'Foldery'], scan: ['places', 'Miejsca'], items: ['memories', 'Wspomnienia'] };
const goBack = () => { const p = PARENT[S.view[0]]; if (p) open(p[0]); };
function chrome() {
  if (!ui) return;
  const n = { library: S.assets.length, people: S.main.length, folders: S.folders.length, favorites: S.assets.filter((a) => a.f).length, videos: S.assets.filter((a) => a.v).length, live: S.assets.filter((a) => a.m).length };
  const up = PARENT[S.view[0]], cur = up?.[0] || S.view[0];
  ui.back.hidden = !up; ui.back.textContent = up ? '‹ ' + up[1] : '';
  ui.nav.replaceChildren(...NAV.map(([k, l]) => h('button', { class: 'nav', 'aria-current': k === cur ? 'page' : null, onclick: () => { ui.search.value = ''; open(k); } }, l, n[k] ? h('span', { class: 'count' }, n[k].toLocaleString('pl-PL')) : null)));
  const f = S.faces, foot = [];
  if (S.syncing && S.syncing.total) foot.push(h('span', { class: 'dim' }, `Wczytuję bibliotekę: ${S.syncing.n.toLocaleString('pl-PL')} z ${S.syncing.total.toLocaleString('pl-PL')}`));
  const k = S.look, look = k && k.total && k.state !== 'done';
  if (look) {
    const pct = Math.floor(k.done / k.total * 100);
    foot.push(h('span', { class: 'dim' }, { working: `Sprawdzam, co jest na zdjęciach: ${pct}%`, paused: `Sprawdzanie zdjęć wstrzymane (${pct}%)`, offline: `Sprawdzanie zdjęć czeka na połączenie (${pct}%)`, error: 'Sprawdzanie zdjęć się zatrzymało' }[k.state]),
      h('div', { class: 'bar' }, h('i', { style: { width: pct + '%' } })),
      k.state === 'offline' ? null : h('button', { class: 'link', onclick: () => api('pauseFaces', k.state === 'working').then((s) => { S.state = s; }, fail) }, k.state === 'working' ? 'Wstrzymaj' : 'Wznów'));
  } else if (f && f.total && f.state !== 'done') {
    const pct = Math.floor(f.done / f.total * 100);
    foot.push(h('span', { class: 'dim' }, { working: `Rozpoznaję twarze: ${pct}%`, paused: `Rozpoznawanie twarzy wstrzymane (${pct}%)`, offline: `Rozpoznawanie twarzy czeka na połączenie (${pct}%)`, error: 'Rozpoznawanie twarzy się zatrzymało' }[f.state]),
      h('div', { class: 'bar' }, h('i', { style: { width: pct + '%' } })),
      f.state === 'offline' ? null : h('button', { class: 'link', onclick: () => api('pauseFaces', f.state === 'working').then((s) => { S.state = s; }, fail) }, f.state === 'working' ? 'Wstrzymaj' : 'Wznów'));
  }
  foot.push(h('button', { class: 'dim', disabled: !!S.syncing, title: 'Sprawdź, co zmieniło się w Immichu (F5)', onclick: refreshLibrary }, S.syncing ? 'Odświeżam…' : 'Odśwież'), h('button', { class: 'dim', onclick: settings }, 'Ustawienia'));
  ui.foot.replaceChildren(...foot.filter(Boolean));
  ui.banner.hidden = !S.offline;
  if (S.offline) ui.banner.replaceChildren(h('span', {}, S.assets.length ? 'Nie mam połączenia z Immichem, więc pokazuję to, co już znam. Sprawdź, czy VPN jest włączony.' : 'Nie mam połączenia z Immichem. Sprawdź, czy VPN jest włączony.'), h('button', { class: 'btn', onclick: sync }, 'Spróbuj teraz'));
}

/* ---------- widoki ---------- */
function dropGrid() { grid?.destroy(); grid = null; }
let viewSeq = 0;
function open(...view) { S.view = view; render(); }
// Filtry rozwijają się pod nagłówkiem po kliknięciu „Filtry”; każda zakładka pamięta swoje do zamknięcia apki.
let makeFilters = () => [];
function drawFilters() {
  const kids = makeFilters(), n = F.used(filtersNow()), open = !!S.filtersOpen;
  ui.filters.replaceChildren(...kids); ui.filters.hidden = !kids.length || !open;
  ui.fbtn.hidden = !kids.length; ui.fbtn.classList.toggle('on', n > 0); ui.fbtn.setAttribute('aria-expanded', String(open));
  ui.fbtn.textContent = `Filtry${n ? ` (${n})` : ''} ${open ? '▴' : '▾'}`;
}
// Formaty plików wczytujemy dopiero, gdy ktoś otworzy filtry; za pierwszym razem przy dużej bibliotece to chwilę trwa.
let loadingFormats = false;
async function loadFormats() {
  if (loadingFormats || S.syncing && !S.sets.has('ext')) return; // po wczytaniu biblioteki sync() zapyta sam
  if (S.sets.has('ext') && S.assets.every((a) => S.sets.get('ext').has(a.id))) return;
  loadingFormats = true; S.extError = false;
  try { S.sets.set('ext', new Map(Object.entries(await api('formats')).map(([id, x]) => [id, F.format(x)]))); } catch (e) { console.error(e); S.extError = true; }
  loadingFormats = false;
  if (!ui) return;
  if (filtersNow().ext) refresh(); else if (document.activeElement?.tagName !== 'SELECT') drawFilters();
}
const viewKey = () => (S.view[0] === 'search' ? 'search' : S.view.map((x) => (typeof x === 'object' ? x.id : x)).join(':'));
const filtersNow = () => S.filters[viewKey()] || {};
async function changeFilters(f) {
  const key = viewKey();
  try { await Promise.all([f.who && loadSet('p:' + f.who), f.see && loadSet('s:' + f.see)]); } catch (e) { return fail(e); }
  S.filters[key] = f;
  if (viewKey() === key) render();
}
async function loadSet(k) {
  const [kind, id] = k.split(':');
  S.sets.set(k, new Set(kind === 'p' ? await api('faces', 'assets', +id) : (await api('seen', [+id]))[0].sure));
}
function setView(el, title, sub = '', tools = [], filters = []) { makeFilters = typeof filters === 'function' ? filters : () => filters; drawFilters(); ui.title.textContent = title; ui.sub.textContent = sub; ui.tools.replaceChildren(...tools.filter(Boolean)); ui.view.replaceWith(el); ui.view = el; }

function showGrid(items, title, { sub = '', before, extra = [], empty, memory, tools = [] } = {}) {
  dropGrid();
  const all = items, f = filtersNow(), on = F.active(f);
  const filters = () => (!all.length ? [] : F.gridFilters(all, f, { people: S.main.filter((p) => L.nameOf(p) && !(S.view[0] === 'person' && p.id === S.view[1])), things: S.things, exts: S.sets.get('ext') || (S.extError ? 'Format: brak połączenia' : 'Format: sprawdzam…'), change: changeFilters }));
  if (on) {
    items = F.apply(all, f, S.sets);
    sub = [sub, `po filtrach: ${items.length.toLocaleString('pl-PL')}`].filter(Boolean).join(' · ');
    memory = items.length > 5 ? mem(title, items) : null;
    if (!items.length) { const el = h('div', { class: 'view' }, h('div', { class: 'empty' }, h('p', {}, 'Nic nie pasuje do wybranych filtrów.'), f.see && S.look && S.look.state !== 'done' ? h('p', { class: 'dim' }, notYet()) : null, h('button', { class: 'btn', onclick: () => changeFilters({}) }, 'Wyczyść filtry'))); return setView(el, title, sub, [], filters); }
  }
  if (!items.length && !before) return setView(h('div', { class: 'view' }, h('div', { class: 'empty' }, empty || 'Nic tu jeszcze nie ma.')), title, sub, tools);
  const range = h('input', { type: 'range', min: 80, max: 320, value: S.state.size, 'aria-label': 'Rozmiar miniatur', oninput: () => { S.state.size = +range.value; grid?.setSize(+range.value); }, onchange: () => api('setOption', 'size', range.value) });
  let bar = null;
  grid = new Grid({ size: S.state.size, before, open: view, onSelect: (sel) => {
    bar?.remove(); bar = null;
    if (!sel.length) return;
    const chron = [...sel].reverse();
    bar = h('div', { class: 'actions' }, h('span', {}, 'Zaznaczono: ' + sel.length), sel.length < items.length ? h('button', { class: 'btn', title: 'Ctrl+A', onclick: () => grid.selectAll() }, `Zaznacz wszystkie (${items.length.toLocaleString('pl-PL')})`) : null,
      h('button', { class: 'btn main', onclick: () => openStudio(chron, memory?.title || '') }, 'Kolaż'), h('button', { class: 'btn main', onclick: () => openMovieDialog(chron, memory?.title || '', '', S.state) }, 'Film'),
      h('button', { class: 'btn', onclick: () => setPlace(sel, () => { grid.clear(); render(); }) }, 'Ustaw miejsce'), h('button', { class: 'btn', onclick: () => toFolder(sel, () => grid.clear()) }, 'Do folderu'), h('button', { class: 'btn', title: 'Zapisz oryginały w folderze na komputerze', onclick: () => copy(sel) }, 'Przekopiuj do…'), h('button', { class: 'btn', title: 'Przenieś do kosza (Delete)', onclick: () => trash(sel) }, 'Usuń'), extra.map(([l, fn]) => h('button', { class: 'btn', onclick: () => fn(sel) }, l)),
      h('button', { class: 'btn', onclick: () => grid.clear() }, 'Anuluj'));
    grid.el.append(bar);
  } });
  grid.el.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); range.value = S.state.size = Math.max(80, Math.min(320, S.state.size + (e.deltaY < 0 ? 20 : -20))); grid.setSize(S.state.size); }, { passive: false });
  setView(grid.el, title, sub, [memory ? h('button', { class: 'btn main', onclick: () => play(memory) }, 'Odtwórz') : null, ...tools, range], filters);
  grid.setItems(items);
}
const count = (l) => L.plural(l.length, 'element', 'elementy', 'elementów');
function view(items, i) {
  const first = items[i];
  openViewer(items, i, { copy, folder: (l) => toFolder(l), remove: (a) => trash([a]), place: (a, done) => setPlace([a], () => { done(); chrome(); }), person: { chip: (f) => { const p = personById(f.person); return p && S.main.includes(p) ? p : null; }, open: (id) => open('person', id) }, close: (a) => { const j = grid && a && a !== first ? grid.items.findIndex((x) => x.id === a.id) : -1; if (j >= 0) grid.scrollTo(j, true); } });
}
// Usuwanie: zawsze do kosza Immicha, po pytaniu i z możliwością cofnięcia.
let trashing = false;
async function trash(items) {
  if (trashing || !items.length) return false;
  trashing = true;
  try {
    const t = await api('trashInfo');
    if (!t.on) { await confirmBox('Kosz w Immichu jest wyłączony, więc usunięte zdjęcia zniknęłyby od razu na dobre. Dlatego nic nie usuwam. Włącz kosz w Immichu: Administracja, Ustawienia, Kosz.', 'Rozumiem', null); return false; }
    const one = items.length === 1, what = one ? (items[0].v ? 'ten film' : 'to zdjęcie') : count(items);
    if (!await confirmBox(`Przenieść ${what} do kosza Immicha? ${one ? 'Zniknie' : 'Znikną'} też w Immichu na telefonie i w przeglądarce. ${t.days ? `Po ${L.plural(t.days, 'dniu', 'dniach', 'dniach')} Immich usunie ${one ? 'plik' : 'pliki'} z dysku na dobre.` : ''}`, 'Usuń')) return false;
    const ids = items.map((a) => a.id);
    let r;
    try { r = await api('trash', ids); } catch (e) {
      if (e.code !== 'forbidden') throw e;
      if (!await allowDelete()) return false;
      r = await api('trash', ids);
    }
    const gone = new Set(r.done), kept = items.filter((a) => gone.has(a.id));
    part = part.filter((a) => !gone.has(a.id));
    grid?.clear();
    setAssets(S.assets.filter((a) => !gone.has(a.id))); S.personalStale = true; redraw();
    toast(`W koszu: ${count(kept)}.${r.error ? ` Reszty nie udało się usunąć: ${r.error}` : ''}`, { time: 12000, actions: [['Cofnij', async (x) => {
      x.close();
      try {
        const b = new Set((await api('restore', r.done)).done), have = new Set(S.assets.map((a) => a.id));
        setAssets([...S.assets, ...kept.filter((a) => b.has(a.id) && !have.has(a.id))].sort((a, c) => c.t - a.t)); S.personalStale = true; redraw();
        toast(`Przywrócone: ${count([...b])}.`);
      } catch (e) { fail(e); }
    }]] });
    return true;
  } catch (e) {
    fail(e.code === 'forbidden' ? new Error('Immich dalej nie pozwala usuwać. Utwórz w Immichu klucz API ze wszystkimi uprawnieniami i podaj go tutaj.') : e);
    return false;
  } finally { trashing = false; }
}
// Klucz z wersji 0.5.0 i starszych pozwalał tylko czytać, więc przy pierwszym usuwaniu trzeba zalogować się jeszcze raz.
function allowDelete() {
  return new Promise((ok) => {
    let done = false;
    const mail = h('input', { class: 'field', type: 'email', autocomplete: 'username' }), pass = h('input', { class: 'field', type: 'password' }), key = h('input', { class: 'field', type: 'password' });
    const err = h('p', { class: 'err', role: 'alert' }), go = h('button', { class: 'btn main' }, 'Pozwól usuwać');
    const d = dialog('', h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; go.disabled = true;
      try { S.state = await api('connect', key.value ? { address: S.state.url, apiKey: key.value } : { address: S.state.url, email: mail.value, password: pass.value }); done = true; d.close(); } catch (x) { err.textContent = x.message; go.disabled = false; }
    } }, h('h2', {}, 'Pozwolenie na usuwanie'), h('p', {}, 'Do tej pory galeria mogła tylko oglądać zdjęcia. Zaloguj się do Immicha jeszcze raz, a dostanie też prawo do przenoszenia ich do kosza. Hasła nie zapisuję.'),
      h('label', { class: 'f' }, 'E-mail w Immichu', mail), h('label', { class: 'f' }, 'Hasło', pass), h('label', { class: 'f' }, 'Albo klucz API z prawem asset.delete', key), err,
      h('div', { class: 'end' }, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Anuluj'), go)));
    d.addEventListener('close', () => ok(done));
  });
}
const setPlace = (items, done) => placeDialog(items, S.assets, async (list) => { await savePlaces(list); done?.(); });
// Kopiowanie oryginałów do folderu na komputerze.
let copying = false;
async function copy(items) {
  if (copying) return toast('Jedno kopiowanie już trwa. Poczekaj, aż się skończy.');
  copying = true;
  let t;
  try {
    const dir = await copyDialog(count(items));
    if (!dir) return;
    const stop = [['Przerwij', () => api('cancelCopy').catch(fail)]], total = items.length;
    t = toast(`Kopiuję 0 z ${total}`, { time: 0, actions: stop });
    dl = (p) => t.set(`Kopiuję ${p.done} z ${p.total}`, { progress: p.done / p.total, actions: stop });
    const r = await api('copyTo', items.map((a) => a.id), dir).finally(() => { dl = () => {}; }); // spóźniony postęp nie może nadpisać wyniku
    const left = total - r.n - r.same - r.failed;
    const text = [r.stopped, r.n ? `Przekopiowane do ${dir}: ${r.n}.` : '', r.same ? `Już tam było: ${r.same}.` : '', r.failed ? `Nie udało się: ${r.failed}.` : '', r.stopped && left ? `Zostało: ${left}.` : ''].filter(Boolean).join(' ');
    t.set(text, { time: 12000, actions: r.n || r.same ? [['Otwórz folder', () => api('openDir', dir).catch(fail)]] : [] });
  } catch (e) { t?.close(); fail(e); } finally { copying = false; }
}
let dl = () => {};

function render() {
  if (!ui) return;
  chrome();
  const seq = ++viewSeq, [k, arg] = S.view, A = S.assets;
  if (k === 'library') return showGrid(A, 'Biblioteka', { sub: count(A), empty: S.offline ? 'Tu pojawią się zdjęcia, gdy uda się połączyć z Immichem.' : S.syncing ? 'Wczytuję zdjęcia…' : 'Immich nie ma jeszcze żadnych zdjęć na osi czasu.' });
  if (k === 'favorites') { const l = A.filter((a) => a.f); return showGrid(l, 'Ulubione', { sub: count(l), empty: 'Zdjęcia oznaczone serduszkiem w Immichu pokażą się tutaj.' }); }
  if (k === 'videos') { const l = A.filter((a) => a.v); return showGrid(l, 'Filmy', { sub: count(l), empty: 'W bibliotece nie ma filmów.' }); }
  if (k === 'live') { const l = A.filter((a) => a.m); return showGrid(l, 'Live Photos', { sub: count(l), empty: S.syncing ? 'Wczytuję zdjęcia…' : 'Nie ma tu jeszcze Live Photos. Immich rozpoznaje je, gdy ma oba pliki: zdjęcie i jego krótki film MOV.' }); }
  if (k === 'items') { const l = pickIds(arg.all.map((a) => a.id)); if (!l.length) return open('memories'); return showGrid(l, arg.title, { sub: `${arg.sub} · ${count(l)}`, memory: { ...arg, items: arg.items.filter((a) => S.byId.has(a.id)) } }); }
  if (k === 'places') return places();
  if (k === 'folders') return folders();
  if (k === 'folder') return folder(arg);
  if (k === 'scan') return scan();
  if (k === 'place') { const l = A.filter((a) => a.c === arg); if (!l.length) return open('places'); const title = L.cityPl(arg, l[0].k); return showGrid(l, title, { sub: count(l), memory: l.length > 5 ? mem(title, l) : null }); }
  if (k === 'search') return search(arg, seq);
  if (k === 'people') return people();
  if (k === 'person') return person(arg, seq);
  if (k === 'memories') return memories(seq);
}
function mem(title, l) { const s = [...l].sort((a, b) => a.t - b.t), items = L.best(s, 24); return { id: title, title, sub: L.dateRange(s[0].t, s.at(-1).t), items, all: s, cover: items[0] }; }
const play = (m) => openPlayer(m, { music: S.state.music, actions: [['Zapisz jako film', () => openMovieDialog(m.items, m.title, m.sub, S.state)], ['Kolaż', () => openStudio(m.items, m.title)], ['Wszystkie zdjęcia', () => open('items', m)]] });

/* wyszukiwanie: wszystko lokalnie */
const words = (...l) => l.flatMap((x) => L.plain(x).split(/[\s-]+/)).filter(Boolean);
const notYet = () => `Przejrzałem na razie ${Math.floor(S.look.done / Math.max(1, S.look.total) * 100)}% zdjęć, więc wyników może przybyć.`;
async function search(q, seq) {
  const date = parseDates(q, L.localNow()), where = new Map();
  for (const a of S.assets) if (a.c || a.k) { const key = a.c + '|' + a.k; if (!where.has(key)) where.set(key, { key, words: words(a.c, a.k, L.cityPl(a.c, a.k), L.countryPl(a.k || '')) }); }
  const found = understand(date.words, { things: S.things, people: S.people.filter((p) => L.nameOf(p)).map((p) => ({ id: p.id, words: words(L.nameOf(p)) })), places: [...where.values()] });
  let maybe = 0;
  const tests = await Promise.all(found.map(async (x) => {
    const [who, see] = await Promise.all([Promise.all(x.people.map((id) => api('faces', 'assets', id).catch(() => []))), x.things.length ? api('seen', x.things).catch((e) => { console.error(e); return []; }) : []]);
    const ids = new Set(who.flat()), sure = new Set(see.flatMap((r) => r.sure)), rest = new Set(see.flatMap((r) => r.maybe)), at = new Set(x.places);
    return (a, wide) => ids.has(a.id) || sure.has(a.id) || (wide && rest.has(a.id)) || at.has(a.c + '|' + a.k) || x.months.includes(new Date(a.t).getUTCMonth()) || (x.kind && !!a[x.kind]);
  }));
  if (seq !== viewSeq) return;
  const known = date.test || found.some((x) => !x.unknown), pick = (wide) => (known ? S.assets.filter((a) => (!date.test || date.test(a)) && tests.every((t) => t(a, wide))) : []);
  const sure = pick(false), seeing = found.filter((x) => x.things.length), more = seeing.length ? pick(true) : sure;
  maybe = more.length - sure.length;
  const l = S.wide ? more : sure;
  const parts = [date.text, seeing.length ? 'widać: ' + seeing.map((x) => x.name).join(', ') : '', count(l)].filter(Boolean);
  const tips = found.flatMap((x) => (x.suggest || []).map((s) => h('button', { class: 'chip soft', onclick: () => { ui.search.value = q.trim().replace(/\S+$/, s.name) + ' '; ui.search.focus(); open('search', ui.search.value.trim()); } }, s.name)));
  const unknown = found.filter((x) => x.unknown && !x.suggest?.length).map((x) => `„${q.split(/[\s,;]+/).find((o) => L.plain(o) === x.word) || x.word}”`);
  const notes = [tips.length ? h('div', { class: 'row tips' }, h('span', { class: 'dim' }, 'Szukasz tego?'), tips) : null, unknown.length ? h('p', { class: 'dim' }, `Nie znam ${unknown.length > 1 ? 'słów' : 'słowa'} ${unknown.join(', ')}. Spróbuj innego albo ogólniejszego słowa, na przykład „pies” zamiast rasy.`) : null,
    seeing.length && S.look && S.look.state !== 'done' ? h('p', { class: 'dim' }, notYet()) : null].filter(Boolean);
  const wide = maybe ? h('button', { class: 'btn filter' + (S.wide ? ' on' : ''), 'aria-pressed': String(!!S.wide), title: 'Dołącza zdjęcia, których algorytm nie jest pewien', onclick: () => { S.wide = !S.wide; render(); } }, S.wide ? 'Tylko pewne' : `Mniej pewne (+${maybe.toLocaleString('pl-PL')})`) : null;
  showGrid(l, `„${q}”`, { sub: parts.join(' · '), memory: l.length > 5 ? mem(q, l) : null, tools: [wide], before: l.length && notes.length ? h('div', { class: 'notes' }, notes) : undefined,
    empty: h('div', { class: 'notes' }, notes.length ? notes : h('p', {}, 'Nic nie pasuje. Możesz wpisać to, co widać, osobę, miejsce albo datę, na przykład „kot”, „Ola plaża”, „2 lipca” lub „Kraków lato 2025”.')) });
}

function places() {
  dropGrid();
  const m = new Map();
  const f = filtersNow(), change = (k) => (v) => changeFilters({ ...f, [k]: v });
  for (const a of S.assets) if (a.c && F.inYear(a, f.year) && (!f.country || a.k === f.country)) { let l = m.get(a.c); if (!l) m.set(a.c, l = []); l.push(a); }
  const l = [...m].sort((a, b) => b[1].length - a[1].length);
  const missing = S.assets.length - S.assets.filter((a) => a.c).length, busy = S.scan?.state === 'working';
  const intro = missing ? h('div', { class: 'ask scan' }, h('span', {}, h('b', {}, `${count({ length: missing })} bez miejsca`), h('br'), h('small', { class: 'dim' }, 'Sprawdzę daty, nazwy folderów i to, co widać na zdjęciach. Nic nie zapiszę bez Twojej zgody. Funkcja eksperymentalna.')),
    h('button', { class: 'btn main', onclick: () => { if (!busy && S.scan?.state !== 'done') startScan(); open('scan'); } }, busy ? 'Pokaż postęp' : S.scan?.state === 'done' ? 'Pokaż wyniki' : 'Skanuj miejsca'), busy || S.scan?.state === 'done' ? null : hintBox(S.hints)) : null;
  setView(h('div', { class: 'view' }, h('div', { class: 'scroll' }, intro, l.length ? h('div', { class: 'places' }, l.map(([c, x]) => card(L.best(x.slice(0, 300), 1)[0], L.cityPl(c, x[0].k), [L.countryPl(x[0].k || ''), count(x)].filter(Boolean).join(' · '), () => open('place', c)))) : h('div', { class: 'empty' }, F.active(f) ? 'Nic nie pasuje do wybranych filtrów.' : 'Żadne zdjęcie nie ma jeszcze zapisanego miejsca.'))), 'Miejsca', '', [],
    F.row([F.countries(S.assets).length > 1 || f.country ? F.select('Kraj', f.country, F.countries(S.assets), change('country')) : null, F.yearsOf(S.assets.filter((a) => a.c)).length > 1 || f.year ? F.select('Rok', f.year, F.yearsOf(S.assets.filter((a) => a.c)), change('year')) : null], F.active(f), () => changeFilters({})));
}

/* ---------- foldery ---------- */
const folderById = (id) => S.folders.find((f) => f.id === id);
async function saveFolders(list) { await api('setFolders', list); S.folders = list; chrome(); }
const changeFolder = (id, patch) => saveFolders(S.folders.map((f) => (f.id === id ? { ...f, ...patch } : f)));
async function toFolder(items, done) {
  const r = await pickFolder(S.folders, count(items), (f) => pickIds(f.ids).length);
  if (!r) return;
  try {
    const f = r.id ? folderById(r.id) : { id: crypto.randomUUID(), name: r.name, ids: [] }, have = new Set(f.ids), add = items.map((a) => a.id).filter((id) => !have.has(id));
    const next = { ...f, ids: [...f.ids, ...add] };
    await saveFolders(r.id ? S.folders.map((x) => (x.id === f.id ? next : x)) : [...S.folders, next]);
    done?.();
    if (['folder', 'folders'].includes(S.view[0])) redraw();
    toast(add.length ? `Dodane do folderu „${f.name}”: ${add.length}.${add.length < items.length ? ` Już tam było: ${items.length - add.length}.` : ''}` : `Wszystko już jest w folderze „${f.name}”.`, { actions: [['Otwórz', (t) => { t.close(); document.querySelector('.full') || open('folder', f.id); }]].filter(() => !document.querySelector('.full')) });
  } catch (e) { fail(e); }
}
const addFolder = async () => {
  const name = await newFolder(S.folders);
  if (!name) return;
  const f = { id: crypto.randomUUID(), name, ids: [] };
  try { await saveFolders([...S.folders, f]); open('folder', f.id); } catch (e) { fail(e); }
};
function folders() {
  dropGrid();
  const l = [...S.folders].sort((a, b) => a.name.localeCompare(b.name, 'pl', { numeric: true }));
  const tile = (f) => { const x = pickIds(f.ids); return x.length ? card(x[0], f.name, count(x), () => open('folder', f.id)) : h('button', { class: 'card blank', onclick: () => open('folder', f.id) }, h('span', { class: 'shade' }, h('b', {}, f.name), h('span', {}, 'Pusty'))); };
  setView(h('div', { class: 'view' }, h('div', { class: 'scroll' }, l.length ? h('div', { class: 'places' }, l.map(tile)) : h('div', { class: 'empty' }, h('p', {}, 'Nie masz jeszcze folderów. Do folderu możesz wrzucić dowolne zdjęcia, filmy i GIF-y, a jedno zdjęcie może być w kilku folderach.'), h('button', { class: 'btn main', onclick: addFolder }, 'Nowy folder')))),
    'Foldery', '', [l.length ? h('button', { class: 'btn main', onclick: addFolder }, 'Nowy folder') : null]);
}
function folder(id) {
  const f = folderById(id);
  if (!f) return open('folders');
  const l = pickIds(f.ids);
  const rename = h('button', { class: 'btn', onclick: async () => { const name = await newFolder(S.folders.filter((x) => x.id !== id), f.name); if (name && name !== f.name) try { await changeFolder(id, { name }); redraw(); } catch (e) { fail(e); } } }, 'Zmień nazwę');
  const remove = h('button', { class: 'btn', onclick: async () => {
    try {
      const at = S.folders.indexOf(f);
      await saveFolders(S.folders.filter((x) => x.id !== id)); open('folders');
      toast(`Folder „${f.name}” usunięty. Zdjęcia zostają w bibliotece.`, { time: 12000, actions: [['Cofnij', async (t) => { t.close(); try { await saveFolders(S.folders.toSpliced(at, 0, f)); redraw(); } catch (e) { fail(e); } }]] });
    } catch (e) { fail(e); }
  } }, 'Usuń folder');
  showGrid(l, f.name, { sub: count(l), memory: l.length > 5 ? mem(f.name, l) : null, tools: [l.length ? h('button', { class: 'btn', title: 'Zapisz cały folder na komputerze', onclick: () => copy(l) }, 'Przekopiuj do…') : null, rename, remove],
    empty: [h('p', {}, 'Ten folder jest pusty. Zaznacz zdjęcia w dowolnej zakładce i kliknij „Do folderu”.'), h('button', { class: 'btn main', onclick: () => open('library') }, 'Przejdź do biblioteki')],
    extra: [['Wyjmij z folderu', async (sel) => {
      const out = new Set(sel.map((a) => a.id)), was = f.ids;
      try {
        await changeFolder(id, { ids: folderById(id).ids.filter((x) => !out.has(x)) }); grid.clear(); redraw();
        toast(`Wyjęte z folderu: ${sel.length}. Zdjęcia zostają w bibliotece.`, { time: 10000, actions: [['Cofnij', async (t) => { t.close(); const now = folderById(id); if (!now) return; try { await changeFolder(id, { ids: [...new Set([...now.ids, ...was.filter((x) => out.has(x))])] }); redraw(); } catch (e) { fail(e); } }]] });
      } catch (e) { fail(e); }
    }]] });
}
async function startScan() {
  const me = S.scan = { state: 'working', stage: 'paths', done: 0, total: 0 };
  try {
    const r = await api('scanPlaces', S.assets.map((a) => ({ id: a.id, t: a.t, c: a.c || undefined, k: a.k || undefined })), S.hints.map((x) => x.n + '|' + x.cc));
    if (S.scan !== me) return;
    S.scan = { state: 'done', ...r };
    if (S.view[0] !== 'scan') toast(r.groups.length ? 'Skanowanie miejsc skończone.' : 'Skanowanie skończone, nic pewnego nie znalazłem.', { time: 15000, actions: [['Pokaż wyniki', (t) => { t.close(); open('scan'); }]] });
  } catch (e) { if (S.scan === me) S.scan = null; if (S.view[0] === 'scan') open('places'); fail(e); }
  if (['scan', 'places'].includes(S.view[0])) render();
}
function scan() {
  dropGrid();
  if (!S.scan) return open('places');
  setView(scanView(S.scan, { byId: S.byId, hints: S.hints, save: savePlaces, assets: () => S.assets, chrome, look: (items, i) => { grid = null; view(items, i); }, stop: () => api('stopScan').catch(fail), again: () => { startScan(); render(); } }), 'Skanuj miejsca', S.scan.state === 'done' ? 'Sprawdź propozycje i zatwierdź te, które się zgadzają' : 'Funkcja eksperymentalna');
}
const card = (a, title, sub, onclick, cls = 'card') => h('button', { class: cls, onclick }, h('img', { src: cls === 'hero' ? preview(a.id) : thumb(a.id), alt: '', loading: 'lazy' }), h('span', { class: 'shade' }, h('b', {}, title), h('span', {}, sub)));

/* ---------- osoby ---------- */
const GROUPS = ['Ja', 'Partner', 'Rodzina', 'Znajomi', 'Inni'];
const personTile = (p) => h('div', { class: 'ptile' }, personBtn(p), p.show === 'gone' ? null : h('button', { class: 'drop', title: 'Usuń z Osób', 'aria-label': `Usuń z Osób: ${L.nameOf(p) || 'osoba bez imienia'}`, onclick: () => removePerson(p) }, '✕'));
async function removePerson(p) {
  try {
    await api('faces', 'set', p.id, { show: 'gone' });
    for (const f of Object.values(S.filters)) if (f.who === p.id) delete f.who;
    await reloadPeople();
    if (S.view[0] === 'person') open('people'); else redraw();
    toast(`${L.nameOf(p) || 'Osoba bez imienia'}: usunięto z Osób. Zdjęcia zostają w bibliotece.`, { time: 10000, actions: [['Cofnij', (t) => { t.close(); returnPerson(p, p.show); }]] });
  } catch (e) { fail(e); }
}
async function returnPerson(p, show = 'yes') {
  try {
    const twice = p.group === 'Ja' && S.people.some((o) => o.group === 'Ja');
    await api('faces', 'set', p.id, { show, ...(twice ? { group: '' } : {}) });
    await reloadPeople(); redraw();
  } catch (e) { fail(e); }
}
const personBtn = (p) => h('button', { class: 'person', onclick: () => open('person', p.id) }, h('img', { src: face(p.face), alt: '', loading: 'lazy' }), h('span', {}, L.nameOf(p) || 'Dodaj imię'), h('small', {}, L.photosN(p.count)));
function people() {
  dropGrid();
  const kids = [], groups = [...GROUPS, ''];
  const f = filtersNow(), all = groups.filter((g) => S.main.some((p) => p.group === g)), used = all.filter((g) => !f.group || (g || '-') === f.group);
  for (const g of used) kids.push(used.length > 1 ? h('h2', {}, g || 'Bez grupy') : null, h('div', { class: 'people' }, S.main.filter((p) => p.group === g).map(personTile)));
  const busy = !S.faces || S.faces.state !== 'done';
  if (!S.main.length) kids.push(h('div', { class: 'empty' }, busy ? 'Przeglądam zdjęcia i szukam twarzy. Osoby pojawią się tutaj, gdy znajdę je na większej liczbie zdjęć.' : 'Nie znalazłem nikogo, kto pojawia się często. Poniżej możesz obniżyć próg.'));
  const n = h('span', {}, S.state.minPhotos);
  const range = h('input', { type: 'range', min: 5, max: 200, step: 5, value: S.state.minPhotos, oninput: () => { n.textContent = range.value; }, onchange: () => { S.state.minPhotos = +range.value; api('setOption', 'minPhotos', range.value); setPeople(S.people); S.moreOpen = true; render(); } });
  if (S.people.length) kids.push(h('details', { open: !!S.moreOpen, ontoggle: (e) => { S.moreOpen = e.target.open; } }, h('summary', {}, `Pozostałe twarze (${S.rest.length})`),
    h('label', { class: 'row dim' }, 'Pokazuj osoby, które są na co najmniej', n, 'zdjęciach z trzech różnych miesięcy', range), h('div', { class: 'people' }, S.rest.slice(0, 200).map(personTile))));
  if (S.gone.length) kids.push(h('details', { open: !!S.goneOpen, ontoggle: (e) => { S.goneOpen = e.target.open; } }, h('summary', {}, `Usunięte z Osób (${S.gone.length})`), h('p', { class: 'dim' }, 'Otwórz osobę, żeby ją przywrócić.'), h('div', { class: 'people' }, S.gone.map(personTile))));
  setView(h('div', { class: 'view' }, h('div', { class: 'scroll' }, kids.filter(Boolean))), 'Osoby', S.main.length ? 'Ludzie, którzy pojawiają się na Twoich zdjęciach najczęściej' : '', [], F.row([all.length > 1 || f.group ? F.select('Grupa', f.group, all.map((g) => [g || '-', g || 'Bez grupy']), (v) => changeFilters({ group: v })) : null], F.active(f), () => changeFilters({})));
}
async function reloadPeople() { setPeople(await api('people')); await Promise.all(Object.values(S.filters).filter((f) => f.who).map((f) => loadSet('p:' + f.who))); chrome(); }
async function person(id, seq) {
  const p = personById(id);
  if (!p) return open('people');
  const [ids, similar] = await Promise.all([api('faces', 'assets', id), api('faces', 'similar', id)]).catch((e) => { fail(e); return [[], []]; });
  if (seq !== viewSeq) return;
  const l = pickIds(ids), shown = S.main.includes(p);
  const change = (cmd, ...a) => api('faces', cmd, ...a).then(reloadPeople).catch(fail);
  const name = h('input', { class: 'field name', value: p.name, placeholder: 'Dodaj imię', 'aria-label': 'Imię', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } }, onchange: async () => {
    const v = name.value.trim(), other = v && S.people.find((o) => o.id !== id && o.name.toLowerCase() === v.toLowerCase());
    if (other && await confirmBox(`Masz już osobę „${other.name}”. Połączyć obie w jeden album?`, 'Połącz')) { await change('merge', other.id, id); return open('person', other.id); }
    await change('set', id, { name: v }); ui.title.textContent = v || 'Bez imienia';
  } });
  const group = h('select', { class: 'field', style: { width: 'auto' }, 'aria-label': 'Grupa', onchange: async () => {
    const g = group.value;
    if (g === 'Ja') for (const o of S.people.filter((x) => x.group === 'Ja' && x.id !== id)) await api('faces', 'set', o.id, { group: '' }).catch(fail); // „Ja” może być tylko jedna osoba
    await change('set', id, { group: g });
    if (S.view[0] === 'person' && S.view[1] === id) render();
  } }, h('option', { value: '' }, 'Bez grupy'), GROUPS.map((g) => h('option', { value: g, selected: g === p.group }, g)));
  const asks = similar.map((s) => personById(s.id)).filter(Boolean).slice(0, 2).map((o) => { const el = h('div', { class: 'ask' }, h('img', { src: face(p.face), alt: '' }), h('img', { src: face(o.face), alt: '' }), h('span', {}, o.name ? `Czy to też ${o.name}?` : 'Czy to ta sama osoba?', h('br'), h('small', { class: 'dim' }, L.photosN(o.count))),
    h('button', { class: 'btn', onclick: async () => { await change('notSame', id, o.id); el.remove(); } }, 'Nie'), h('button', { class: 'btn main', onclick: async () => { const keep = o.name && !p.name ? o.id : id; await change('merge', keep, keep === id ? o.id : id); open('person', keep); } }, 'Tak, połącz')); return el; });
  const before = h('div', {}, h('div', { class: 'phead' }, h('img', { class: 'avatar', src: face(p.face), alt: '' }), h('div', { class: 'row' }, name, group,
    shown ? null : h('button', { class: 'btn', onclick: () => returnPerson(p).then(() => toast('Album dodany do Osób.')) }, p.show === 'gone' ? 'Przywróć do Osób' : 'Pokazuj w Osobach'),
    p.show === 'gone' ? null : h('button', { class: 'btn', onclick: () => removePerson(p) }, 'Usuń z Osób'))), p.show === 'gone' ? [] : asks);
  const label = L.nameOf(p) || 'Bez imienia';
  showGrid(l, label, { sub: count(l), before, memory: l.length > 5 ? { ...mem(L.nameOf(p) || 'Najlepsze chwile', l) } : null, extra: [['To nie ta osoba', async (sel) => { await change('detach', id, sel.map((a) => a.id)); toast(`Usunięte z albumu: ${sel.length}.`); if (personById(id)) open('person', id); else open('people'); }]] });
}
function confirmBox(text, yes, no = 'Nie') {
  return new Promise((ok) => { let r = false; const d = dialog('', h('div', { class: 'stack' }, h('p', {}, text), h('div', { class: 'end' }, no && h('button', { class: 'btn', onclick: () => d.close() }, no), h('button', { class: 'btn main', onclick: () => { r = true; d.close(); } }, yes)))); d.addEventListener('close', () => ok(r)); });
}

/* ---------- wspomnienia ---------- */
async function personal() {
  if (!S.personalStale) return;
  S.personalStale = false;
  const top = S.main.slice(0, 10), out = [];
  for (const p of top) out.push(L.personMemory(p, pickIds(await api('faces', 'assets', p.id))));
  const pairs = await api('faces', 'pairs', top.slice(0, 8).map((p) => p.id));
  S.personal = [...pairs.map((x) => L.pairMemory(personById(x.a), personById(x.b), pickIds(x.assets))), ...out].filter(Boolean);
}
async function memories(seq) {
  const now = L.localNow(), day = Math.floor(now / L.DAY);
  if (S.memStale || S.memDay !== day) { S.memories = L.buildMemories(S.assets, now); S.memStale = false; S.memDay = day; }
  await personal().catch(console.error);
  if (seq !== viewSeq) return;
  dropGrid();
  const f = filtersNow(), every = [...S.memories], change = (k) => (v) => changeFilters({ ...f, [k]: v });
  if (S.personal.length) every.splice(Math.min(2, every.length), 0, { title: 'Ludzie', list: S.personal });
  const shelves = every.filter((s) => !f.shelf || s.title === f.shelf).map((s) => ({ ...s, list: s.list.filter((m) => !f.year || m.all.some((a) => F.inYear(a, f.year))) })).filter((s) => s.list.length);
  const filters = F.row([every.length > 1 ? F.select('Rodzaj', f.shelf, every.map((s) => [s.title, s.title]), change('shelf')) : null, every.length && F.yearsOf(S.assets).length > 1 ? F.select('Rok', f.year, F.yearsOf(S.assets), change('year')) : null], F.active(f), () => changeFilters({}));
  if (!shelves.length) return setView(h('div', { class: 'view' }, h('div', { class: 'empty' }, F.active(f) ? 'Nic nie pasuje do wybranych filtrów.' : S.syncing ? 'Wczytuję zdjęcia, wspomnienia za chwilę się ułożą.' : 'Za mało zdjęć, żeby ułożyć z nich wspomnienia.')), 'Wspomnienia', '', [], filters);
  const pool = shelves.filter((s) => s.title !== 'Miesiące' || shelves.length === 1).flatMap((s) => s.list), today = shelves[0].title === 'Tego dnia' ? shelves[0].list[0] : null;
  const hero = today || pool[day % pool.length] || shelves[0].list[0];
  const wide = hero.items.filter((a) => !a.v && a.r > 1.2), big = wide.find((a) => a.f) || wide[Math.floor(wide.length / 3)] || hero.cover;
  const kinds = Object.keys(LAYOUTS), collages = pool.filter((m) => m.all.filter((a) => !a.v).length >= 8).filter((m, i, l) => i % Math.max(1, Math.floor(l.length / 6)) === 0).slice(0, 6);
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); e.target.draw(); } });
  const strip = h('div', { class: 'strip' }, collages.map((m, i) => { const layout = kinds[(i + day) % kinds.length], c = h('canvas'); c.draw = () => drawCollage(c, { items: m.items, layout, title: m.title, width: 540 }).catch(() => c.parentElement?.remove()); io.observe(c); return h('button', { class: 'card sq', 'aria-label': `Kolaż: ${m.title}`, onclick: () => openStudio(m.items, m.title, layout) }, c); }));
  const rows = shelves.map((s) => h('section', { class: 'shelf' }, h('h2', {}, s.title), h('div', { class: 'strip' }, s.list.map((m) => card(m.cover, m.title, m.sub, () => play(m))))));
  if (collages.length) rows.splice(1, 0, h('section', { class: 'shelf' }, h('h2', {}, 'Kolaże na dziś'), strip));
  setView(h('div', { class: 'view' }, h('div', { class: 'scroll' }, card(big, hero.title, hero.sub, () => play(hero), 'hero'), rows)), 'Wspomnienia', '', [], filters);
}

/* ---------- ustawienia ---------- */
async function settings() {
  const size = h('span', {}, '…');
  const d = dialog('', h('div', { class: 'stack' }, h('h2', {}, 'Ustawienia'),
    h('p', {}, 'Serwer: ', S.state.url),
    h('div', { class: 'row' }, h('span', { class: 'grow' }, 'Miniatury na dysku: ', size), h('button', { class: 'btn', onclick: () => api('clearCache').then(() => { size.textContent = '0 MB'; }, fail) }, 'Wyczyść')),
    h('button', { class: 'btn', onclick: async () => { d.close(); if (await confirmBox('Rozłączyć z Immichem? Zniknie też to, co galeria wie o osobach: imiona, grupy, rozpoznane twarze, foldery, miejsca ustawione w apce i to, co rozpoznała na zdjęciach. Zdjęcia w Immichu zostają.', 'Rozłącz')) { try { S.state = await api('disconnect'); S.places = {}; S.folders = []; S.scan = null; S.view = ['library']; S.faces = null; S.look = null; S.filters = {}; S.sets.clear(); login(); } catch (e) { fail(e); } } } }, 'Rozłącz z Immichem'),
    h('div', { class: 'end' }, h('button', { class: 'btn main', onclick: () => d.close() }, 'Gotowe'))));
  api('cacheInfo').then((b) => { size.textContent = (b / 1e6).toFixed(0) + ' MB'; }, () => {});
}

/* ---------- synchronizacja ---------- */
const sameList = (a, b) => a.length === b.length && a.every((x, i) => { const y = b[i]; return x.id === y.id && x.t === y.t && x.f === y.f && x.c === y.c && x.m === y.m && x.g === y.g; });
let part = [], retry;
async function sync() {
  clearTimeout(retry);
  if (S.syncing) return;
  S.syncing = { n: 0, total: 0 }; part = [];
  const fresh = !S.assets.length;
  let wait = 10 * 60e3;
  try {
    const all = await api('sync');
    S.syncing = null; S.offline = false;
    const changed = !sameList(withPlaces(all), S.assets) || fresh;
    if (changed) { setAssets(all); refresh(); } else chrome();
    if (S.filtersOpen || S.sets.has('ext')) loadFormats();
  } catch (e) {
    S.syncing = null;
    if (e.code === 'auth') { S.state = { ...S.state, connected: false }; return login('Immich nie przyjmuje już zapisanego klucza. Zaloguj się ponownie.'); }
    S.offline = true; wait = 20e3; if (e.code !== 'offline') fail(e);
    chrome(); if (fresh) render();
  }
  retry = setTimeout(sync, wait);
}
// Samo odświeża się co 10 minut; tu od razu, z informacją, co się zmieniło.
async function refreshLibrary() {
  if (S.syncing) return;
  const before = S.byId;
  const run = sync(); chrome(); await run;
  if (!ui || S.offline) return; // o braku połączenia mówi baner
  const added = S.assets.filter((a) => !before.has(a.id)).length, gone = [...before.keys()].filter((id) => !S.byId.has(id)).length;
  toast(added || gone ? ['Odświeżone.', added && `Nowe: ${added.toLocaleString('pl-PL')}.`, gone && `Zniknęło: ${gone.toLocaleString('pl-PL')}.`].filter(Boolean).join(' ') : 'Wszystko jest aktualne.');
}
// Nie przebudowuj widoku pod palcami, gdy ktoś zaznacza, ogląda albo pisze.
function refresh() {
  chrome();
  const busy = grid?.selected.size || document.querySelector('.full, dialog[open]') || ['INPUT', 'SELECT'].includes(document.activeElement?.tagName) && document.activeElement !== ui?.search;
  if (busy) { clearTimeout(S.later); S.later = setTimeout(refresh, 3000); return; }
  redraw();
}
// Rysuje widok od nowa i zostaje w tym samym miejscu listy.
function redraw() {
  chrome();
  const g = grid, at = g?.topItem(), anchor = at == null ? null : g.items[at]?.t, top = ui?.view.querySelector('.scroll')?.scrollTop, v = S.view[0];
  Promise.resolve(render()).then(() => {
    if (anchor && grid && grid !== g) { const i = grid.items.findIndex((a) => a.t <= anchor); if (i > 0) grid.scrollTo(i); }
    else if (top && S.view[0] === v && !grid) { const s = ui.view.querySelector('.scroll'); if (s) s.scrollTop = top; }
  });
}
window.api.on('libraryPart', ({ items, first, total }) => {
  if (!S.syncing) return;
  if (first) part = [];
  part.push(...items); S.syncing.n = part.length; S.syncing.total = total;
  // Pierwsze uruchomienie: pokazuj od razu to, co już przyszło.
  if (!S.byId.size || S.firstLoad) { S.firstLoad = true; clearTimeout(S.pt); S.pt = setTimeout(() => { if (S.syncing) { setAssets([...part]); if (S.view[0] === 'library') refresh(); else chrome(); } else S.firstLoad = false; }, part.length < 500 ? 0 : 700); } else chrome();
});
window.api.on('facesProgress', (p) => { S.faces = p; chrome(); if (p.state === 'done' && S.view[0] === 'people') refresh(); });
window.api.on('thingsProgress', async (p) => {
  const was = S.look?.state; S.look = p; chrome();
  if (p.state !== 'done' || was === 'done') return;
  await Promise.all(Object.values(S.filters).filter((f) => f.see).map((f) => loadSet('s:' + f.see))).catch(console.error);
  if (S.view[0] === 'search' || filtersNow().see) refresh();
});
window.api.on('peopleChanged', async () => { try { await reloadPeople(); if (['people', 'memories'].includes(S.view[0])) refresh(); } catch (e) { console.error(e); } });
window.api.on('placesProgress', (p) => { if (S.scan?.state === 'working') { Object.assign(S.scan, p); scanProgress(S.scan); } });
window.api.on('fullscreen', fullscreen);
window.api.on('movieProgress', (p) => movie.progress?.(p));
window.api.on('downloadProgress', (p) => dl(p));
document.addEventListener('keydown', (e) => {
  if (document.querySelector('.full, dialog[open]') || !ui) return;
  if (e.key === 'Escape' && grid?.selected.size) grid.clear();
  else if (e.key === 'Delete' && grid && !['INPUT', 'SELECT'].includes(e.target.tagName)) { const c = e.target.closest?.('.cell'); trash(grid.selected.size ? grid.items.filter((a) => grid.selected.has(a.id)) : c ? [grid.items[c.i]] : []); }
  else if (PARENT[S.view[0]] && ((e.key === 'Escape' && !['INPUT', 'SELECT'].includes(e.target.tagName)) || (e.altKey && e.key === 'ArrowLeft'))) { e.preventDefault(); goBack(); }
  else if (e.ctrlKey && e.key === 'f') { e.preventDefault(); ui.search.focus(); ui.search.select(); }
  else if (e.ctrlKey && e.key === 'a' && grid && e.target.tagName !== 'INPUT') { e.preventDefault(); grid.selectAll(); }
  else if (e.key === 'F5') { e.preventDefault(); refreshLibrary(); }
});

async function start() {
  shell(); render(); sync();
  reloadPeople().then(() => { if (S.view[0] === 'people') render(); }, console.error);
}
(async () => {
  L.setCities(await (await fetch('/vendor/cities.txt')).text());
  S.state = await api('state'); fullscreen(S.state.isFull);
  api('words').then((w) => { S.things = new Things(w); if (ui && !document.querySelector('.full, dialog[open]')) refresh(); }, console.error);
  if (!S.state.connected) return login();
  S.places = await api('places'); S.folders = await api('folders');
  const lib = await api('cached');
  if (lib) setAssets(lib);
  start();
})().catch(fail);
