// Czysta logika: osoby, wspomnienia, wybór zdjęć i układy kolaży. Bez DOM, żeby dało się ją testować.
export const DAY = 864e5;
const dayOf = (t) => Math.floor(t / DAY);
const D = (t) => new Date(t);
export const fmt = (t, o) => new Intl.DateTimeFormat('pl-PL', { timeZone: 'UTC', ...o }).format(t);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const monthName = (t) => cap(fmt(t, { month: 'long', year: 'numeric' }));
export const localNow = (d = new Date()) => d.getTime() - d.getTimezoneOffset() * 60e3;

export function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  return `${n.toLocaleString('pl-PL')} ${n === 1 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many}`;
}
export const photosN = (n) => plural(n, 'zdjęcie', 'zdjęcia', 'zdjęć');

export function dateRange(a, b) {
  const x = D(a), y = D(b);
  const full = { day: 'numeric', month: 'long', year: 'numeric' };
  if (dayOf(a) === dayOf(b)) return fmt(a, full);
  if (x.getUTCFullYear() !== y.getUTCFullYear()) return `${fmt(a, full)} – ${fmt(b, full)}`;
  if (x.getUTCMonth() !== y.getUTCMonth()) return `${fmt(a, { day: 'numeric', month: 'long' })} – ${fmt(b, full)}`;
  return `${x.getUTCDate()}–${fmt(b, full)}`;
}

// Immich podaje kraje po angielsku.
// Skróty krajów i nazwy tak, jak zapisuje je Immich.
const EN = { US: 'United States of America', CZ: 'Czech Republic', TR: 'Türkiye', RU: 'Russian Federation', CN: "People's Republic of China", VA: 'Holy See (Vatican City State)', MK: 'The Republic of North Macedonia' };
export const countryEn = (cc) => EN[cc] || new Intl.DisplayNames('en', { type: 'region' }).of(cc);
let countries;
export function countryPl(name) {
  if (!countries) {
    countries = new Map([['United States of America', 'Stany Zjednoczone'], ['Türkiye', 'Turcja'], ['Turkey', 'Turcja'], ['Czech Republic', 'Czechy'], ['Czechia', 'Czechy'], ['Republic of Ireland', 'Irlandia'], ['Russian Federation', 'Rosja'], ["People's Republic of China", 'Chiny'], ['Holy See (Vatican City State)', 'Watykan'], ['The Republic of North Macedonia', 'Macedonia Północna']]);
    const en = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }), pl = new Intl.DisplayNames('pl', { type: 'region', fallback: 'none' });
    for (let i = 65; i < 91; i++) for (let j = 65; j < 91; j++) {
      const c = String.fromCharCode(i, j), e = en.of(c);
      if (e && !countries.has(e)) countries.set(e, pl.of(c) || e);
    }
  }
  return countries.get(name) || name;
}

// Miasta: „Milan|IT|Mediolan”, od największych.
let cities = [], polish = new Map();
export function setCities(text) {
  const pl = new Intl.DisplayNames('pl', { type: 'region' });
  cities = text.split('\n').map((l) => { const [n, cc, p] = l.split('|'); return { n, cc, p: p || '' }; });
  polish = new Map(cities.filter((c) => c.p).map((c) => [c.n + '|' + pl.of(c.cc), c.p]));
}
export const cityPl = (name, country) => polish.get(name + '|' + countryPl(country || '')) || name;
export const plain = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function findCities(q, n = 7) {
  const w = plain(q).trim();
  if (w.length < 2) return [];
  const exact = [], start = [];
  for (const c of cities) {
    const names = [plain(c.p || c.n), plain(c.n)];
    if (names.includes(w)) exact.push(c); else if (names.some((x) => x.startsWith(w))) start.push(c);
    if (exact.length + start.length > 200) break;
  }
  return [...exact, ...start].slice(0, n);
}

/* ---------- osoby ---------- */
// "Często" = dość dużo zdjęć i to w co najmniej trzech różnych miesiącach.
// Dzięki temu gość z jednego wesela nie dostaje albumu, choćby był na stu zdjęciach.
export function isFrequent(p, minPhotos) {
  return p.count >= minPhotos && p.months >= 3;
}
export function splitPeople(people, minPhotos) {
  const main = [], rest = [];
  for (const p of people) (p.show === 'yes' || (p.show !== 'no' && (p.name || p.group || isFrequent(p, minPhotos))) ? main : rest).push(p);
  return { main, rest };
}

