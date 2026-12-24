'use strict';
// Klient API Immicha. Zapisuje tylko dwie rzeczy: klucz API przy logowaniu i zdjęcia przenoszone do kosza (i z powrotem) na polecenie użytkownika.
const PERMISSIONS = ['asset.read', 'asset.view', 'asset.download', 'asset.delete'];

class ImmichError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function candidates(address) {
  let a = String(address || '').trim().replace(/\/+$/, '').replace(/\/api$/, '');
  if (!a) throw new ImmichError('address', 'Wpisz adres serwera.');
  const hadScheme = /^https?:\/\//i.test(a);
  if (/^[a-z]+:\/\//i.test(a) && !hadScheme) a = a.replace(/^[a-z]+:\/\//i, ''); // np. smb://192.168.1.5
  if (!hadScheme) a = 'http://' + a;
  let u;
  try { u = new URL(a); } catch { throw new ImmichError('address', 'To nie wygląda na poprawny adres serwera.'); }
  const base = (x) => x.href.replace(/\/+$/, '');
  const out = [];
  if (!u.port && u.protocol === 'http:') { const p = new URL(u.href); p.port = '2283'; if (!hadScheme) p.pathname = '/'; out.push(base(p)); }
  out.push(base(u));
  if (!hadScheme && !u.port) { const s = new URL(u.href); s.protocol = 'https:'; out.push(base(s)); }
  return out;
}

async function ping(base, fetchImpl = fetch) {
  const r = await fetchImpl(base + '/api/server/ping', { signal: AbortSignal.timeout(6000) });
  if (!r.ok) return false;
  const j = await r.json().catch(() => null);
  return j?.res === 'pong';
}

async function findServer(address, fetchImpl = fetch) {
  const list = candidates(address);
  const results = await Promise.all(list.map((b) => ping(b, fetchImpl).catch(() => false)));
  const i = results.indexOf(true);
  if (i < 0) throw new ImmichError('offline', 'Nie widzę Immicha pod tym adresem. Sprawdź, czy VPN jest włączony i czy adres się zgadza.');
  return list[i];
}

async function loginForKey(base, email, password, keyName, fetchImpl = fetch) {
  const post = (path, body, token) => fetchImpl(base + '/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(20000),
  });
  const r = await post('/auth/login', { email, password });
  if (r.status === 401 || r.status === 400) throw new ImmichError('auth', 'Zły e-mail albo hasło.');
  if (!r.ok) throw new ImmichError('server', `Serwer odmówił logowania (kod ${r.status}).`);
  const { accessToken } = await r.json();
  try {
    const k = await post('/api-keys', { name: keyName, permissions: PERMISSIONS }, accessToken);
    if (!k.ok) throw new ImmichError('server', `Nie udało się utworzyć klucza dostępu (kod ${k.status}). Zaloguj się kluczem API.`);
    return (await k.json()).secret;
  } finally {
    await post('/auth/logout', {}, accessToken).catch(() => {});
  }
}

class Immich {
  constructor(base, key) { this.base = base; this.key = key; }

