// Rozumienie zapytań: daty po polsku, słowa opisujące to, co widać, osoby i miejsca. Bez DOM, żeby dało się testować.
import { plain, fmt, DAY } from './lib.js';

const MONTHS = ['styczen stycznia styczniu', 'luty lutego lutym', 'marzec marca marcu', 'kwiecien kwietnia kwietniu', 'maj maja maju', 'czerwiec czerwca czerwcu', 'lipiec lipca lipcu', 'sierpien sierpnia sierpniu', 'wrzesien wrzesnia wrzesniu', 'pazdziernik pazdziernika pazdzierniku', 'listopad listopada listopadzie', 'grudzien grudnia grudniu'].map((s) => s.split(' '));
const ORD = ['pierwsz', 'drug', 'trzec', 'czwart', 'piat', 'szost', 'siodm', 'osm', 'dziewiat', 'dziesiat', 'jedenast', 'dwunast', 'trzynast', 'czternast', 'pietnast', 'szesnast', 'siedemnast', 'osiemnast', 'dziewietnast', 'dwudziest', 'trzydziest'];
const SEASONS = [[/^(wiosn[aeyo]|wiosenn\w+)$/, 'wiosna', [2, 3, 4]], [/^(lato|latem|lecie|letni\w*)$/, 'lato', [5, 6, 7]], [/^(jesien|jesieni|jesienia|jesienn\w+)$/, 'jesień', [8, 9, 10]], [/^(zim[aeyo]|zimie|zimow\w+)$/, 'zima', [11, 0, 1]]];
const WEEK = [[/^niedziel[aeiy]$/, 'niedziela'], [/^poniedzial(ek|ku|ki)$/, 'poniedziałek'], [/^wtor(ek|ku|ki)$/, 'wtorek'], [/^srod([aey]|zie)$/, 'środa'], [/^czwart(ek|ku|ki)$/, 'czwartek'], [/^piat(ek|ku|ki)$/, 'piątek'], [/^sobot([aey]|cie)$/, 'sobota']];
const HOURS = [[/^(rano|poran\w+)$/, 'rano', (h) => h >= 5 && h < 11], [/^poludni(e|em|u)$/, 'w południe', (h) => h >= 11 && h < 14], [/^popoludni\w+$/, 'po południu', (h) => h >= 12 && h < 18], [/^(wieczor|wieczorem|wieczory|wieczoru)$/, 'wieczorem', (h) => h >= 18 && h < 23], [/^(noc|nocy|noca|noce)$/, 'w nocy', (h) => h >= 22 || h < 5]];
const FEASTS = [['boze narodzenie|bozego narodzenia|swieta|swiat|swietach', 'Boże Narodzenie', [12, 24], [12, 26]], ['wigilia|wigilie|wigilii', 'Wigilia', [12, 24], [12, 24]], ['sylwester|sylwestra|sylwestrze', 'sylwester', [12, 31], [1, 1]], ['nowy rok', 'Nowy Rok', [1, 1], [1, 1]], ['trzech kroli', 'Trzech Króli', [1, 6], [1, 6]],
  ['walentynki|walentynkach', 'walentynki', [2, 14], [2, 14]], ['dzien kobiet', 'Dzień Kobiet', [3, 8], [3, 8]], ['majowka|majowke|majowki|majowce', 'majówka', [4, 29], [5, 5]], ['dzien matki', 'Dzień Matki', [5, 26], [5, 26]], ['dzien dziecka', 'Dzień Dziecka', [6, 1], [6, 1]], ['wakacje|wakacji|wakacjach', 'wakacje', [6, 20], [8, 31]],
  ['wszystkich swietych', 'Wszystkich Świętych', [11, 1], [11, 1]], ['andrzejki|andrzejkach', 'andrzejki', [11, 29], [11, 30]], ['mikolajki|mikolajkach', 'mikołajki', [12, 6], [12, 6]], ['wielkanoc|wielkanocy|wielkanocne', 'Wielkanoc', -1, 1], ['tlusty czwartek', 'tłusty czwartek', -52, -52], ['boze cialo|bozego ciala', 'Boże Ciało', 60, 60]];