/* ---------- wybór najlepszych ujęć ---------- */
export function best(items, n, { videos = 0.25 } = {}) {
  // Skrajnie wysokie i szerokie kadry to najczęściej zrzuty ekranu i panoramy.
  let list = items.filter((a) => a.r > 0.52 && a.r < 2.3 && (!a.v || (a.d >= 2 && a.d < 600)));
  if (list.length < Math.min(4, items.length)) list = items.slice();
  list.sort((a, b) => a.t - b.t);
  const bursts = [];
  for (const a of list) {
    const g = bursts.at(-1);
    if (g && a.t - g.at(-1).t < 45e3 && g.length < 12) g.push(a); else bursts.push([a]);
  }
  const score = (a) => (a.f ? 4 : 0) + (a.v ? 0 : 1);
  const top = (g) => g.reduce((m, a) => (score(a) > score(m) ? a : m), g[Math.floor(g.length / 2)]);
  let picks = bursts.map(top);
  if (picks.length < n && picks.length < list.length) {
    const used = new Set(picks);
    picks = picks.concat(list.filter((a) => !used.has(a)).slice(0, n - picks.length)).sort((a, b) => a.t - b.t);
  }
  if (picks.length > n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(top(picks.slice(Math.floor(i * picks.length / n), Math.floor((i + 1) * picks.length / n))));
    picks = out;
  }
  let maxV = Math.max(1, Math.floor(picks.length * videos));
  const trimmed = picks.filter((a) => !a.v || a.f || maxV-- > 0);
  return trimmed.length >= Math.min(4, picks.length) ? trimmed : picks;
}

/* ---------- wspomnienia ---------- */
function memory(kind, id, title, items, extra = {}) {
  const sorted = [...items].sort((a, b) => a.t - b.t);
  const sel = best(sorted, 24);
  const cover = sel.find((a) => a.f && !a.v) || sel.filter((a) => !a.v)[Math.floor(sel.length / 3)] || sel.find((a) => !a.v) || sel[0];
  return { kind, id, title, sub: dateRange(sorted[0].t, sorted.at(-1).t), items: sel, all: sorted, cover, ...extra };
}

export function onThisDay(assets, now) {
  const today = D(now), y0 = today.getUTCFullYear(), out = [];
  const byYear = new Map();
  for (const a of assets) {
    const y = D(a.t).getUTCFullYear();
    if (y >= y0) continue;
    const anchor = Date.UTC(y, today.getUTCMonth(), today.getUTCDate());
    // Okno przechodzi przez Nowy Rok, więc sprawdzamy też rocznicę z roku następnego.
    for (const [yy, at] of [[y, anchor], [y + 1, Date.UTC(y + 1, today.getUTCMonth(), today.getUTCDate())], [y - 1, Date.UTC(y - 1, today.getUTCMonth(), today.getUTCDate())]]) {
      if (yy >= y0) continue;
      const d = Math.abs(dayOf(a.t) - dayOf(at));
      if (d <= 3) { if (!byYear.has(yy)) byYear.set(yy, []); byYear.get(yy).push([a, d]); }
    }
  }
  for (const [y, l] of [...byYear].sort((a, b) => b[0] - a[0])) {
    const ago = y0 - y, exact = l.filter(([, d]) => d === 0).map(([a]) => a);
    const when = ago === 1 ? 'Rok temu' : plural(ago, 'rok', 'lata', 'lat') + ' temu';
    if (exact.length >= 4) out.push(memory('today', `today-${y}`, when, exact));
    else if (l.length >= 5) out.push(memory('today', `today-${y}`, when + ' o tej porze', l.map(([a]) => a)));
  }
  return out;
}

