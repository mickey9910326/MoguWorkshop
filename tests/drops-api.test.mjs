import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { openTestDb } from './d1.mjs';
import { handleDrops, resetRateLimit, perHourFrom } from '../src/drops/api.js';
import worker from '../src/worker.js';

const SEED = '1f8b3c5d7e9a0b2c4d6e8f01234567899876543210fedcba0123456789abcdef';
const priv = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(SEED, 'hex')]),
  format: 'der', type: 'pkcs8',
});
const PUB = Buffer.from(createPublicKey(priv).export({ format: 'jwk' }).x, 'base64url').toString('hex');
const NOW = 1_796_635_900_000;

function makeCode(userId, issuedAt = Math.floor(NOW / 1000) - 60) {
  const name = Buffer.from('tester');
  const head = Buffer.alloc(12);
  head.writeUInt32BE(issuedAt, 0);
  head.writeBigUInt64BE(BigInt(userId), 4);
  const payload = Buffer.concat([head, name]);
  return 'MOGUGI-' + Buffer.concat([payload, sign(null, payload, priv)]).toString('base64url');
}

function memCache() {
  const m = new Map();
  return {
    m,
    match: async (k) => m.get(k.url ?? k)?.clone(),
    put: async (k, r) => { m.set(k.url ?? k, r); },
  };
}

function setup() {
  resetRateLimit();
  const db = openTestDb();
  const cache = memCache();
  const pending = [];
  const env = { DB: db, MOGUGI_PUBKEY_HEX: PUB, UPLOAD_INTERVAL_SEC: '30' };
  const ctx = { waitUntil: (p) => pending.push(p) };
  const call = async (req) => {
    const res = await handleDrops(req, env, ctx, { now: () => NOW, cache });
    await Promise.all(pending);
    return res;
  };
  return { db, cache, env, ctx, call };
}

