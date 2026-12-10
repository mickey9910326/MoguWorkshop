// D1 writes for 上廣 uploads: cross-uploader dedup plus daily/totals aggregates (Worker-safe).
import { classify, SERVERS } from './parse.js';
import { boxOf } from './gacha.js';

const WINDOW = 2000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MAX_TEXT = 200;
export const NEW_PER_HOUR = 150;
const TAIPEI = 8 * 3600_000;
// A contributor's last upload is rewritten at most this often; the page counts uploads in the window.
export const SEEN_STEP_MS = 5 * 60_000;
export const CONTRIB_WINDOW_MS = 30 * 60_000;

export function taipeiDay(ms) {
  return new Date(ms + TAIPEI).toISOString().slice(0, 10);
}

// Texts travel as one JSON parameter (json_each) so a batch never hits D1's 100-bind limit.
// The id NULL rows are bookkeeping: text NULL carries how many drops this user created in the last
// hour; text SEEN (when present) carries when this user's upload on this server was last recorded.
const SEEN = '#seen';
const CANDIDATES = `SELECT NULL AS id, NULL AS text, NULL AS at, COUNT(*) AS reporters, 0 AS mine
  FROM reports WHERE user_id = ? AND at > ?
  UNION ALL SELECT NULL, '${SEEN}', last_at, NULL, 0 FROM contributors WHERE server = ? AND user_id = ?
  UNION ALL SELECT d.id, d.text, d.at, d.reporters, r.user_id IS NOT NULL AS mine
  FROM drops d LEFT JOIN reports r ON r.drop_id = d.id AND r.user_id = ?
  WHERE d.server = ? AND d.text IN (SELECT value FROM json_each(?)) AND d.at BETWEEN ? AND ?`;

// A row inside the window that the read did not see and this upload has not reported:
// another uploader inserted it after our read. Binds: server, text, lo, hi, seenIdsJson, userId.
const FRESH = `d.server = ? AND d.text = ? AND d.at BETWEEN ? AND ?
  AND d.id NOT IN (SELECT value FROM json_each(?))
  AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.drop_id = d.id AND r.user_id = ?)`;

export async function ingest(db, { server, userId, items, offsetMs, nowMs, gacha }) {
  const rows = [];
  let dropped = 0;
  for (const it of items) {
    const text = typeof it?.text === 'string' ? it.text.trim() : '';
    const at = Number(it?.at) + offsetMs;
    const c = text && classify(text);
    if (!c || text.length > MAX_TEXT || !Number.isFinite(at) || at > nowMs || at < nowMs - DAY) dropped++;
    else rows.push({ text, at, c });
  }
  if (!rows.length) return { accepted: 0, dropped };
  rows.sort((a, b) => a.at - b.at);

  const texts = [...new Set(rows.map((r) => r.text))];
  const { results } = await db.prepare(CANDIDATES)
    .bind(userId, nowMs - HOUR, server, userId, userId, server, JSON.stringify(texts),
      rows[0].at - WINDOW, rows[rows.length - 1].at + WINDOW)
    .all();
  let budget = NEW_PER_HOUR;
  let seenAt = null;
  const byText = new Map();
  for (const d of results) {
    if (d.id == null) {
      if (d.text === SEEN) seenAt = d.at;
      else budget -= d.reporters;
      continue;
    }
    if (!byText.has(d.text)) byText.set(d.text, []);
    byText.get(d.text).push({ ...d, used: false });
  }

  const stmts = [];
  const q = (sql, ...a) => stmts.push(db.prepare(sql).bind(...a));
  // Recorded only when stale, so an upload with nothing new still sends no batch. First in the
  // batch: the statements below chain on changes()/last_insert_rowid() of their own inserts.
  if (seenAt == null || nowMs - seenAt >= SEEN_STEP_MS) {
    q(`INSERT INTO contributors (server, user_id, last_at) VALUES (?, ?, ?)
      ON CONFLICT (server, user_id) DO UPDATE SET last_at = excluded.last_at
      WHERE excluded.last_at - contributors.last_at >= ?`, server, userId, nowMs, SEEN_STEP_MS);
  }
  for (const { text, at, c } of rows) {
    const cands = byText.get(text) || [];
    let best = null;
    for (const d of cands) {
      const dt = Math.abs(d.at - at);
      if (!d.used && dt <= WINDOW && (!best || dt < Math.abs(best.at - at))) best = d;
    }
    if (best) {
      best.used = true;
      if (best.reporters < 2 && !best.mine) {
        q('INSERT OR IGNORE INTO reports (drop_id, user_id) VALUES (?, ?)', best.id, userId);
        q('UPDATE drops SET reporters = 2, confirmed = 1 WHERE id = ?', best.id);
      }
      continue;
    }
    if (budget <= 0) { dropped++; continue; }
    budget--;
    const sub = c.kind === '副本' ? c.boss : c.kind === '轉蛋' ? boxOf(gacha, c.item, at) : '';
    const fresh = [server, text, at - WINDOW, at + WINDOW, JSON.stringify(cands.filter((d) => d.id).map((d) => d.id)), userId];
    // One D1 batch is one transaction: the insert is skipped if a concurrent upload already wrote
    // this drop, and changes() = 1 chains the report/daily/totals writes to that insert only.
    q(`INSERT INTO drops (server, kind, sub, name, item, channel, at, text)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM drops d WHERE ${FRESH})`,
    server, c.kind, sub, c.name, c.item, c.channel ?? null, at, text, ...fresh);
    q('INSERT INTO reports (drop_id, user_id, at) SELECT last_insert_rowid(), ?, ? WHERE changes() = 1', userId, nowMs);
    q(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) SELECT ?, ?, ?, ?, ?, 1, ? WHERE changes() = 1
      ON CONFLICT (server, kind, sub, item, day) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
    server, c.kind, sub, c.item, taipeiDay(at), at);
    q(`INSERT INTO totals (server, kind, sub, item, n, last_at) SELECT ?, ?, ?, ?, 1, ? WHERE changes() = 1
      ON CONFLICT (server, kind, sub, item) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
    server, c.kind, sub, c.item, at);
    // Skipped insert: join the concurrent row as its 2nd reporter (finds nothing if we inserted).
    q(`INSERT OR IGNORE INTO reports (drop_id, user_id)
      SELECT d.id, ? FROM drops d WHERE ${FRESH} AND d.reporters < 2 ORDER BY abs(d.at - ?) LIMIT 1`,
    userId, ...fresh, at);
    q(`UPDATE drops SET reporters = 2, confirmed = 1
      WHERE changes() = 1 AND id = (SELECT drop_id FROM reports WHERE rowid = last_insert_rowid())`);
    cands.push({ at, used: true });
    byText.set(text, cands);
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