export function findTrips(assets) {
  const days = new Map();
  for (const a of assets) {
    if (!a.c && !a.k) continue;
    const d = dayOf(a.t);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(a);
  }
  if (days.size < 5) return [];
  const key = (a) => (a.k || '') + '|' + (a.c || '');
  const mode = (l, f) => { const m = new Map(); for (const x of l) m.set(f(x), (m.get(f(x)) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0][0]; };
  const perPlace = new Map();
  for (const l of days.values()) for (const k of new Set(l.map(key))) perPlace.set(k, (perPlace.get(k) || 0) + 1);
  const ranked = [...perPlace].sort((a, b) => b[1] - a[1]);
  const home = new Set(ranked.filter(([, n], i) => i === 0 || n >= days.size * 0.12).map(([k]) => k));
  const homeCountry = ranked[0][0].split('|')[0];
  const trips = [];
  let cur = null;
  for (const d of [...days.keys()].sort((a, b) => a - b)) {
    const l = days.get(d);
    if (home.has(mode(l, key))) { cur = null; continue; }
    const k = l.find((a) => key(a) === mode(l, key)).k || '';
    const abroad = k !== homeCountry;
    if (cur && d - cur.last <= 3 && cur.abroad === abroad) { cur.last = d; cur.located.push(...l); }
    else trips.push(cur = { first: d, last: d, located: [...l], abroad });
  }
  const out = [];
  for (const t of trips) {
    // Dołącz zdjęcia bez GPS (np. z aparatu) zrobione w trakcie wyjazdu.
    const all = assets.filter((a) => dayOf(a.t) >= t.first && dayOf(a.t) <= t.last && !(a.c && home.has(key(a))));
    if (all.length < 12) continue;
    const city = mode(t.located, (a) => a.c || ''), cities = new Set(t.located.map((a) => a.c).filter(Boolean));
    const country = countryPl(mode(t.located, (a) => a.k || ''));
    const title = t.abroad && country ? (cities.size === 1 && city ? `${cityPl(city, mode(t.located, (a) => a.k || ''))}, ${country}` : country) : cityPl(city, mode(t.located, (a) => a.k || '')) || country;
    out.push(memory('trip', `trip-${t.first}`, title, all));
  }
  return out.sort((a, b) => b.all[0].t - a.all[0].t);
}

const SEASONS = [['Zima', 11, 2], ['Wiosna', 2, 5], ['Lato', 5, 8], ['Jesień', 8, 11]];
export function periods(assets, now) {
  const years = new Map(), seasons = new Map(), months = new Map(), days = new Map();
  const add = (m, k, a) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(a); };
  for (const a of assets) {
    const d = D(a.t), y = d.getUTCFullYear(), m = d.getUTCMonth();
    add(years, y, a);
    const s = Math.floor(((m + 1) % 12) / 3);
    add(seasons, `${m === 11 ? y + 1 : y}-${s}`, a);
    add(months, y * 12 + m, a);
    add(days, dayOf(a.t), a);
  }
  const n = D(now), cy = n.getUTCFullYear(), out = { years: [], seasons: [], months: [], days: [] };
  for (const [y, l] of [...years].sort((a, b) => b[0] - a[0])) {
    // Bieżący rok podsumowujemy dopiero w grudniu, jak telefon.
    if (l.length < 30 || (y === cy && n.getUTCMonth() < 11) || y > cy) continue;
    const mem = memory('year', `year-${y}`, `Rok ${y}`, l); mem.items = best(l, 36); mem.sub = photosN(l.length); out.years.push(mem);
  }
  const curSeason = `${n.getUTCMonth() === 11 ? cy + 1 : cy}-${Math.floor(((n.getUTCMonth() + 1) % 12) / 3)}`;
  for (const [k, l] of [...seasons].sort((a, b) => b[1][0].t - a[1][0].t)) {
    if (k === curSeason || l.length < 30) continue;
    const [y, s] = k.split('-').map(Number);
    out.seasons.push(memory('season', `season-${k}`, `${SEASONS[s][0]} ${s === 0 ? `${y - 1}/${String(y).slice(2)}` : y}`, l));
  }
  for (const [k, l] of [...months].sort((a, b) => b[0] - a[0])) {
    if (k >= cy * 12 + n.getUTCMonth() || l.length < 15) continue;
    out.months.push(memory('month', `month-${k}`, monthName(l[0].t), l));
  }
  // Wyjątkowy dzień: dużo zdjęć w porównaniu ze zwykłym dniem tej biblioteki.
  const counts = [...days.values()].map((l) => l.length).sort((a, b) => a - b);
  const limit = Math.max(25, (counts[Math.floor(counts.length * 0.5)] || 0) * 4, counts[Math.floor(counts.length * 0.97)] || 0);
  for (const [k, l] of [...days].sort((a, b) => b[0] - a[0])) {
    if (l.length < limit) continue;
    const cities = l.filter((a) => a.c).map((a) => cityPl(a.c, a.k));
    const c = cities.sort((a, b) => cities.filter((x) => x === b).length - cities.filter((x) => x === a).length)[0];
    out.days.push(memory('day', `day-${k}`, cap(fmt(l[0].t, { weekday: 'long', day: 'numeric', month: 'long' })), l, { sub: [fmt(l[0].t, { year: 'numeric' }), c].filter(Boolean).join(' · ') }));
  }
  return out;
}

