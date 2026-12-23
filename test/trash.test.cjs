'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Immich } = require('../src/immich.js');
const { FaceDb, DIM } = require('../src/faces.js');

async function server(answer) {
  const log = [], s = http.createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; const x = { path: q.method + ' ' + q.url, body: b && JSON.parse(b) }; log.push(x); const [code, o] = answer(x); r.writeHead(code); r.end(o ? JSON.stringify(o) : undefined); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { log, c: new Immich('http://127.0.0.1:' + s.address().port, 'k'), close: () => { s.closeAllConnections(); s.close(); } };
}
const info = (x, trash) => (x.path.endsWith('/features') ? [200, { trash }] : x.path.endsWith('/config') ? [200, { trashDays: 30 }] : null);

test('usuwa tylko do kosza, w częściach', async () => {
  const s = await server((x) => info(x, true) || [204]);
  const r = await s.c.trash(Array.from({ length: 1100 }, (_, i) => 'a' + i));
  const del = s.log.filter((x) => x.path === 'DELETE /api/assets');
  assert.deepEqual(del.map((x) => [x.body.ids.length, x.body.force]), [[500, false], [500, false], [100, false]]);
  assert.equal(r.done.length, 1100); s.close();
});
test('przy wyłączonym koszu nie wysyła usuwania', async () => {
  const s = await server((x) => info(x, false) || [204]);
  await assert.rejects(s.c.trash(['a']), { code: 'notrash' });
  assert.ok(!s.log.some((x) => x.path.startsWith('DELETE'))); s.close();
});
test('brak uprawnień i częściowy błąd', async () => {
  let n = 0;
  const s = await server((x) => info(x, true) || (n++ ? [500] : [204]));
  const r = await s.c.trash(Array.from({ length: 600 }, (_, i) => 'a' + i));
  assert.equal(r.done.length, 500); assert.ok(r.error); s.close();
  const t = await server((x) => info(x, true) || [403]);
  await assert.rejects(t.c.trash(['a']), { code: 'forbidden' }); t.close();
});
test('osoba usunięta z Osób zostaje usunięta, też po porządkach', () => {
  const db = new FaceDb(':memory:'), F = (k) => { const v = new Float32Array(DIM); v[k] = 1; return { x1: 0, y1: 0, x2: 60, y2: 60, good: true, q: 100, emb: v }; }, S = { w: 100, h: 100 };
  for (let i = 0; i < 4; i++) db.add('a' + i, Date.UTC(2025, i), [F(1)], S);
  const [p] = db.people();
  db.set(p.id, { show: 'gone' });
  db.add('nowe', Date.UTC(2025, 6), [F(1)], S); db.regroup();
  const l = db.people();
  assert.equal(l.length, 1); assert.equal(l[0].show, 'gone'); assert.equal(l[0].count, 5);
});