const FILL = new Set('w we z ze na i oraz a o do od dnia dniu dzien rok roku r r. zdjecia zdjecie zdjec pokaz moje moj przy u ktorym gdzie jest sa jakis cos'.split(' '));
const UTC = Date.UTC, day0 = (t) => Math.floor(t / DAY) * DAY;
const dayName = (d, m) => fmt(UTC(2024, m, d), { day: 'numeric', month: 'long' });
const monName = (m) => fmt(UTC(2024, m, 5), { month: 'long' });
const full = (t) => fmt(t, { day: 'numeric', month: 'long', year: 'numeric' });

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, (h + l - 7 * m + 114) % 31 + 1);
}
function monthOf(w) { // pełna nazwa albo jej początek
  if (!w || w.length < 3) return null;
  const e = MONTHS.findIndex((f) => f.includes(w));
  if (e >= 0) return { m: e, exact: true };
  const p = MONTHS.findIndex((f) => f.some((x) => x.startsWith(w)));
  return p >= 0 ? { m: p, exact: false } : null;
}
function ordinal(w, next) { // „drugi”, „dwudziestego drugiego”
  const one = (x) => { const m = /^(.+?)(y|i|a|ego|iego|ej|iej)$/.exec(x || ''); const i = m ? ORD.findIndex((o) => o === m[1] || o + 'i' === m[1]) : -1; return i < 0 ? 0 : i < 20 ? i + 1 : 30; };
  const a = one(w), b = one(next);
  if (!a) return null;
  return a >= 20 && b && b < 10 && a + b <= 31 ? { d: a + b, used: 2 } : { d: a, used: 1 };
}
const number = (w) => { const m = /^(\d{1,2})(\.|go|ego|ty|szy|gi|ci)?$/.exec(w || ''); return m && +m[1] >= 1 && +m[1] <= 31 ? +m[1] : null; };
const isYear = (w) => { const m = /^((?:19|20)\d\d)(r\.?)?$/.exec(w || ''); return m ? +m[1] : null; };
const year2 = (s) => (s.length === 4 ? +s : 2000 + +s);