  async request(path, { method = 'GET', body, headers = {}, timeout = 30000, signal } = {}) {
    const signals = [signal, timeout && AbortSignal.timeout(timeout)].filter(Boolean);
    let r;
    try {
      r = await fetch(this.base + '/api' + path, {
        method,
        headers: { 'x-api-key': this.key, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: signals.length ? AbortSignal.any(signals) : undefined,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ImmichError('offline', 'Brak połączenia z serwerem.');
    }
    if (r.status === 401) throw new ImmichError('auth', 'Klucz dostępu wygasł albo został usunięty.');
    if (r.status === 403) throw Object.assign(new ImmichError('auth', 'Klucz dostępu nie ma potrzebnych uprawnień.'), { status: 403 });
    if (!r.ok) throw Object.assign(new ImmichError('server', `Serwer odpowiedział błędem ${r.status}.`), { status: r.status });
    return r;
  }
  async json(path, opts) { return (await this.request(path, opts)).json(); }

  buckets() { return this.json('/timeline/buckets?visibility=timeline&withStacked=true'); }
  async bucket(timeBucket) {
    return unpackBucket(await this.json(`/timeline/bucket?visibility=timeline&withStacked=true&timeBucket=${encodeURIComponent(timeBucket)}`, { timeout: 60000 }));
  }
  // Z wyłączonym koszem Immich kasuje pliki od razu na dobre, więc trzeba to sprawdzić przed usuwaniem.
  async trashInfo() {
    const [f, c] = await Promise.all([this.json('/server/features'), this.json('/server/config')]);
    return { on: f.trash === true, days: Number(c.trashDays) || 0 };
  }
  // Do kosza, nigdy na stałe (force: false). Zwraca to, co się udało, bo duża paczka idzie w częściach.
  async trash(ids) {
    if (!(await this.trashInfo()).on) throw new ImmichError('notrash', 'Kosz w Immichu jest wyłączony.');
    return this.inParts(ids, (part) => this.request('/assets', { method: 'DELETE', body: { ids: part, force: false } }));
  }
  restore(ids) { return this.inParts(ids, (part) => this.request('/trash/restore/assets', { method: 'POST', body: { ids: part } })); }
  async inParts(ids, send) {
    const done = [];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      try { await send(part); } catch (e) {
        if (done.length) return { done, error: e.message };
        if (e.status === 403) throw new ImmichError('forbidden', 'Klucz dostępu nie pozwala usuwać zdjęć.');
        if (e.status === 400) throw new ImmichError('server', 'Immich odmówił. Możliwe, że któregoś z tych zdjęć już tam nie ma albo należy do kogoś innego.');
        throw e;
      }
      done.push(...part);
    }
    return { done };
  }
  // Ścieżki plików na serwerze: nazwa folderu bywa jedyną wskazówką, gdzie zrobiono zdjęcie.
  async paths(onPage) {
    const out = new Map();
    for (let page = 1; page <= 500; page++) {
      const r = (await this.json('/search/metadata', { method: 'POST', body: { page, size: 1000 }, timeout: 60000 })).assets;
      for (const a of r.items) out.set(a.id, a.originalPath || a.originalFileName || '');
      if (!onPage(out.size, r.items) || !r.nextPage || !r.items.length) break;
    }
    return out;
  }
}

// Czas trwania: do Immicha 2.x "0:00:05.123", od 3.0 milisekundy.
function parseDuration(d) {
  if (d == null) return 0;
  if (typeof d === 'number') return d / 1000;
  const p = String(d).split(':').map(parseFloat); // bywa też „0.80 s”
  return p.some(Number.isNaN) ? 0 : p.reduce((s, x) => s * 60 + x, 0);
}

// Kolumnowy bucket -> lista. `t` to czas lokalny zdjęcia zapisany tak, jakby był UTC.
function unpackBucket(b) {
  return b.id.map((id, i) => {
    let iso = b.fileCreatedAt[i];
    if (!/(z|[+-]\d\d:?\d\d)$/i.test(iso)) iso += 'Z';
    const o = { id, t: Date.parse(iso) + (b.localOffsetHours?.[i] || 0) * 3600e3, r: b.ratio?.[i] || 1 };
    if (!b.isImage[i]) { o.v = 1; o.d = parseDuration(b.duration?.[i]); }
    if (b.livePhotoVideoId?.[i]) o.m = b.livePhotoVideoId[i]; // Live Photo: id krótkiego filmu
    else if (b.isImage[i] && parseDuration(b.duration?.[i]) > 0) o.g = 1; // GIF albo inna animacja
    if (b.isFavorite[i]) o.f = 1;
    if (b.city?.[i]) o.c = b.city[i];
    if (b.country?.[i]) o.k = b.country[i];
    if (b.thumbhash?.[i]) o.h = b.thumbhash[i];
    return o;
  });
}

// Równoległe mapowanie z limitem, żeby nie zadławić Raspberry Pi.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { failed = true; throw e; }
    }
  }));
  return out;
}

module.exports = { Immich, ImmichError, findServer, loginForKey, candidates, unpackBucket, parseDuration, pool, PERMISSIONS };
