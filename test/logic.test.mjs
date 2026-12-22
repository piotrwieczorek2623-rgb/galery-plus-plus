import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as L from '../ui/lib.js';
const { candidates, unpackBucket, parseDuration, pool } = createRequire(import.meta.url)('../src/immich.js');
const at = (s) => Date.parse(s + 'Z');
let n = 0;
const A = (t, o = {}) => ({ id: 'a' + n++, t: typeof t === 'string' ? at(t) : t, r: 1.33, ...o });
const run = (start, k, step, o) => Array.from({ length: k }, (_, i) => A(at(start) + i * step, o));

test('adresy: smb, samo IP, pełny URL', () => {
  assert.deepEqual(candidates('smb://192.168.1.5'), ['http://192.168.1.5:2283', 'http://192.168.1.5', 'https://192.168.1.5']);
  assert.deepEqual(candidates('http://10.0.0.2:2283/api/'), ['http://10.0.0.2:2283']);
  assert.deepEqual(candidates('https://foto.dom.pl'), ['https://foto.dom.pl']);
});
test('czas trwania w obu formatach i bucket', () => {
  assert.equal(parseDuration('0:01:05.500'), 65.5); assert.equal(parseDuration(65500), 65.5); assert.equal(parseDuration(null), 0);
  const [a] = unpackBucket({ id: ['x'], fileCreatedAt: ['2025-01-01T23:30:00.000Z'], localOffsetHours: [1], isImage: [false], isFavorite: [true], ratio: [0.5], duration: ['0:00:03.000'] });
  assert.equal(new Date(a.t).toISOString(), '2025-01-02T00:30:00.000Z'); assert.equal(a.v, 1); assert.equal(a.d, 3); assert.equal(a.f, 1);
});
test('Live Photo dostaje id swojego filmu, zwykłe zdjęcie nie', () => {
  const l = unpackBucket({ id: ['x', 'y'], fileCreatedAt: ['2025-01-01T10:00:00.000Z', '2025-01-01T10:00:00.000Z'], isImage: [true, true], isFavorite: [false, false], livePhotoVideoId: ['m', null] });
  assert.equal(l[0].m, 'm'); assert.ok(!l[0].v); assert.ok(!('m' in l[1]));
  const [old] = unpackBucket({ id: ['x'], fileCreatedAt: ['2025-01-01T10:00:00.000Z'], isImage: [true], isFavorite: [false] });
  assert.ok(!('m' in old));
});
test('pool zgłasza błąd', async () => { await assert.rejects(pool([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error('x'); })); });
test('odmiana', () => { assert.equal(L.photosN(1), '1 zdjęcie'); assert.equal(L.photosN(22), '22 zdjęcia'); assert.equal(L.photosN(12), '12 zdjęć'); assert.equal(L.photosN(5), '5 zdjęć'); });

test('gość z wesela nie jest "częstą" osobą, a partnerka i rodzina tak', () => {
  const P = (id, count, months, o = {}) => ({ id, count, months, name: '', group: '', show: '', ...o });
  const l = [P('p', 900, 30), P('w', 120, 1), P('b', 9, 5, { name: 'Babcia' }), P('r', 4, 4)];
  const ids = (x) => [x.main.map((p) => p.id).join(), x.rest.map((p) => p.id).join()];
  assert.deepEqual(ids(L.splitPeople(l, 20)), ['p,b', 'w,r']);
  assert.deepEqual(ids(L.splitPeople([P('p', 900, 30, { show: 'no' }), P('w', 120, 1, { show: 'yes' })], 20)), ['w', 'p']);
});
test('best: bez serii i zrzutów ekranu, z ulubionymi, chronologicznie', () => {
  const items = [...run('2025-05-01T10:00:00', 30, 2000), A('2025-05-01T12:00:00', { f: 1 }), A('2025-05-01T13:00:00', { r: 0.46 }), ...run('2025-05-02T10:00:00', 10, 3600e3)];
  const b = L.best(items, 8);
  assert.ok(b.length <= 8 && b.length >= 6); assert.ok(b.some((x) => x.f)); assert.ok(!b.some((x) => x.r < 0.5));
  assert.deepEqual(b.map((x) => x.t), b.map((x) => x.t).sort((p, q) => p - q));
  assert.equal(L.best(items.slice(0, 2), 8).length, 2);
});
test('tego dnia: dokładnie i przez Nowy Rok', () => {
  const now = at('2026-12-22T12:00:00');
  const r = L.onThisDay([...run('2025-12-22T10:00:00', 5, 6e5), ...run('2023-12-20T10:00:00', 6, 6e5), ...run('2026-12-22T08:00:00', 9, 6e4)], now);
  assert.deepEqual(r.map((m) => m.title), ['Rok temu', '3 lata temu o tej porze']);
  const ny = L.onThisDay(run('2024-12-31T10:00:00', 6, 6e5), at('2026-01-02T12:00:00'));
  assert.equal(ny.length, 1); assert.equal(ny[0].title, 'Rok temu o tej porze');
});
test('podróże: zagranica po polsku, dom pominięty, zdjęcia bez GPS dołączone', () => {
  const home = Array.from({ length: 60 }, (_, i) => A(at('2025-01-01T12:00:00') + i * 3 * L.DAY, { c: 'Kraków', k: 'Poland' }));
  const trip = [...run('2025-07-10T09:00:00', 10, 36e5, { c: 'Rome', k: 'Italy' }), ...run('2025-07-12T09:00:00', 8, 36e5, { c: 'Naples', k: 'Italy' }), ...run('2025-07-11T09:00:00', 4, 36e5)];
  const gdansk = run('2025-08-10T09:00:00', 14, 36e5, { c: 'Gdańsk', k: 'Poland' });
  const t = L.findTrips([...home, ...trip, ...gdansk]);
  assert.deepEqual(t.map((x) => x.title), ['Gdańsk', 'Włochy']); assert.equal(t[1].all.length, 22);
});
test('okresy: bieżący rok dopiero w grudniu', () => {
  const l = run('2026-03-01T10:00:00', 60, 36e5 * 7);
  assert.equal(L.periods(l, at('2026-06-01T00:00:00')).years.length, 0);
  assert.equal(L.periods(l, at('2026-12-22T00:00:00')).years[0].title, 'Rok 2026');
  assert.equal(L.periods(run('2025-12-20T10:00:00', 40, 36e5 * 20), at('2026-12-22T00:00:00')).seasons[0].title, 'Zima 2025/26');
});
test('mozaika wypełnia cały kadr', () => {
  for (const k of [1, 2, 5, 9, 16]) {
    const c = L.mosaic(Array.from({ length: k }, (_, i) => (i % 2 ? 0.75 : 1.5)), 1.5, 1, L.rng(3));
    assert.ok(Math.abs(c.reduce((s, x) => s + x.w * x.h, 0) - 1.5) < 1e-9);
  }
});