// Punkt w czasie od słowa `i`: {d?, m?, y?, used}
function point(w, i) {
  const s = w[i];
  if (!s) return null;
  let x;
  if ((x = /^(\d{4})[-./](\d{1,2})(?:[-./](\d{1,2}))?$/.exec(s)) && +x[2] >= 1 && +x[2] <= 12 && isYear(x[1])) return { y: +x[1], m: x[2] - 1, d: x[3] ? +x[3] : null, used: 1 };
  if ((x = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})r?$/.exec(s)) && +x[2] >= 1 && +x[2] <= 12) return { d: +x[1], m: x[2] - 1, y: year2(x[3]), used: 1 };
  if ((x = /^(\d{1,2})[./](\d{1,2})[./](\d|\d{3})$/.exec(s)) && +x[2] >= 1 && +x[2] <= 12) return { d: +x[1], m: x[2] - 1, part: x[3], used: 1 }; // rok w trakcie pisania
  if ((x = /^(\d{1,2})[./](\d{4})$/.exec(s)) && +x[1] >= 1 && +x[1] <= 12 && isYear(x[2])) return { m: x[1] - 1, y: +x[2], used: 1 };
  if ((x = /^(\d{1,2})[./](\d{1,2})[./]?$/.exec(s)) && +x[1] >= 1 && +x[1] <= 31 && +x[2] >= 1 && +x[2] <= 12) return withYear({ d: +x[1], m: x[2] - 1, used: 1 }, w, i);
  const o = number(s) ? { d: number(s), used: 1 } : ordinal(s, w[i + 1]);
  if (o) { const m = monthOf(w[i + o.used]); if (m) return withYear({ d: o.d, m: m.m, used: o.used + 1 }, w, i); }
  const m = monthOf(s);
  if (m) {
    const n = number(w[i + 1]) ? { d: number(w[i + 1]), used: 1 } : ordinal(w[i + 1], w[i + 2]);
    // „lipiec 2 sierpnia” to lipiec i drugi sierpnia, a nie drugi lipca
    if (n && !monthOf(w[i + 1 + n.used])) return withYear({ m: m.m, d: n.d, used: 1 + n.used }, w, i);
    return withYear({ m: m.m, used: 1, weak: !m.exact }, w, i);
  }
  const y = isYear(s);
  return y ? { y, used: 1 } : null;
}
function withYear(p, w, i) {
  let k = i + p.used;
  if (w[k] === 'roku' || w[k] === 'rok') k++;
  const y = isYear(w[k]);
  if (y) return { ...p, y, used: k - i + 1, weak: false };
  if (p.d && /^\d{2,3}$/.test(w[k] || '')) return { ...p, part: w[k], used: k - i + 1 };
  if (!p.d && /^\d{3}$/.test(w[k] || '')) return { ...p, part: w[k], used: k - i + 1, weak: false };
  return p;
}
const start = (p, y) => UTC(y, p.m ?? 0, p.d ?? 1);
const end = (p, y) => (p.d ? UTC(y, p.m, p.d) + DAY : p.m != null ? UTC(y, p.m + 1, 1) : UTC(y + 1, 0, 1)) - 1;
const pointText = (p) => [p.d ? dayName(p.d, p.m) : p.m != null ? monName(p.m) : '', p.y || (p.part ? p.part + '…' : '')].filter(Boolean).join(' ');
const inPart = (y, part) => !part || String(y).startsWith(part) || (part.length === 2 && y % 100 === +part);
const pointTest = (p) => (t, d) => (p.d == null || d.getUTCDate() === p.d) && (p.m == null || d.getUTCMonth() === p.m) && (p.y == null || d.getUTCFullYear() === p.y) && inPart(d.getUTCFullYear(), p.part);
const span = (a, b) => (t) => t >= a && t <= b;
function yearly(a, b) { // przedział powtarzany co roku, także przez Nowy Rok; miesiące od 0
  const k = (m, d) => m * 100 + d, x = k(...a), y = k(...b);
  return (t, d) => { const z = k(d.getUTCMonth(), d.getUTCDate()); return x <= y ? z >= x && z <= y : z >= x || z <= y; };
}