const TEXT = '範例玩家獲得索菲毛線編織假髮(男性用)道具.';
function report(body, code = makeCode('42')) {
  return new Request('https://x.test/api/drops/report', {
    method: 'POST',
    headers: code ? { Authorization: code } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const good = () => ({ v: 1, server: '娜歐', clientNow: NOW - 5000, items: [{ at: NOW - 6000, text: TEXT }] });

test('report happy path', async () => {
  const { call, db } = setup();
  const res = await call(report(good()));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  const j = await res.json();
  assert.equal(j.accepted + j.dropped, 1);
  assert.equal(j.nextAfterSec, 30);
  if (j.accepted) assert.equal((await db.prepare('SELECT count(*) AS c FROM drops').first()).c, 1);
});

test('NEW_PER_HOUR env falls back to 500 when not a positive number', () => {
  for (const v of [undefined, '', 'abc', '0', '-5', '2.5']) assert.equal(perHourFrom({ NEW_PER_HOUR: v }), 500, String(v));
  assert.equal(perHourFrom({}), 500);
  assert.equal(perHourFrom({ NEW_PER_HOUR: '120' }), 120);
});

test('upload honours NEW_PER_HOUR', async () => {
  const { call, env } = setup();
  env.NEW_PER_HOUR = '2';
  const items = [0, 1, 2].map((i) => ({ at: NOW - 6000 - i * 10, text: `p${i}${TEXT}` }));
  const res = await call(report({ ...good(), items }));
  const j = await res.json();
  assert.equal(j.accepted, 2);
  assert.equal(j.dropped, 1);
});

test('bad / expired code is 401, banned is 403, repeat within 20s is 429', async () => {
  let t = setup();
  assert.equal((await t.call(report(good(), 'MOGUGI-abc'))).status, 401);
  assert.equal((await t.call(report(good(), null))).status, 401);
  assert.equal((await t.call(report(good(), makeCode('42', 1000)))).status, 401);

  t = setup();
  await t.db.prepare('INSERT INTO banned (user_id, reason, at) VALUES (?, ?, ?)').bind('42', 'x', 1).run();
  assert.equal((await t.call(report(good()))).status, 403);

  t = setup();
  assert.equal((await t.call(report(good()))).status, 200);
  assert.equal((await t.call(report(good()))).status, 429);
  assert.equal((await t.call(report(good(), makeCode('43')))).status, 200);
});

test('bad body is 400', async () => {
  const { call } = setup();
  for (const body of [
    { ...good(), v: 2 },
    { ...good(), server: '台北' },
    { ...good(), items: Array.from({ length: 201 }, () => ({ at: NOW, text: TEXT })) },
    { ...good(), clientNow: 'x' },
    { ...good(), items: [{ at: 'a', text: TEXT }] },
    { ...good(), items: [{ at: 1, text: 5 }] },
    '{not json',
    'x'.repeat(70_000),
  ]) assert.equal((await call(report(body))).status, 400, JSON.stringify(body).slice(0, 60));
});

test('bad query params get 400', async () => {
  const { call } = setup();
  for (const q of [
    'feed?kind=abc', 'feed?server=台北', 'stats?kind=副本&range=1y', 'stats?range=7d', 'stats?kind=abc',
    'item?item=', 'item?server=娜歐', 'item?item=x&range=1y',
    'feed?sub=B1', 'feed?beforeId=3', 'feed?before=1&beforeId=1.5', 'feed?limit=0', 'feed?limit=301', 'feed?limit=1.5', 'feed?limit=x',
  ]) {
    assert.equal((await call(new Request('https://x.test/api/drops/' + q))).status, 400, q);
  }
  for (const n of ['nope', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.equal((await call(new Request('https://x.test/api/drops/' + n))).status, 404, n);
  }
});

test('GET responses are cached 60s and noindex', async () => {
  const { call, cache } = setup();
  const url = 'https://x.test/api/drops/feed?server=' + encodeURIComponent('娜歐') + '&limit=300'; // canonical key form
  const res = await call(new Request(url));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  assert.ok(cache.m.has(url));
  const s = await call(new Request('https://x.test/api/drops/stats?kind=' + encodeURIComponent('副本') + '&range=7d'));
  assert.equal(s.status, 200);
  const i = await call(new Request('https://x.test/api/drops/item?item=abc&range=all'));
  assert.equal(i.status, 200);
  // cache hit: same body, but browsers are told 60 s again (Cloudflare rewrites a cached copy's
  // cache-control to the zone's 4 h Browser Cache TTL, which froze the page's counts for hours)
  cache.m.set(url, new Response('[1]', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=14400' } }));
  const hit = await call(new Request(url));
  assert.equal(await hit.text(), '[1]');
  assert.equal(hit.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(hit.headers.get('content-type'), 'application/json; charset=utf-8');
});

test('worker routes non-api paths to ASSETS', async () => {
  const env = { ASSETS: { fetch: async (r) => new Response('asset ' + new URL(r.url).pathname) } };
  const res = await worker.fetch(new Request('https://x.test/drops/'), env, { waitUntil() {} });
  assert.equal(await res.text(), 'asset /drops/');
  const api = await worker.fetch(new Request('https://x.test/api/drops/nope'), { ...env, DB: openTestDb() }, { waitUntil() {} });
  assert.equal(api.status, 404);
});

test('store errors become a JSON 503 and the message goes to the log', async (tc) => {
  const t = setup();
  const logged = tc.mock.method(console, 'error', () => {});
  t.env.DB = { prepare() { throw new Error('D1 quota'); } };
  for (const req of [new Request('https://x.test/api/drops/feed'), report(good())]) {
    const res = await t.call(req);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.ok(!(await res.text()).includes('quota'));
  }
  assert.equal(logged.mock.callCount(), 2);
  assert.match(String(logged.mock.calls[0].arguments.join(' ')), /D1 quota/);
});

test('feed limit defaults to 300 and accepts 1..300', async () => {
  const { call, db } = setup();
  for (let i = 0; i < 40; i++) {
    await db.prepare(`INSERT INTO drops (server, kind, sub, name, item, at, text) VALUES ('娜歐', '其他', '', 'p', 'x', ?, ?)`)
      .bind(NOW - i * 1000, 't' + i).run();
  }
  const get = async (q) => (await call(new Request('https://x.test/api/drops/feed' + q))).json();
  assert.equal((await get('')).length, 40);
  assert.equal((await get('?limit=30')).length, 30);
  assert.equal((await get('?limit=300')).length, 40);
});

test('cache key ignores unknown params and param order', async () => {
  const { call, cache } = setup();
  const base = 'https://x.test/api/drops/';
  const variants = [
    'feed?server=娜歐&kind=副本', 'feed?kind=副本&server=娜歐', 'feed?server=娜歐&kind=副本&x=1', 'feed?_=123&kind=副本&server=娜歐',
    'stats?range=7d&kind=副本', 'stats?kind=副本&range=7d&zzz=9',
    'item?item=abc', 'item?range=all&item=abc&r=1',
  ];
  for (const v of variants) assert.equal((await call(new Request(base + encodeURI(v)))).status, 200, v);
  assert.deepEqual([...cache.m.keys()].map(decodeURIComponent).sort(), [
    base + 'feed?server=娜歐&kind=副本&limit=300',
    base + 'item?item=abc&range=all',
    base + 'stats?kind=副本&range=7d',
  ]);
});

test('contributors endpoint counts a fresh uploader and is cached', async () => {
  const { call } = setup();
  assert.equal((await call(report(good()))).status, 200);
  const res = await call(new Request('https://x.test/api/drops/contributors'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  assert.deepEqual(await res.json(), { windowMin: 30, servers: { 娜歐: 1, 貝婷: 0, 愛麗沙: 0 } });
  const again = await (await call(new Request('https://x.test/api/drops/contributors'))).text();
  assert.ok(!again.includes('42'), 'no user id in the response');
});

test('contributors ignores params in the cache key', async () => {
  const { call, cache } = setup();
  for (const q of ['', '?_=123', '?server=娜歐']) {
    assert.equal((await call(new Request('https://x.test/api/drops/contributors' + encodeURI(q)))).status, 200, q);
  }
  assert.deepEqual([...cache.m.keys()], ['https://x.test/api/drops/contributors']);
});

test('contributors rejects POST', async () => {
  const { call } = setup();
  assert.equal((await call(new Request('https://x.test/api/drops/contributors', { method: 'POST' }))).status, 405);
});
