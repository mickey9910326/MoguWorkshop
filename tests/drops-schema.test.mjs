import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb } from './d1.mjs';

test('schema creates all tables', async () => {
  const db = openTestDb();
  const { results } = await db.prepare('SELECT name, type FROM sqlite_master').all();
  const names = new Set(results.map((r) => r.name));
  for (const t of ['drops', 'reports', 'daily', 'totals', 'banned']) assert.ok(names.has(t), t);
  for (const i of ['drops_dedup', 'drops_server_at', 'drops_at', 'drops_item_at']) assert.ok(names.has(i), i);
});

test('batch rolls back on failure', async () => {
  const db = openTestDb();
  const ins = (id, uid) => db.prepare('INSERT INTO reports (drop_id, user_id) VALUES (?, ?)').bind(id, uid);
  await assert.rejects(() => db.batch([ins(1, 'a'), ins(1, 'a')]));
  const row = await db.prepare('SELECT COUNT(*) AS n FROM reports').first();
  assert.equal(row.n, 0);
  const r = await db.batch([ins(1, 'a'), db.prepare('SELECT COUNT(*) AS n FROM reports')]);
  assert.equal(r[0].meta.changes, 1);
  assert.equal(r[1].results[0].n, 1);
});
