'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { Things } = require('../src/things.js');

test('szukanie po obrazie: progi, pamięć wyników i jej odświeżenie', () => {
  const t = new Things(path.join(__dirname, '..', 'models'));
  assert.equal(t.dirs.length, t.dim * t.things.reduce((s, x) => s + x.t.length, 0));
  const k = t.things.findIndex((x) => x.n === 'kot'), { i, t: [[sure, maybe]] } = t.things[k];
  assert.ok(sure > maybe);
  const dir = t.dirs.subarray(i * t.dim, (i + 1) * t.dim), len = dir.reduce((s, x) => s + x * x, 0);
  const at = (score) => dir.map((x) => x * score / len); // wektor o zadanym podobieństwie do „kot”
  let reads = 0;
  const rows = (l) => function* () { reads++; yield* l; };
  const l = [{ asset: 'a', v: at(sure + 0.01) }, { asset: 'b', v: at((sure + maybe) / 2) }, { asset: 'c', v: at(maybe - 0.01) }];
  assert.deepEqual(t.seen([k], rows(l), 1), [{ sure: ['a'], maybe: ['b'] }]);
  t.seen([k], rows(l), 1); assert.equal(reads, 1);
  assert.deepEqual(t.seen([k], rows([]), 2), [{ sure: [], maybe: [] }]);
  assert.deepEqual(t.seen([99999], rows(l), 2), [{ sure: [], maybe: [] }]);
});
