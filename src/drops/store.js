// D1 writes for 上廣 uploads: cross-uploader dedup plus daily/totals aggregates (Worker-safe).
// Who reported a drop lives on its row: by1 created it, by2 confirmed it (reporters = 2).
import { classify, SERVERS } from './parse.js';
import { boxOf, UNGROUPED } from './gacha.js';
import { craftSeries } from './craft.js';

const WINDOW = 2000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MAX_TEXT = 200;
// New drops one uploader may create per UTC hour (env NEW_PER_HOUR overrides) and per UTC day,
// and the whole site per UTC day. UTC days reset with the D1 quota. Confirmations never count.
export const NEW_PER_HOUR = 500;
export const PER_DAY = 3000;
export const SITE_PER_DAY = 9000;
const TAIPEI = 8 * 3600_000;
// A contributor's last upload is rewritten at most this often; the page counts uploads in the window.
export const SEEN_STEP_MS = 5 * 60_000;
export const CONTRIB_WINDOW_MS = 30 * 60_000;

export function taipeiDay(ms) {
  return new Date(ms + TAIPEI).toISOString().slice(0, 10);
}
export const utcHour = (ms) => Math.floor(ms / HOUR);
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Texts travel as one JSON parameter (json_each) so a batch never hits D1's 100-bind limit.
// The id NULL rows are contributors rows: every server row of this uploader (mine = 1) plus every
// row counted today, enough to sum the uploader's hour/day and the site's day. The table holds
// one row per uploader and server, so the scan stays small. IS keeps a NULL by1/by2 (rows from
// before 0005 that had no report) not mine. Binds: user, user, today, user, user, then drops.
const CANDIDATES = `SELECT NULL AS id, server AS text, last_at AS at, NULL AS reporters, user_id = ? AS mine,
    hour, hour_n, day, day_n
  FROM contributors WHERE user_id = ? OR day = ?
  UNION ALL SELECT d.id, d.text, d.at, d.reporters, (? IS d.by1 OR ? IS d.by2) AS mine, NULL, NULL, NULL, NULL
  FROM drops d WHERE d.server = ? AND d.text IN (SELECT value FROM json_each(?)) AND d.at BETWEEN ? AND ?`;

// A row inside the window that the read did not see and this upload has not reported:
// another uploader inserted it after our read. Binds: server, text, lo, hi, seenIdsJson, user, user.
const FRESH = `d.server = ? AND d.text = ? AND d.at BETWEEN ? AND ?
  AND d.id NOT IN (SELECT value FROM json_each(?))
  AND d.by1 IS NOT ? AND d.by2 IS NOT ?`;