function range(a, b) {
  if (a.m == null && b.m == null) return { test: span(start(a, a.y), end(b, b.y)), text: `${a.y}–${b.y}` };
  if (b.y || a.y) {
    const by = b.y || (b.m < a.m ? a.y + 1 : a.y), ay = a.y || ((a.m ?? 0) > (b.m ?? 11) ? by - 1 : by);
    return { test: span(start(a, ay), end(b, by)), text: `${pointText({ ...a, y: ay === by ? null : ay })} – ${pointText({ ...b, y: by })}` };
  }
  return { test: yearly([a.m, a.d || 1], [b.m, b.d || 31]), text: `${pointText(a)} – ${pointText(b)}` };
}
function relative(w, i, now) {
  const today = day0(now), D = new Date(now), y = D.getUTCFullYear(), m = D.getUTCMonth(), week = today - ((D.getUTCDay() + 6) % 7) * DAY;
  const out = (used, a, b, text) => ({ used, test: span(a, b - 1), text });
  const unit = (u, back, used) => {
    if (/^(dzien|dni|dnia)$/.test(u)) return out(used, today - back * DAY, today - back * DAY + DAY, full(today - back * DAY));
    if (/^(tydzien|tygodni|tygodnie|tygodniu|tygodnia)$/.test(u)) return out(used, week - back * 7 * DAY, week - back * 7 * DAY + 7 * DAY, `${dayName(new Date(week - back * 7 * DAY).getUTCDate(), new Date(week - back * 7 * DAY).getUTCMonth())} – ${full(week - back * 7 * DAY + 6 * DAY)}`);
    if (/^(miesiac|miesiace|miesiecy|miesiacu|miesiaca)$/.test(u)) return out(used, UTC(y, m - back, 1), UTC(y, m - back + 1, 1), fmt(UTC(y, m - back, 5), { month: 'long', year: 'numeric' }));
    if (/^(rok|roku|lata|lat)$/.test(u)) return out(used, UTC(y - back, 0, 1), UTC(y - back + 1, 0, 1), String(y - back));
    if (/^weekend\w*$/.test(u)) { const s = week + 5 * DAY - back * 7 * DAY; return out(used, s, s + 2 * DAY, `weekend ${full(s)}`); }
    return null;
  };
  if (/^dzis(iaj)?$/.test(w[i])) return out(1, today, today + DAY, 'dzisiaj');
  if (w[i] === 'wczoraj') return out(1, today - DAY, today, 'wczoraj');
  if (w[i] === 'przedwczoraj') return out(1, today - 2 * DAY, today - DAY, 'przedwczoraj');
  if (w[i + 1] === 'temu') { const u = unit(w[i], 1, 2); if (u) return u; }
  if (/^\d{1,3}$/.test(w[i]) && w[i + 2] === 'temu') { const u = unit(w[i + 1], +w[i], 3); if (u) return u; }
  if (/^(ostatni\w*)$/.test(w[i]) && /^\d{1,3}$/.test(w[i + 1] || '')) {
    const n = +w[i + 1], u = w[i + 2] || '', from = /^d/.test(u) ? today - (n - 1) * DAY : /^tyg/.test(u) ? today - n * 7 * DAY : /^mies/.test(u) ? UTC(y, m - n, D.getUTCDate()) : /^lat/.test(u) ? UTC(y - n, m, D.getUTCDate()) : null;
    if (from != null) return out(3, from, today + DAY, `od ${full(from)}`);
  }
  if (/^(zeszl|ostatni|poprzedni|ubiegl|minion)\w*$/.test(w[i]) && w[i + 1]) { const u = unit(w[i + 1], /^weekend/.test(w[i + 1]) && today >= week + 5 * DAY && /^ostatni/.test(w[i]) ? 0 : 1, 2); if (u) return u; }
  if (/^(ten|tym|tego|biezac\w+)$/.test(w[i]) && w[i + 1]) return unit(w[i + 1], 0, 2);
  return null;
}
function feast(w, i) {
  for (const [names, text, a, b] of FEASTS) for (const n of names.split('|')) {
    const p = n.split(' ');
    if (!p.every((x, k) => w[i + k] === x)) continue;
    const test = Array.isArray(a) ? yearly([a[0] - 1, a[1]], [b[0] - 1, b[1]]) : (t, d) => { const e = easter(d.getUTCFullYear()); return t >= e + a * DAY && t < e + (b + 1) * DAY; };
    return { used: p.length, test, text };
  }
  return null;
}

