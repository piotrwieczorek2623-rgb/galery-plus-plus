'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { copyOriginals } = require('../src/copy.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kopia-'));
const client = (files) => ({ request: async (p) => { const f = files[p.split('/')[2]]; if (f instanceof Error) throw f; return new Response(f.body, { headers: { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` } }); } });
const err = (code) => Object.assign(new Error('Brak połączenia.'), { code });

test('kopiuje pod oryginalną nazwą i nie nadpisuje innych plików', async () => {
  const dir = tmp(), c = client({ a: { name: 'układ żółty.jpg', body: 'A' }, b: { name: 'układ żółty.jpg', body: 'B' }, c: { name: '../../zly.png', body: 'C' } });
  fs.writeFileSync(path.join(dir, 'układ żółty.jpg'), 'notatki');
  const r = await copyOriginals({ client: c, ids: ['a', 'b', 'c'], dir });
  assert.equal(r.n, 3);
  assert.equal(fs.readFileSync(path.join(dir, 'układ żółty.jpg'), 'utf8'), 'notatki');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['układ żółty (2).jpg', 'układ żółty (3).jpg', 'układ żółty.jpg', 'zly.png'].sort());
  // drugi raz to samo: nic nowego
  const again = await copyOriginals({ client: c, ids: ['a', 'b', 'c'], dir });
  assert.deepEqual([again.n, again.same], [0, 3]); assert.equal(fs.readdirSync(dir).length, 4);
});
test('jeden zły plik nie przerywa reszty, a brak sieci przerywa', async () => {
  const dir = tmp(), c = client({ a: err('server'), b: { name: 'b.jpg', body: 'B' }, c: err('offline'), d: { name: 'd.jpg', body: 'D' } });
  const r = await copyOriginals({ client: c, ids: ['a', 'b', 'c', 'd'], dir });
  assert.deepEqual([r.n, r.failed, r.stopped], [1, 1, 'Brak połączenia.']); assert.deepEqual(fs.readdirSync(dir), ['b.jpg']);
});
test('przerwanie i brakujący folder', async () => {
  const dir = tmp(), ac = new AbortController(), c = client({ a: { name: 'a.jpg', body: 'A' }, b: { name: 'b.jpg', body: 'B' } });
  const r = await copyOriginals({ client: c, ids: ['a', 'b'], dir, signal: ac.signal, onProgress: () => ac.abort() });
  assert.deepEqual([r.n, r.stopped], [1, 'Przerwano.']); assert.deepEqual(fs.readdirSync(dir), ['a.jpg']);
  assert.match((await copyOriginals({ client: c, ids: ['a'], dir: dir + '/nie-ma' })).stopped, /już nie ma/);
});