export async function ingest(db, { server, userId, items, offsetMs, nowMs, gacha, perHour = NEW_PER_HOUR }) {
  // items: [] is a heartbeat from a contributor that saw no 上廣: it only marks them present
  // (at most once per SEEN_STEP_MS, like any upload) and leaves their upload counts alone.
  if (!items.length) {
    await db.prepare(`INSERT INTO contributors (server, user_id, last_at, hour, hour_n, day, day_n)
      VALUES (?, ?, ?, ?, 0, ?, 0)
      ON CONFLICT (server, user_id) DO UPDATE SET last_at = excluded.last_at
      WHERE excluded.last_at - contributors.last_at >= ?`)
      .bind(server, userId, nowMs, utcHour(nowMs), utcDay(nowMs), SEEN_STEP_MS).run();
    return { accepted: 0, dropped: 0 };
  }
  const rows = [];
  let dropped = 0;
  for (const it of items) {
    const text = typeof it?.text === 'string' ? it.text.trim() : '';
    const at = Number(it?.at) + offsetMs;
    let c = text && classify(text);
    // Some gacha boxes (20537 2026還我漂亮箱子) announce as 「從箱子獲得」: count those as 轉蛋.
    if (c && c.kind === '其他' && boxOf(gacha, c.item, at) !== UNGROUPED) c = { ...c, kind: '轉蛋' };
    if (!c || text.length > MAX_TEXT || !Number.isFinite(at) || at > nowMs || at < nowMs - DAY) dropped++;
    else rows.push({ text, at, c });
  }
  if (!rows.length) return { accepted: 0, dropped };
  rows.sort((a, b) => a.at - b.at);

  const texts = [...new Set(rows.map((r) => r.text))];
  const hour = utcHour(nowMs);
  const day = utcDay(nowMs);
  const { results } = await db.prepare(CANDIDATES)
    .bind(userId, userId, day, userId, userId, server, JSON.stringify(texts),
      rows[0].at - WINDOW, rows[rows.length - 1].at + WINDOW)
    .all();
  let hourUsed = 0;
  let dayUsed = 0;
  let siteToday = 0;
  let seenAt = null;
  const byText = new Map();
  for (const d of results) {
    if (d.id == null) {
      const today = d.day === day ? d.day_n : 0;
      siteToday += today;
      if (d.mine) {
        dayUsed += today;
        if (d.hour === hour) hourUsed += d.hour_n;
        if (d.text === server) seenAt = d.at;
      }
      continue;
    }
    if (!byText.has(d.text)) byText.set(d.text, []);
    byText.get(d.text).push({ ...d, used: false });
  }

  let budget = Math.max(0, Math.min(perHour - hourUsed, PER_DAY - dayUsed, SITE_PER_DAY - siteToday));
  let created = 0;
  const stmts = [];
  const q = (sql, ...a) => stmts.push(db.prepare(sql).bind(...a));
  for (const { text, at, c } of rows) {
    const cands = byText.get(text) || [];
    let best = null;
    for (const d of cands) {
      const dt = Math.abs(d.at - at);
      if (!d.used && dt <= WINDOW && (!best || dt < Math.abs(best.at - at))) best = d;
    }
    if (best) {
      best.used = true;
      // reporters < 2 in SQL too: a concurrent confirmation that landed first keeps its by2.
      if (best.reporters < 2 && !best.mine) {
        q('UPDATE drops SET reporters = 2, confirmed = 1, by2 = ? WHERE id = ? AND reporters < 2 AND by1 IS NOT ?',
          userId, best.id, userId);
      }
      continue;
    }
    if (budget <= 0) { dropped++; continue; }
    budget--;
    created++;
    const sub = c.kind === '副本' ? c.boss : c.kind === '轉蛋' ? boxOf(gacha, c.item, at)
      : c.kind === '製作' ? craftSeries(c.item) : '';
    const fresh = [server, text, at - WINDOW, at + WINDOW, JSON.stringify(cands.filter((d) => d.id).map((d) => d.id)), userId, userId];
    // One D1 batch is one transaction: the insert is skipped if a concurrent upload already wrote
    // this drop, and changes() = 1 chains the daily/totals writes to that insert only.
    q(`INSERT INTO drops (server, kind, sub, name, item, channel, at, text, by1)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM drops d WHERE ${FRESH})`,
    server, c.kind, sub, c.name, c.item, c.channel ?? null, at, text, userId, ...fresh);
    q(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) SELECT ?, ?, ?, ?, ?, 1, ? WHERE changes() = 1
      ON CONFLICT (server, kind, sub, item, day) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
    server, c.kind, sub, c.item, taipeiDay(at), at);
    q(`INSERT INTO totals (server, kind, sub, item, n, last_at) SELECT ?, ?, ?, ?, 1, ? WHERE changes() = 1
      ON CONFLICT (server, kind, sub, item) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
    server, c.kind, sub, c.item, at);
    // Skipped insert: join the concurrent row as its 2nd reporter. Finds nothing if we inserted,
    // since our own row has by1 = us.
    q(`UPDATE drops SET reporters = 2, confirmed = 1, by2 = ? WHERE id = (
      SELECT d.id FROM drops d WHERE ${FRESH} AND d.reporters < 2 ORDER BY abs(d.at - ?) LIMIT 1)`,
    userId, ...fresh, at);
    cands.push({ at, used: true });
    byText.set(text, cands);
  }
  // One row per upload, written only when it creates drops or last_at is stale, so a retry or a
  // confirmations-only upload adds nothing. Counts restart when the stored hour/day is not the
  // current one; created counts drops planned, so a concurrent upload's duplicate still counts.
  // First in the batch: the statements after it chain on changes()/last_insert_rowid().
  if (created > 0 || seenAt == null || nowMs - seenAt >= SEEN_STEP_MS) {
    stmts.unshift(db.prepare(`INSERT INTO contributors (server, user_id, last_at, hour, hour_n, day, day_n)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (server, user_id) DO UPDATE SET
        last_at = CASE WHEN excluded.last_at - contributors.last_at >= ? THEN excluded.last_at ELSE contributors.last_at END,
        hour_n = CASE WHEN contributors.hour IS excluded.hour THEN contributors.hour_n + excluded.hour_n ELSE excluded.hour_n END,
        hour = excluded.hour,
        day_n = CASE WHEN contributors.day IS excluded.day THEN contributors.day_n + excluded.day_n ELSE excluded.day_n END,
        day = excluded.day`)
      .bind(server, userId, nowMs, hour, created, day, created, SEEN_STEP_MS));
  }
  if (stmts.length) await db.batch(stmts);
  return { accepted: items.length - dropped, dropped };
}

const COLS = 'at, server, kind, sub, name, item, channel';

// Public name: first code point + '***' (D1 keeps the raw text for dedup).
export function maskName(name) {
  const [first = ''] = String(name ?? '');
  return first + '***';
}
const masked = (rows) => rows.map((r) => ({ ...r, name: maskName(r.name) }));
const RANGE_DAYS = { '7d': 7, '30d': 30 };

// Appends optional equality filters; null/undefined values are skipped.
function where(conds, args, filters) {
  for (const [col, v] of filters) {
    if (v != null) { conds.push(`${col} = ?`); args.push(v); }
  }
}

function sinceDay(range, nowMs) {
  return taipeiDay(nowMs - (RANGE_DAYS[range] - 1) * DAY);
}

// Pages go newest first by (at, id); the cursor is the last row's at and id, so rows sharing
// one millisecond across a page boundary are neither skipped nor repeated.
export async function feed(db, { server = null, kind, sub, before, beforeId, limit = 300 }) {
  const conds = ['hidden = 0'];
  const args = [];
  where(conds, args, [['server', server], ['kind', kind], ['sub', sub]]);
  if (before != null && beforeId != null) { conds.push('(at < ? OR (at = ? AND id < ?))'); args.push(before, before, beforeId); }
  else if (before != null) { conds.push('at < ?'); args.push(before); }
  const { results } = await db.prepare(
    `SELECT id, ${COLS} FROM drops WHERE ${conds.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ?`,
  ).bind(...args, limit).all();
  return masked(results);
}

export async function stats(db, { server = null, kind, sub, range, nowMs }) {
  const conds = [];
  const args = [];
  where(conds, args, [['server', server], ['kind', kind], ['sub', sub]]);
  const daily = range in RANGE_DAYS;
  if (daily) { conds.push('day >= ?'); args.push(sinceDay(range, nowMs)); }
  const { results } = await db.prepare(
    `SELECT item, SUM(n) AS n, MAX(last_at) AS last_at FROM ${daily ? 'daily' : 'totals'}
     WHERE ${conds.join(' AND ')} GROUP BY item ORDER BY n DESC, last_at DESC`,
  ).bind(...args).all();
  return results;
}

export async function item(db, { server = null, item: name, range = 'all', nowMs, limit = 300 }) {
  const conds = ['hidden = 0', 'item = ?'];
  const args = [name];
  where(conds, args, [['server', server]]);
  if (range in RANGE_DAYS) {
    conds.push('at >= ?');
    args.push(Date.parse(`${sinceDay(range, nowMs)}T00:00:00+08:00`));
  }
  const { results } = await db.prepare(
    `SELECT ${COLS} FROM drops WHERE ${conds.join(' AND ')} ORDER BY at DESC LIMIT ?`,
  ).bind(...args, limit).all();
  return masked(results);
}

// How many uploaders sent something in the last CONTRIB_WINDOW_MS, per server (counts only, no ids).
export async function contributors(db, { nowMs }) {
  const { results } = await db.prepare(
    'SELECT server, COUNT(*) AS n FROM contributors WHERE last_at > ? GROUP BY server',
  ).bind(nowMs - CONTRIB_WINDOW_MS).all();
  const servers = Object.fromEntries(SERVERS.map((s) => [s, 0]));
  for (const r of results) if (r.server in servers) servers[r.server] = r.n;
  return { windowMin: CONTRIB_WINDOW_MS / 60_000, servers };
}