// Zwraca {test(asset) | null, text, words}: warunek na datę, jak go rozumiemy i słowa, które nie są datą.
export function parseDates(q, now) {
  const w = plain(q).replace(/[–—]/g, '-').replace(/\s+-\s+/g, ' - ').split(/[\s,;]+/).filter(Boolean), words = [], when = [], points = [], years = [], also = [], text = [];
  for (let i = 0; i < w.length;) {
    let x, r = relative(w, i, now) || feast(w, i);
    if (r) { when.push(r.test); text.push(r.text); i += r.used; continue; }
    // przedziały: „2-5 lipca”, „od 2 do 5 lipca”, „2020-2023”, „2 lipca - 3 sierpnia”
    const from = w[i] === 'od' || w[i] === 'miedzy' ? 1 : 0, a0 = i + from;
    if ((x = /^(\d{1,2})-(\d{1,2})$/.exec(w[i])) && monthOf(w[i + 1])) { const b = point([x[2], ...w.slice(i + 1)], 0); r = range({ d: +x[1], m: b.m }, b); when.push(r.test); text.push(r.text); i += b.used; continue; }
    if ((x = /^(\d{4})-(\d{4})$/.exec(w[i])) && isYear(x[1]) && isYear(x[2])) { r = range({ y: +x[1] }, { y: +x[2] }); when.push(r.test); text.push(r.text); i++; continue; }
    const sep = (k) => w[k] === '-' || (w[k] === 'do') || (from && w[k] === 'a');
    if (number(w[a0]) && sep(a0 + 1)) { const b = point(w, a0 + 2); if (b?.d && b.m != null) { r = range({ d: number(w[a0]), m: b.m }, b); when.push(r.test); text.push(r.text); i = a0 + 2 + b.used; continue; } }
    const p = point(w, a0);
    if (p && sep(a0 + p.used)) { const b = point(w, a0 + p.used + 1); if (b && (p.m != null) === (b.m != null)) { r = range(p, b); when.push(r.test); text.push(r.text); i = a0 + p.used + 1 + b.used; continue; } }
    if (from && p) { // „od lipca 2025” bez końca
      const y = p.y || new Date(now).getUTCFullYear(), s = start(p, y); when.push((t) => t >= s); text.push('od ' + pointText({ ...p, y })); i = a0 + p.used; continue;
    }
    if ((x = SEASONS.find(([re]) => re.test(w[i])))) {
      const z = /^((?:19|20)\d\d)\/(\d{2}|\d{4})$/.exec(w[i + 1] || '');
      if (z && x[1] === 'zima') { const s = UTC(+z[1], 11, 1), e = UTC(+z[1] + 1, 2, 1) - 1; when.push(span(s, e)); text.push(`zima ${z[1]}/${z[2]}`); i += 2; continue; }
      also.push((t, d) => x[2].includes(d.getUTCMonth())); text.push(x[1]); i++; continue;
    }
    if (/^weekend\w*$/.test(w[i])) { also.push((t, d) => d.getUTCDay() % 6 === 0); text.push('weekend'); i++; continue; }
    if ((x = WEEK.findIndex(([re]) => re.test(w[i]))) >= 0) { const k = x; also.push((t, d) => d.getUTCDay() === k); text.push(WEEK[k][1]); i++; continue; }
    if ((x = HOURS.find(([re]) => re.test(w[i])))) { const f = x[2]; when.push((t, d) => f(d.getUTCHours())); text.push(x[1]); i++; continue; }
    if (p && !p.weak) { if (p.m == null) { years.push(p.y); text.push(p.y); } else { points.push(p); text.push(pointText(p)); } i += p.used; continue; }
    const last = points.at(-1), n = number(w[i]);
    if (last && !last.d && n) { last.d = n; text.splice(0, text.length, ...text.map((s) => (s === pointText({ ...last, d: null }) ? pointText(last) : s))); i++; continue; } // „lipiec 2025 2”
    if (n && !monthOf(w[i + 1])) { also.push((t, d) => d.getUTCDate() === n); text.push(`${n}. dzień miesiąca`); i++; continue; }
    if (/^(19|20)\d$/.test(w[i])) { const s = w[i]; also.push((t, d) => String(d.getUTCFullYear()).startsWith(s)); text.push(s + '…'); i++; continue; }
    if (!FILL.has(w[i]) && w[i] !== '-') words.push(w[i]);
    i++;
  }
  // „lipiec sierpień 2025”: rok dotyczy obu miesięcy
  const lone = points.length > 1 && points.at(-1).y && points.slice(0, -1).every((p) => !p.y) ? points.at(-1).y : null;
  if (lone) for (const p of points) p.y = lone;
  const tests = [...when, ...also];
  if (points.length) { const l = points.map(pointTest); tests.push((t, d) => l.some((f) => f(t, d))); }
  if (years.length) tests.push((t, d) => years.includes(d.getUTCFullYear()));
  const pretty = text.map(String).reduce((s, x) => s + (!s ? '' : /^\d{4}$/.test(x) && !/\d{4}$/.test(s) ? ' ' : ', ') + x, '');
  return { test: tests.length ? (a) => { const d = new Date(a.t); return tests.every((f) => f(a.t, d)); } : null, text: pretty, words };
}

