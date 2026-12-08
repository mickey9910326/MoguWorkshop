// D1 writes for 上廣 uploads: cross-uploader dedup plus daily/totals aggregates (Worker-safe).
import { classify } from './parse.js';
import { boxOf } from './gacha.js';

const WINDOW = 2000;
const DAY = 24 * 3600_000;
const TAIPEI = 8 * 3600_000;

export function taipeiDay(ms) {
  return new Date(ms + TAIPEI).toISOString().slice(0, 10);
}

// Texts travel as one JSON parameter (json_each) so a batch never hits D1's 100-bind limit.
const CANDIDATES = `SELECT d.id, d.text, d.at, d.reporters, r.user_id IS NOT NULL AS mine
  FROM drops d LEFT JOIN reports r ON r.drop_id = d.id AND r.user_id = ?
  WHERE d.server = ? AND d.text IN (SELECT value FROM json_each(?)) AND d.at BETWEEN ? AND ?`;

export async function ingest(db, { server, userId, items, offsetMs, nowMs, gacha }) {
  const rows = [];
  let dropped = 0;
  for (const it of items) {
    const text = typeof it?.text === 'string' ? it.text.trim() : '';
    const at = Number(it?.at) + offsetMs;
    const c = text && classify(text);
    if (!c || !Number.isFinite(at) || at > nowMs || at < nowMs - DAY) dropped++;
    else rows.push({ text, at, c });
  }
  const accepted = rows.length;
  if (!accepted) return { accepted, dropped };
  rows.sort((a, b) => a.at - b.at);

  const texts = [...new Set(rows.map((r) => r.text))];
  const { results } = await db.prepare(CANDIDATES)
    .bind(userId, server, JSON.stringify(texts), rows[0].at - WINDOW, rows[rows.length - 1].at + WINDOW)
    .all();
  const byText = new Map();
  for (const d of results) {
    if (!byText.has(d.text)) byText.set(d.text, []);
    byText.get(d.text).push({ ...d, used: false });
  }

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
      if (best.reporters < 2 && !best.mine) {
        q('INSERT OR IGNORE INTO reports (drop_id, user_id) VALUES (?, ?)', best.id, userId);
        q('UPDATE drops SET reporters = 2, confirmed = 1 WHERE id = ?', best.id);
      }
      continue;
    }
    const sub = c.kind === '副本' ? c.boss : c.kind === '轉蛋' ? boxOf(gacha, c.item, at) : '';
    q(`INSERT INTO drops (server, kind, sub, name, item, channel, at, text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, server, c.kind, sub, c.name, c.item, c.channel ?? null, at, text);
    q('INSERT INTO reports (drop_id, user_id) VALUES (last_insert_rowid(), ?)', userId);
    q(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT (server, kind, sub, item, day) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
      server, c.kind, sub, c.item, taipeiDay(at), at);
    q(`INSERT INTO totals (server, kind, sub, item, n, last_at) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT (server, kind, sub, item) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`,
      server, c.kind, sub, c.item, at);
    cands.push({ at, used: true });
    byText.set(text, cands);
  }
  if (stmts.length) await db.batch(stmts);
  return { accepted, dropped };
}
