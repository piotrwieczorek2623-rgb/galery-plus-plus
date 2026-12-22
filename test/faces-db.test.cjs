const test = require('node:test');
const assert = require('node:assert/strict');
const { FaceDb, DIM } = require('../src/faces.js');
const base = (k) => { const v = new Float32Array(DIM); v[k] = 1; return v; };
const near = (k, e = 0.3) => { const v = base(k); v[100 + Math.floor(Math.random() * 300)] = e; const n = Math.hypot(...v); return v.map((x) => x / n); };
const F = (k, o = {}) => ({ x1: 0, y1: 0, x2: 60, y2: 60, good: true, q: 100, emb: near(k), ...o });
const S = { w: 100, h: 100 };
const T = (i) => Date.UTC(2025, i % 12, 3);

test('grupuje, łączy, odłącza i pamięta decyzje', () => {
  const db = new FaceDb(':memory:');
  for (let i = 0; i < 6; i++) db.add('a' + i, T(i), i % 2 ? [F(1), F(2)] : [F(1)], S);
  let p = db.people();
  assert.deepEqual(p.map((x) => [x.count, x.months]), [[6, 6], [3, 3]]);
  const [a, b] = p.map((x) => x.id);
  assert.equal(db.pairs([a, b]).length, 0);
  db.set(b, { name: ' Ola ', group: 'Rodzina' });
  assert.equal(db.people()[1].name, 'Ola');
  // odłączone zdjęcie nie wraca samo do tej osoby
  db.detach(a, ['a0']); db.regroup();
  assert.ok(!db.assets(a).includes('a0'));
  db.merge(a, b);
  p = db.people();
  assert.equal(p.length, 1); assert.equal(p[0].name, 'Ola'); assert.equal(p[0].group, 'Rodzina');
  assert.equal(db.prune(new Set(['a1'])).length, 5 + 2);
  assert.deepEqual(db.todo([['a1', 0], ['a2', 0]]), [['a2', 0]]);
});
test('dwie podobne twarze na jednym zdjęciu to dwie osoby', () => {
  const db = new FaceDb(':memory:');
  db.add('x', T(0), [F(1), F(1)], S);
  assert.equal(new Set(db.inAsset('x').map((f) => f.person)).size, 2);
});
test('słaba twarz nie zakłada nowej osoby', () => {
  const db = new FaceDb(':memory:');
  db.add('x', T(0), [F(1, { good: false })], S);
  assert.equal(db.inAsset('x').length, 0);
  db.add('y', T(1), [F(1)], S); db.regroup();
  assert.equal(db.inAsset('x').length, 1);
});
test('nie łączy osób oznaczonych jako różne', () => {
  const db = new FaceDb(':memory:');
  db.add('x', T(0), [F(1), F(1)], S);
  const [a, b] = db.inAsset('x').map((f) => f.person);
  db.notSame(a, b);
  db.add('y', T(1), [F(1)], S); db.add('z', T(2), [F(1)], S); db.regroup();
  assert.ok(db.cent.has(a) && db.cent.has(b));
});
