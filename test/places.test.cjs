const test = require('node:test');
const assert = require('node:assert/strict');
const { suggest, folderMatcher } = require('../src/places.js');
const cities = [['Milan', 'Mediolan', 'IT'], ['Rome', 'Rzym', 'IT'], ['Kraków', '', 'PL']];
const H = 36e5, D = 24 * H, T = Date.UTC(2025, 4, 10, 10);
const run = (items, o = {}) => suggest({ items, cities, paths: new Map(), guess: () => null, emb: () => null, rejected: new Set(), ...o });
const img = (m) => (id) => (m[id] ? [{ c: m[id][0], p: m[id][1], label: m[id][2] || '' }] : []);

test('nazwa folderu, także odmieniona', () => {
  const f = folderMatcher(cities);
  assert.equal(f('/dane/2024/wyjazd do Mediolanu/IMG_1.jpg').city, 'Milan');
  assert.equal(f('/dane/Rzym-2023/a.jpg').city, 'Rome');
  assert.equal(f('/dane/Krakowska impreza/a.jpg'), null);
  assert.equal(f('/dane/Camera/Milan.jpg'), null);
  const g = run([{ id: 'a', t: T }], { paths: new Map([['a', '/x/Mediolan/a.mp4']]) });
  assert.deepEqual([g[0].city, g[0].level, g[0].cc], ['Milan', 'sure', 'IT']);
});
test('GPS z tych samych godzin i z tego samego dnia', () => {
  const g = run([{ id: 'g', t: T, c: 'Milan', k: 'Italy' }, { id: 'a', t: T + H }, { id: 'b', t: T + 9 * H }, { id: 'c', t: T + 5 * D }]);
  assert.deepEqual(g.map((x) => [x.city, x.level, x.ids.join()]), [['Milan', 'sure', 'a'], ['Milan', 'likely', 'b']]);
});
test('obraz: dwa zgodne ślady ciągną resztę dnia, sprzeczne nie', () => {
  const l = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, t: T + i * 6e5 }));
  const g = run(l, { guess: img({ a: [0, 0.8, 'Milan Cathedral'], b: [0, 0.5] }) });
  assert.equal(g.length, 1); assert.equal(g[0].level, 'likely'); assert.equal(g[0].ids.length, 4); assert.equal(g[0].why.image, 2); assert.deepEqual(g[0].labels, ['Milan Cathedral']);
  assert.deepEqual(run(l, { guess: img({ a: [0, 0.5], b: [1, 0.5] }) }), []);
});
test('jeden słabszy ślad to tylko zgadywanie z zaznaczonym jednym zdjęciem', () => {
  const g = run([{ id: 'a', t: T }, { id: 'b', t: T + H }], { guess: img({ a: [0, 0.7] }) });
  assert.equal(g[0].level, 'guess'); assert.deepEqual(g[0].off, ['b']);
});
test('w dniu importu setek zdjęć zaznaczone są tylko rozpoznane', () => {
  const l = Array.from({ length: 300 }, (_, i) => ({ id: 'x' + i, t: T + i * 1000 }));
  const g = run(l, { guess: img({ x1: [0, 0.9], x2: [0, 0.9] }) });
  assert.equal(g[0].ids.length - g[0].off.length, 2);
});
test('odrzucone miasto nie wraca, a wyjazd bez przerw to jedna propozycja', () => {
  const l = [0, 1, 2, 9].map((d) => ({ id: 'd' + d, t: T + d * D })), guess = () => [{ c: 0, p: 0.9, label: '' }];
  assert.deepEqual(run(l, { guess }).map((g) => g.ids.length), [3, 1]);
  assert.deepEqual(run(l, { guess, rejected: new Set(l.map((a) => a.id + '|Milan')) }), []);
});
test('taki sam kadr jak znane zdjęcie', () => {
  const v = new Float32Array([1, 0]);
  const g = run([{ id: 'a', t: T }], { emb: () => v, twins: [[{ c: 'Kraków', k: 'Poland' }, v]] });
  assert.deepEqual([g[0].city, g[0].k, g[0].why.twin], ['Kraków', 'Poland', 1]);
});