/* ---------- to, co widać ---------- */
// data: {things: [{n, a: [synonimy]}], forms: {wyraz: [odmiana bez ogonków]}}
export class Things {
  constructor({ things, forms }) {
    this.names = things.map((x) => x.n); this.first = new Map(); this.phrases = [];
    things.forEach((x, k) => [x.n, ...x.a].forEach((name) => {
      const p = { k, name, words: name.split(' ').map((s) => new Set([plain(s), ...(forms[s] || [])])) };
      this.phrases.push(p);
      for (const f of p.words[0]) { if (!this.first.has(f)) this.first.set(f, []); this.first.get(f).push(p); }
    }));
  }
  at(words, i) { // najdłuższe hasło zaczynające się w tym miejscu
    let best = null;
    for (const p of this.first.get(words[i]) || []) if (p.words.every((s, j) => s.has(words[i + j])) && (!best || p.words.length > best.used)) best = { k: p.k, name: p.name, used: p.words.length };
    if (best) best.all = [...new Set(this.first.get(words[i]).filter((p) => p.words.length === best.used && p.words.every((s, j) => s.has(words[i + j]))).map((p) => p.k))];
    return best;
  }
  starting(w) { // podpowiedzi w trakcie pisania
    if (w.length < 3) return [];
    const out = new Map();
    for (const p of this.phrases) if (!out.has(p.k) && plain(p.name).startsWith(w)) out.set(p.k, p.name);
    return [...out].map(([k, name]) => ({ k, name })).sort((a, b) => a.name.length - b.name.length);
  }
}

const near = (w, name, keep) => { let i = 0; while (i < w.length && w[i] === name[i]) i++; return i >= Math.max(3, name.length - keep) && w.length - i <= 3; };
// Każde słowo: najpierw dokładne trafienia, potem początki wyrazów, na końcu odmiana („w Krakowie”).
export function understand(words, { things, people = [], places = [] }) {
  const out = [];
  for (let i = 0; i < words.length;) {
    const w = words[i], t = things?.at(words, i);
    const hit = { word: w, things: t ? t.all : [], people: people.filter((p) => p.words.includes(w)).map((p) => p.id), places: places.filter((p) => p.words.includes(w)).map((p) => p.key), months: [], kind: /^(film|filmy|filmow|filmik\w*|wideo|video)$/.test(w) ? 'v' : /^ulubion\w+$/.test(w) ? 'f' : w === 'live' ? 'm' : /^gif(y|a|ow|ami|em)?$/.test(w) ? 'g' : null, name: t?.name };
    const any = () => hit.things.length || hit.people.length || hit.places.length || hit.kind || hit.months.length;
    if (!any()) {
      hit.people = people.filter((p) => p.words.some((x) => x.startsWith(w))).map((p) => p.id);
      if (w.length > 1) hit.places = places.filter((p) => p.words.some((x) => x.startsWith(w))).map((p) => p.key);
      const m = monthOf(w); if (m) hit.months = [m.m];
      if (w.length > 3 && 'ulubione'.startsWith(w)) hit.kind = 'f';
      const s = things?.starting(w) || [];
      if (s.length === 1) { hit.things = [s[0].k]; hit.name = s[0].name; } else hit.suggest = s.slice(0, 8);
    }
    if (!any()) {
      hit.people = people.filter((p) => p.words.some((x) => near(w, x, 1))).map((p) => p.id);
      hit.places = places.filter((p) => p.words.some((x) => x.length > 3 && near(w, x, 2))).map((p) => p.key);
    }
    hit.unknown = !any();
    out.push(hit); i += t ? t.used : 1;
  }
  return out;
}
