// HTTP API for /api/drops/*: authenticated uploads plus cached read endpoints.
import { verifyCode } from './code.js';
import { SERVERS } from './parse.js';
import { ingest, feed, stats, item, contributors, NEW_PER_HOUR } from './store.js';
import gacha from './gacha-data.js';

const KINDS = ['副本', '轉蛋', '製作', '其他'];
const RANGES = ['7d', '30d', 'all'];
const MAX_BODY = 64 * 1024;
const MAX_ITEMS = 200;
const MAX_FEED = 300;
const MIN_GAP_MS = 20_000;
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-robots-tag': 'noindex' };
const READ_CACHE = 'public, max-age=60';

// Best effort per-isolate rate limit; stale entries are swept so the map stays small.
const lastReport = new Map();
export function resetRateLimit() { lastReport.clear(); }
function sweep(nowMs) {
  for (const [k, t] of lastReport) if (nowMs - t >= MIN_GAP_MS) lastReport.delete(k);
}

// Hourly new-drop cap per uploader; anything but a positive integer falls back to the default,
// so a typo in the env never turns into a cap of 0 (or NaN) that drops every upload.
export function perHourFrom(env) {
  const n = Number(env.NEW_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : NEW_PER_HOUR;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
}
const fail = (status, error) => json({ error }, status);

async function readBody(request) {
  const len = Number(request.headers.get('content-length'));
  if (len > MAX_BODY) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}

function validReport(b) {
  return b && typeof b === 'object' && b.v === 1 && SERVERS.includes(b.server)
    && Number.isFinite(b.clientNow) && typeof b.clientNow === 'number'
    && Array.isArray(b.items) && b.items.length <= MAX_ITEMS
    && b.items.every((i) => i && typeof i.at === 'number' && typeof i.text === 'string');
}

async function report(request, env, now) {
  if (request.method !== 'POST') return fail(405, 'method');
  const body = await readBody(request);
  if (!validReport(body)) return fail(400, 'bad request');

  const nowMs = now();
  const auth = await verifyCode(request.headers.get('authorization') ?? '', env.MOGUGI_PUBKEY_HEX, Math.floor(nowMs / 1000));
  if (!auth.ok) return fail(401, auth.reason);
  const banned = await env.DB.prepare('SELECT 1 AS x FROM banned WHERE user_id = ?').bind(auth.userId).first();
  if (banned) return fail(403, 'banned');

  sweep(nowMs);
  if (lastReport.has(auth.userId)) return fail(429, 'too frequent');
  lastReport.set(auth.userId, nowMs);

  const res = await ingest(env.DB, {
    server: body.server, userId: auth.userId, items: body.items,
    offsetMs: nowMs - body.clientNow, nowMs, gacha, perHour: perHourFrom(env),
  });
  const nextAfterSec = Number(env.UPLOAD_INTERVAL_SEC) > 0 ? Number(env.UPLOAD_INTERVAL_SEC) : 30;
  return json({ ...res, nextAfterSec });
}

// Returns {args} or {error} after validating the shared query params.
function parseQuery(path, q) {
  if (path === 'contributors') return { args: {} };
  const server = q.get('server') || null;
  if (server && !SERVERS.includes(server)) return { error: 'server' };
  const range = q.get('range') ?? 'all';
  if (!RANGES.includes(range)) return { error: 'range' };
  if (path === 'item') {
    const name = q.get('item');
    if (!name) return { error: 'item' };
    return { args: { server, item: name, range } };
  }
  const kind = q.get('kind') || undefined;
  if (kind && !KINDS.includes(kind)) return { error: 'kind' };
  const sub = q.get('sub') || undefined;
  if (sub && !kind) return { error: 'sub' };
  if (path === 'stats') {
    if (!kind) return { error: 'kind' };
    return { args: { server, kind, sub, range } };
  }
  let before;
  if (q.get('before')) {
    before = Number(q.get('before'));
    if (!Number.isFinite(before)) return { error: 'before' };
  }
  let beforeId;
  if (q.get('beforeId')) {
    beforeId = Number(q.get('beforeId'));
    if (!Number.isInteger(beforeId) || before == null) return { error: 'beforeId' };
  }
  let limit = MAX_FEED;
  if (q.get('limit')) {
    limit = Number(q.get('limit'));
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FEED) return { error: 'limit' };
  }
  return { args: { server, kind, sub, before, beforeId, limit } };
}

const READERS = { feed, stats, item, contributors };
const KEY_ORDER = {
  feed: ['server', 'kind', 'sub', 'before', 'beforeId', 'limit'],
  stats: ['server', 'kind', 'sub', 'range'],
  item: ['server', 'item', 'range'],
  contributors: [],
};

// Cache key from validated params in a fixed order, so unknown or reordered params share one entry.
function cacheKey(url, path, args) {
  const key = new URL(url.origin + url.pathname);
  for (const k of KEY_ORDER[path]) if (args[k] != null) key.searchParams.set(k, String(args[k]));
  return new Request(key.toString());
}

async function read(request, env, ctx, now, cache, path) {
  if (request.method !== 'GET') return fail(405, 'method');
  const url = new URL(request.url);
  const parsed = parseQuery(path, url.searchParams);
  if (parsed.error) return fail(400, parsed.error);

  const key = cacheKey(url, path, parsed.args);
  const hit = cache && await cache.match(key);
  // Cloudflare hands a cached copy back with the zone's Browser Cache TTL (4 h) as its max-age;
  // reset it so browsers never keep a reply longer than the edge does.
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set('cache-control', READ_CACHE);
    return res;
  }

  const data = await READERS[path](env.DB, { ...parsed.args, nowMs: now() });
  const res = json(data, 200, { 'cache-control': READ_CACHE });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export async function handleDrops(request, env, ctx, { now = Date.now, cache = globalThis.caches?.default } = {}) {
  const path = new URL(request.url).pathname.replace(/^\/api\/drops\//, '');
  try {
    if (path === 'report') return await report(request, env, now);
    if (Object.hasOwn(READERS, path)) return await read(request, env, ctx, now, cache, path);
    return fail(404, 'not found');
  } catch (err) {
    console.error('drops api:', err?.message ?? err);
    return fail(503, 'unavailable');
  }
}