export const nameOf = (p) => p.name || (p.group === 'Ja' ? 'Ja' : '');
export function personMemory(p, assets) {
  const photos = assets.filter((a) => a);
  if (photos.length < 6) return null;
  return memory('person', `person-${p.id}`, nameOf(p) || 'Razem', photos, { sub: 'Najlepsze chwile', person: p.id });
}

export function pairMemory(a, b, assets) {
  if (assets.length < 12) return null;
  return memory('pair', `pair-${a.id}-${b.id}`, nameOf(a) && nameOf(b) ? (a.group === 'Ja' || b.group === 'Ja' ? `Ja i ${nameOf(a.group === 'Ja' ? b : a)}` : `${a.name} i ${b.name}`) : 'We dwoje', assets, { sub: 'Razem na zdjęciach' });
}

export function buildMemories(assets, now) {
  const p = periods(assets, now);
  return [
    { title: 'Tego dnia', list: onThisDay(assets, now).slice(0, 10) },
    { title: 'Podsumowania lat', list: p.years },
    { title: 'Podróże', list: findTrips(assets).slice(0, 24) },
    { title: 'Pory roku', list: p.seasons.slice(0, 12) },
    { title: 'Wyjątkowe dni', list: p.days.slice(0, 18) },
    { title: 'Miesiące', list: p.months.slice(0, 18) },
  ].filter((s) => s.list.length);
}

/* ---------- układy kolaży: prostokąty w jednostkach 0..1 ---------- */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Mozaika: dzieli kadr na pół tak, by komórki miały proporcje zbliżone do zdjęć.
export function mosaic(ratios, W, H, rand) {
  const cells = new Array(ratios.length);
  let bestCells = null, bestCost = Infinity;
  const split = (idx, x, y, w, h, r) => {
    if (idx.length === 1) { cells[idx[0]] = { x, y, w, h }; return; }
    const cut = Math.max(1, Math.min(idx.length - 1, Math.round(idx.length * (0.3 + r() * 0.4))));
    const a = idx.slice(0, cut), b = idx.slice(cut), f = a.length / idx.length + (r() - 0.5) * 0.12, g = Math.min(0.82, Math.max(0.18, f));
    if (w > h * (0.75 + r() * 0.5)) { split(a, x, y, w * g, h, r); split(b, x + w * g, y, w * (1 - g), h, r); }
    else { split(a, x, y, w, h * g, r); split(b, x, y + h * g, w, h * (1 - g), r); }
  };
  for (let i = 0; i < 400; i++) {
    split(ratios.map((_, j) => j), 0, 0, W, H, rand);
    const cost = cells.reduce((s, c, j) => { const q = Math.abs(Math.log((c.w / c.h) / ratios[j])); return s + q * q + (c.w * c.h < W * H / ratios.length * 0.35 ? 1 : 0); }, 0);
    if (cost < bestCost) { bestCost = cost; bestCells = cells.map((c) => ({ ...c })); }
  }
  return bestCells;
}
export const HEART = ['.XX..XX.', 'XXXXXXXX', 'XXXXXXXX', 'XXXXXXXX', '.XXXXXX.', '..XXXX..', '...XX...'];
export function heartCells() {
  const out = [];
  HEART.forEach((row, y) => [...row].forEach((c, x) => { if (c === 'X') out.push({ x, y }); }));
  return out;
}
export function polaroids(n, W, H, rand) {
  let cols = 1;
  for (let c = 1; c <= n; c++) { const rows = Math.ceil(n / c); if (Math.min(W / c, H / rows / 1.18) > Math.min(W / cols, H / Math.ceil(n / cols) / 1.18)) cols = c; }
  const rows = Math.ceil(n / cols), out = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols), inRow = row === rows - 1 ? n - row * cols : cols;
    const cw = W / cols, ch = H / rows, size = Math.min(cw, ch / 1.18) * 0.98;
    out.push({ cx: (W - inRow * cw) / 2 + (i % cols + 0.5) * cw + (rand() - 0.5) * cw * 0.08, cy: (row + 0.5) * ch + (rand() - 0.5) * ch * 0.06, size, rot: (rand() - 0.5) * 0.26 });
  }
  return out;
}
