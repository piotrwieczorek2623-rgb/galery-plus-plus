import { h } from './dom.js';
import { cityPl, countryPl, nameOf } from './lib.js';

// Pasek filtrów: pokazuje tylko te, które w danej zakładce coś zmieniają.
const count = (l, f) => { const m = new Map(); for (const a of l) { const k = f(a); if (k != null) m.set(k, (m.get(k) || 0) + 1); } return m; };
const n = (x) => x.toLocaleString('pl-PL');
export const POPULAR = ['zwierzę', 'pies', 'kot', 'samochód', 'jedzenie', 'plaża', 'morze', 'góra', 'las', 'śnieg', 'zachód słońca', 'kwiat', 'miasto', 'selfie', 'zdjęcie grupowe', 'dziecko', 'urodziny', 'ślub', 'koncert', 'dokument', 'zrzut ekranu'];
const year = (a) => new Date(a.t).getUTCFullYear(), month = (a) => new Date(a.t).getUTCMonth();
const kind = (a) => (a.v ? 'v' : a.m ? 'm' : a.g ? 'g' : 'p');

// Różne zapisy tego samego formatu pod jedną nazwą.
const ALIAS = { jpeg: 'JPG', jpe: 'JPG', jfif: 'JPG', heif: 'HEIC', hif: 'HEIC', tif: 'TIFF', mpeg: 'MPG', mpe: 'MPG', m2ts: 'MTS', m2t: 'MTS', '3gpp': '3GP' };
export const format = (ext) => ALIAS[ext] || ext.toUpperCase() || 'Nieznany';

export const used = (f) => Object.values(f).filter((x) => x !== '' && x != null).length;
export const active = (f) => Object.values(f).some((x) => x !== '' && x != null);
// sets: Map klucza („p:3”, „s:12”) na zbiór id zdjęć, a „ext” na mapę id zdjęcia → format pliku
export function apply(items, f, sets) {
  if (!active(f)) return items;
  const who = f.who && sets.get('p:' + f.who), see = f.see && sets.get('s:' + f.see), ext = f.ext && sets.get('ext');
  return items.filter((a) => (!f.kind || (f.kind === 'p' ? !a.v : kind(a) === f.kind)) && (!f.year || year(a) === +f.year) && (!f.month || month(a) === +f.month - 1)
    && (!f.place || (f.place === '-' ? !a.c : a.c === f.place)) && (!f.fav || a.f) && (!f.who || who?.has(a.id)) && (!f.see || see?.has(a.id)) && (!f.ext || ext?.get(a.id) === f.ext));
}

export function select(label, value, options, onchange) {
  return h('select', { class: 'field filter' + (value ? ' on' : ''), 'aria-label': label, onchange: (e) => onchange(e.target.value) },
    h('option', { value: '' }, label), options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
}
export const row = (kids, on, clear) => { const l = kids.filter(Boolean); return l.length ? [...l, on ? h('button', { class: 'link', onclick: clear }, 'Wyczyść filtry') : null].filter(Boolean) : []; };

export function gridFilters(items, f, { people, things, exts, change }) {
  const set = (k) => (v) => change({ ...f, [k]: v, ...(k === 'year' && !v ? { month: '' } : {}) });
  const kinds = count(items, kind), years = [...count(items, year)].sort((a, b) => b[0] - a[0]), favs = items.filter((a) => a.f).length;
  const places = [...count(items, (a) => a.c || '-')].sort((a, b) => b[1] - a[1]), where = new Map(items.filter((a) => a.c).map((a) => [a.c, a.k]));
  const files = exts instanceof Map ? [...count(items, (a) => exts.get(a.id))].sort((a, b) => b[1] - a[1]) : [];
  const months = f.year ? [...count(items.filter((a) => year(a) === +f.year), month)].sort((a, b) => a[0] - b[0]) : [];
  const monthPl = (m) => new Intl.DateTimeFormat('pl-PL', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, m, 5));
  const photos = (kinds.get('p') || 0) + (kinds.get('m') || 0) + (kinds.get('g') || 0);
  const sorted = places.filter(([c]) => c !== '-').map(([c, x]) => [c, `${cityPl(c, where.get(c))} (${n(x)})`]).sort((a, b) => a[1].localeCompare(b[1], 'pl')), none = places.find(([c]) => c === '-');
  return row([
    kinds.size > 1 || f.kind ? select('Rodzaj', f.kind, [['p', `Zdjęcia (${n(photos)})`], ['v', `Filmy (${n(kinds.get('v') || 0)})`], ['m', `Live Photos (${n(kinds.get('m') || 0)})`], ['g', `GIF-y (${n(kinds.get('g') || 0)})`]].filter(([k]) => k === f.kind || (k === 'p' ? photos : kinds.get(k))), set('kind')) : null,
    typeof exts === 'string' ? h('select', { class: 'field filter', disabled: true, 'aria-label': 'Format' }, h('option', {}, exts)) : files.length > 1 || f.ext ? select('Format', f.ext, files.map(([x, k]) => [x, `${x} (${n(k)})`]), set('ext')) : null,
    years.length > 1 || f.year ? select('Rok', f.year, years.map(([y, x]) => [y, `${y} (${n(x)})`]), set('year')) : null,
    months.length > 1 || f.month ? select('Miesiąc', f.month, months.map(([m, x]) => [m + 1, `${monthPl(m)} (${n(x)})`]), set('month')) : null,
    places.length > 1 || f.place ? select('Miejsce', f.place, [...sorted, ...(none ? [['-', `Bez miejsca (${n(none[1])})`]] : [])], set('place')) : null,
    people.length ? select('Osoba', f.who, people.map((p) => [p.id, nameOf(p)]), set('who')) : null,
    things ? select('Co widać', f.see, POPULAR.map((x) => [things.names.indexOf(x), x]).filter(([k]) => k >= 0), set('see')) : null,
    (favs && favs < items.length) || f.fav ? h('button', { class: 'btn filter' + (f.fav ? ' on' : ''), 'aria-pressed': String(!!f.fav), onclick: () => change({ ...f, fav: f.fav ? '' : 1 }) }, '♥ Ulubione') : null,
  ], active(f), () => change({}));
}
export const countries = (l) => [...count(l.filter((a) => a.k), (a) => a.k)].map(([k]) => [k, countryPl(k)]).sort((a, b) => a[1].localeCompare(b[1], 'pl'));
export const yearsOf = (l) => [...count(l, year)].sort((a, b) => b[0] - a[0]).map(([y]) => [y, String(y)]);
export const inYear = (a, y) => !y || year(a) === +y;
