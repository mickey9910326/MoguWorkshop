import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb } from './d1.mjs';
import { feed, stats, item } from '../src/drops/store.js';

test('schema creates all tables', async () => {
  const db = openTestDb();
  const { results } = await db.prepare('SELECT name, type FROM sqlite_master').all();
  const names = new Set(results.map((r) => r.name));
  for (const t of ['drops', 'reports', 'daily', 'totals', 'banned', 'contributors']) assert.ok(names.has(t), t);
  for (const i of ['drops_dedup', 'drops_server_at', 'drops_at', 'drops_item_at']) assert.ok(names.has(i), i);
});

test('0005 adds reporter and counter columns without indexes', async () => {
  const db = openTestDb();
  const cols = async (t) => (await db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all()).results.map((r) => r.name);
  for (const c of ['by1', 'by2']) assert.ok((await cols('drops')).includes(c), c);
  for (const c of ['hour', 'hour_n', 'day', 'day_n']) assert.ok((await cols('contributors')).includes(c), c);
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'contributors' AND sql IS NOT NULL").all();
  assert.deepEqual(results, []);
});

test('0005 backfills by1 and by2 from reports', async () => {
  const db = openTestDb({ stopBefore: '0005' });
  const ins = (sql) => db.prepare(sql).run();
  await ins(`INSERT INTO drops (id, server, kind, name, item, at, text, reporters) VALUES
    (1,'娜歐','其他','n','i',1,'t',2), (2,'娜歐','其他','n','i',2,'t',2), (3,'娜歐','其他','n','i',3,'t',1),
    (4,'娜歐','其他','n','i',4,'t',1)`);
  // 1: creator has at, 2nd has NULL. 2: pre-0002, both NULL (insert order decides). 3: single reporter. 4: none.
  await ins(`INSERT INTO reports (drop_id, user_id, at) VALUES (1,'B',NULL), (1,'A',100), (2,'C',NULL), (2,'D',NULL), (3,'E',300)`);
  await db.migrateRest();
  const { results } = await db.prepare('SELECT id, by1, by2 FROM drops ORDER BY id').all();
  assert.deepEqual(results, [
    { id: 1, by1: 'A', by2: 'B' }, { id: 2, by1: 'C', by2: 'D' }, { id: 3, by1: 'E', by2: null }, { id: 4, by1: null, by2: null },
  ]);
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

// drops keeps only four indexes (0003): every write pays for each one, so kind/sub feeds reuse
// the time-ordered ones. A feed without a server walks drops_at, every other shape must SEARCH,
// and no feed may need a temp sort (that is what made dropping the kind/sub indexes safe).
test('drops keeps exactly the four indexes the write path can afford', async () => {
  const db = openTestDb();
  const { results } = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'drops' AND sql IS NOT NULL ORDER BY name",
  ).all();
  assert.deepEqual(results.map((r) => r.name), ['drops_at', 'drops_dedup', 'drops_item_at', 'drops_server_at']);
});

test('read queries use an index for every API shape', async () => {
  const db = openTestDb();
  const cap = {};
  const fake = { prepare: (sql) => ({ bind: (...a) => ({ all: async () => (Object.assign(cap, { sql, a }), { results: [] }) }) }) };
  const nowMs = Date.now();
  const shapes = [];
  for (const server of [null, '娜歐']) {
    for (const [kind, sub] of [[undefined, undefined], ['副本', undefined], ['副本', 'B1']]) {
      for (const before of [undefined, nowMs]) shapes.push([feed, { server, kind, sub, before }]);
      if (kind) for (const range of ['7d', '30d', 'all']) shapes.push([stats, { server, kind, sub, range, nowMs }]);
    }
    for (const range of ['7d', 'all']) shapes.push([item, { server, item: 'x', range, nowMs }]);
  }
  for (const [fn, args] of shapes) {
    await fn(fake, args);
    const { results } = await db.prepare('EXPLAIN QUERY PLAN ' + cap.sql).bind(...cap.a).all();
    const details = results.map((r) => r.detail);
    const label = `${fn.name} ${JSON.stringify(args)}`;
    if (fn === feed) assert.ok(!details.some((d) => d.startsWith('USE TEMP B-TREE')), `${label}: sorts`);
    const walksAt = fn === feed && !args.server;
    for (const d of details.filter((x) => !x.startsWith('USE TEMP B-TREE'))) {
      assert.ok(d.startsWith('SEARCH') || (walksAt && d === 'SCAN drops USING INDEX drops_at'), `${label}: ${d}`);
    }
  }
});
