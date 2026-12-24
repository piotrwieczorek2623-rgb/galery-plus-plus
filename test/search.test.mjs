import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseDates, Things, understand } from '../ui/search.js';

const NOW = Date.parse('2026-12-22T15:00:00Z'); // wtorek
const days = Array.from({ length: 365 * 4 + 1 }, (_, i) => Date.UTC(2023, 0, 1, 12) + i * 864e5);
const hits = (q) => { const p = parseDates(q, NOW); return p.test ? days.filter((t) => p.test({ t })).map((t) => new Date(t).toISOString().slice(0, 10)) : null; };
const same = (q, l) => assert.deepEqual(hits(q), l, q);
const fromTo = (q, a, b, n) => { const h = hits(q); assert.deepEqual([h[0], h.at(-1), h.length], [a, b, n], q); };
const july2 = ['2023-07-02', '2024-07-02', '2025-07-02', '2026-07-02'];

test('drugi lipca na wszystkie sposoby', () => {
  for (const q of ['lipiec 2', '2 lipca', '2 lip', 'lip 2', '2. lipca', '02.07', '2.7', '2/7', 'drugi lipca', 'drugiego lipca', 'lipiec drugi', '2 LIPCA', 'w dniu 2 lipca']) same(q, july2);
  for (const q of ['2 lipca 2025', 'lipiec 2 2025', '2025 lipiec 2', 'lipiec 2025 2', '2.07.2025', '02-07-2025', '2025-07-02', '2.7.25', '2 lipca 25', '2 lipca 2025 roku', '2 lipca 2025r']) same(q, ['2025-07-02']);
  same('dwudziestego drugiego grudnia 2025', ['2025-12-22']);
});
test('żadna litera w trakcie pisania „lipiec 2025” nie daje pustki', () => {
  for (const q of ['lipiec', 'lipiec 2', 'lipiec 20', 'lipiec 202', 'lipiec 2025', '2 lipca 2', '2 lipca 20', '2 lipca 202']) assert.ok((hits(q) || []).length, q);
  fromTo('lipiec 202', '2023-07-01', '2026-07-31', 124);
});
test('miesiące, lata, przedziały', () => {
  fromTo('w lipcu 2025', '2025-07-01', '2025-07-31', 31); fromTo('07.2025', '2025-07-01', '2025-07-31', 31); fromTo('2025', '2025-01-01', '2025-12-31', 365);
  fromTo('lipiec sierpień 2025', '2025-07-01', '2025-08-31', 62);
  for (const q of ['2-5 lipca 2025', 'od 2 do 5 lipca 2025', '2 - 5 lipca 2025', '2 lipca - 5 lipca 2025', '2.07.2025 - 5.07.2025']) fromTo(q, '2025-07-02', '2025-07-05', 4);
  fromTo('20 grudnia 2024 - 3 stycznia 2025', '2024-12-20', '2025-01-03', 15); fromTo('20 grudnia - 3 stycznia 2025', '2024-12-20', '2025-01-03', 15);
  fromTo('2024-2025', '2024-01-01', '2025-12-31', 731); fromTo('od lipca 2026', '2026-07-01', '2026-12-31', 184);
  assert.equal(hits('2-5 lipca').length, 16);
});
test('słownie: względem dziś, pory roku, święta, dni tygodnia', () => {
  same('dzisiaj', ['2026-12-22']); same('wczoraj', ['2026-12-21']); same('3 dni temu', ['2026-12-19']);
  fromTo('w zeszłym tygodniu', '2026-12-14', '2026-12-20', 7); fromTo('zeszły miesiąc', '2026-11-01', '2026-11-30', 30); fromTo('rok temu', '2025-01-01', '2025-12-31', 365); fromTo('2 lata temu', '2024-01-01', '2024-12-31', 366);
  fromTo('ostatnie 7 dni', '2026-12-16', '2026-12-22', 7); same('ostatni weekend', ['2026-12-19', '2026-12-20']);
  fromTo('lato 2025', '2025-06-01', '2025-08-31', 92); fromTo('zima 2024/25', '2024-12-01', '2025-02-28', 90);
  same('wigilia 2025', ['2025-12-24']); same('wielkanoc 2025', ['2025-04-19', '2025-04-20', '2025-04-21']); same('sylwester 2025', ['2025-01-01', '2025-12-31']);
  assert.equal(parseDates('lato 2025', NOW).text, 'lato 2025'); assert.equal(parseDates('lipiec 2', NOW).text, '2 lipca'); assert.equal(parseDates('2-5 lipca 2025', NOW).text, '2 lipca – 5 lipca 2025');
  same('niedziela grudzień 2026', ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27']);
});
test('to nie są daty', () => {
  assert.deepEqual(parseDates('Ola i Tomek', NOW), { test: null, text: '', words: ['ola', 'tomek'] });
  assert.deepEqual(parseDates('kot lipiec 2', NOW).words, ['kot']); assert.deepEqual(parseDates('lis', NOW).words, ['lis']); assert.deepEqual(parseDates('czerwony', NOW).words, ['czerwony']);
});

const things = new Things(JSON.parse(fs.readFileSync(new URL('../models/things.json', import.meta.url))));
const see = (q, o = {}) => understand(parseDates(q, NOW).words, { things, ...o }).map((h) => (h.unknown ? '?' + h.word : [...h.things.map((k) => things.names[k]), ...h.people, ...h.places, ...h.months.map((m) => 'm' + m)].join('+')));
test('słowa opisujące zdjęcie, z odmianą i bez ogonków', () => {
  for (const [q, r] of [['kot', 'kot'], ['koty', 'kot'], ['zdjęcia z psem', 'pies'], ['samochód', 'samochód'], ['samochod', 'samochód'], ['auto', 'samochód'], ['aut', 'samochód'], ['samochód sportowy', 'samochód sportowy'], ['zachód słońca', 'zachód słońca'], ['zachody słońca', 'zachód słońca'], ['na plaży', 'plaża'], ['pizza', 'pizza']]) assert.deepEqual(see(q), [r], q);
  assert.deepEqual(see('kot i pies'), ['kot', 'pies']); assert.deepEqual(see('gżegżółka'), ['?gzegzolka']); assert.deepEqual(see('lis'), ['lis']);
  assert.ok(understand(['sam'], { things })[0].suggest.length > 1);
});
test('osoby i miejsca nadal działają, dokładne trafienie wygrywa z początkiem wyrazu', () => {
  const o = { people: [{ id: 'Ola', words: ['ola'] }, { id: 'Marek', words: ['marek'] }], places: [{ key: 'Kotor', words: ['kotor', 'czarnogora'] }, { key: 'Kraków', words: ['krakow', 'polska'] }] };
  assert.deepEqual(see('kot', o), ['kot']); assert.deepEqual(see('koto', o), ['Kotor']); assert.deepEqual(see('ola krakowie', o), ['Ola', 'Kraków']); assert.deepEqual(see('mar', o), ['Marek+m2']);
});
test('filtr formatu pliku', async () => {
  const { apply, format, used } = await import('../ui/filters.js');
  assert.deepEqual(['jpeg', 'jpg', 'heif', 'mov', 'm2ts', 'cr2', ''].map(format), ['JPG', 'JPG', 'HEIC', 'MOV', 'MTS', 'CR2', 'Nieznany']);
  const l = [{ id: 'a', t: 0 }, { id: 'b', t: 0, v: 1 }, { id: 'c', t: 0 }], sets = new Map([['ext', new Map([['a', 'JPG'], ['b', 'MOV']])]]);
  assert.deepEqual(apply(l, { ext: 'JPG' }, sets).map((a) => a.id), ['a']);
  assert.equal(used({ ext: 'JPG', year: '', kind: 'p' }), 2);
});
