import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb } from './d1.mjs';
import { taipeiDay, feed, stats, item, maskName, contributors, CONTRIB_WINDOW_MS } from '../src/drops/store.js';

const NOW = Date.parse('2026-12-08T12:00:00+08:00');
const H = 3600_000;
const D = 24 * H;
const SERVERS = ['娜歐', '貝婷', '愛麗沙'];
const KINDS = [['副本', 'B1'], ['轉蛋', '甲箱'], ['製作', ''], ['其他', '']];

// Direct inserts keep drops/daily/totals consistent across 40 days.
async function seed() {
  const db = openTestDb();
  const stmts = [];
  const add = (server, kind, sub, it, at, hidden = 0) => {
    stmts.push(db.prepare(`INSERT INTO drops (server, kind, sub, name, item, channel, at, text, hidden)
      VALUES (?, ?, ?, 'p', ?, 1, ?, ?, ?)`).bind(server, kind, sub, it, at, `${server}${it}${at}`, hidden));
    if (hidden) return;
    stmts.push(db.prepare(`INSERT INTO daily VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT (server, kind, sub, item, day) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`)
      .bind(server, kind, sub, it, taipeiDay(at), at));
    stmts.push(db.prepare(`INSERT INTO totals VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT (server, kind, sub, item) DO UPDATE SET n = n + 1, last_at = max(last_at, excluded.last_at)`)
      .bind(server, kind, sub, it, at));
  };
  for (const s of SERVERS) {
    for (const [k, sub] of KINDS) {
      for (let d = 0; d < 40; d += 3) add(s, k, sub, `${k}A`, NOW - d * D - 1000);
      add(s, k, sub, `${k}B`, NOW - 2 * H);
    }
  }
  add('娜歐', '副本', 'B1', '副本A', NOW - 1 * H, 1);
  add('娜歐', '副本', 'B2', '副本C', NOW - 3 * H);
  await db.batch(stmts);
  return db;
}

test('feed: newest first, server filter, before, kind/sub, limit, hidden', async () => {
  const db = await seed();
  const all = await feed(db, { server: null });
  assert.equal(all.length, 3 * 4 * 15 + 1);
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].at >= all[i].at);
  assert.ok(!all.some((r) => r.at === NOW - H));
  assert.deepEqual(Object.keys(all[0]), ['id', 'at', 'server', 'kind', 'sub', 'name', 'item', 'channel']);
  const nao = await feed(db, { server: '娜歐' });
  assert.ok(nao.every((r) => r.server === '娜歐'));
  assert.equal(nao.length, 4 * 15 + 1);
  const page = await feed(db, { server: '娜歐', limit: 5 });
  const next = await feed(db, { server: '娜歐', limit: 5, before: page[4].at });
  assert.ok(next.every((r) => r.at < page[4].at));
  const sub = await feed(db, { server: '娜歐', kind: '副本', sub: 'B2' });
  assert.deepEqual(sub.map((r) => r.item), ['副本C']);
  const gacha = await feed(db, { server: null, kind: '轉蛋' });
  assert.ok(gacha.every((r) => r.kind === '轉蛋'));
});

test('feed: the (at, id) cursor neither skips nor repeats rows sharing one millisecond', async () => {
  const db = openTestDb();
  for (let i = 0; i < 7; i++) {
    await db.prepare("INSERT INTO drops (server, kind, sub, name, item, at, text) VALUES ('娜歐','製作','','某人',?,?,?)")
      .bind(`物品${i}`, i < 5 ? NOW : NOW - 1000, `t${i}`).run();
  }
  const seen = [];
  let page = await feed(db, { limit: 3 });
  while (page.length) {
    seen.push(...page.map((r) => r.item));
    const last = page.at(-1);
    page = await feed(db, { limit: 3, before: last.at, beforeId: last.id });
  }
  assert.equal(seen.length, 7);
  assert.equal(new Set(seen).size, 7);
});

test('stats: 7d / 30d / all, sub filter, ordering', async () => {
  const db = await seed();
  const q = (o) => stats(db, { server: '娜歐', kind: '副本', range: '7d', nowMs: NOW, ...o });
  // A: d=0,3,6 within 7 days; B: 1
  assert.deepEqual((await q({})).map((r) => [r.item, r.n]), [['副本A', 3], ['副本B', 1], ['副本C', 1]]);
  const d30 = await q({ range: '30d' });
  assert.equal(d30.find((r) => r.item === '副本A').n, 10);
  const all = await q({ range: 'all' });
  assert.equal(all.find((r) => r.item === '副本A').n, 14);
  assert.equal((await q({ sub: 'B2', range: 'all' })).length, 1);
  const every = await stats(db, { server: null, kind: '副本', range: 'all', nowMs: NOW });
  assert.equal(every.find((r) => r.item === '副本A').n, 42);
  assert.equal(every.find((r) => r.item === '副本A').last_at, NOW - 1000);
  // ties on n: newest last_at first (B at NOW-2h before C at NOW-3h)
  const ties = await q({ range: '7d' });
  assert.deepEqual(ties.map((r) => r.item), ['副本A', '副本B', '副本C']);
});

test('stats 7d boundary is the Taipei day start', async () => {
  const db = await seed();
  const ds = await db.prepare("SELECT day FROM daily WHERE kind='副本' AND item='副本A' AND server='娜歐' ORDER BY day DESC").all();
  assert.equal(ds.results[2].day, taipeiDay(NOW - 6 * D - 1000));
  const r = await stats(db, { server: '娜歐', kind: '副本', range: '7d', nowMs: NOW });
  assert.equal(r.find((x) => x.item === '副本A').n, 3);
});

test('item: only that item, ranges, server filter, hidden', async () => {
  const db = await seed();
  const all = await item(db, { server: null, item: '副本A', nowMs: NOW });
  assert.ok(all.every((r) => r.item === '副本A'));
  assert.equal(all.length, 42);
  assert.ok(!all.some((r) => r.at === NOW - H));
  const nao7 = await item(db, { server: '娜歐', item: '副本A', range: '7d', nowMs: NOW });
  assert.equal(nao7.length, 3);
  const nao30 = await item(db, { server: '娜歐', item: '副本A', range: '30d', nowMs: NOW });
  assert.equal(nao30.length, 10);
  assert.equal((await item(db, { server: null, item: '副本A', limit: 4, nowMs: NOW })).length, 4);
  assert.deepEqual(await item(db, { server: null, item: '不存在', nowMs: NOW }), []);
});

test('maskName keeps the first code point and adds exactly three *', () => {
  assert.equal(maskName('奶茶'), '奶***');
  assert.equal(maskName('測甲**'), '測***');
  assert.equal(maskName('A'), 'A***');
  assert.equal(maskName('𠮷野家'), '𠮷***');
  assert.equal(maskName('😀x'), '😀***');
  assert.equal(maskName(''), '***');
});

test('feed and item rows carry masked names; D1 keeps the raw text', async () => {
  const db = openTestDb();
  await db.prepare(`INSERT INTO drops (server, kind, sub, name, item, at, text) VALUES ('娜歐', '其他', '', '奶茶', '盾', ?, 't')`).bind(NOW - H).run();
  assert.deepEqual((await feed(db, {})).map((r) => r.name), ['奶***']);
  assert.deepEqual((await item(db, { item: '盾', nowMs: NOW })).map((r) => r.name), ['奶***']);
  assert.equal((await db.prepare('SELECT name FROM drops').first()).name, '奶茶');
});

test('contributors counts uploads inside the window, per server', async () => {
  const db = openTestDb();
  const add = (s, u, at) => db.prepare('INSERT INTO contributors (server, user_id, last_at) VALUES (?, ?, ?)').bind(s, u, at).run();
  await add('娜歐', 'a', NOW - 1000);
  await add('娜歐', 'b', NOW - CONTRIB_WINDOW_MS + 1);
  await add('娜歐', 'c', NOW - CONTRIB_WINDOW_MS); // just outside
  await add('貝婷', 'd', NOW - 60_000);
  assert.deepEqual(await contributors(db, { nowMs: NOW }), { windowMin: 30, servers: { 娜歐: 2, 貝婷: 1, 愛麗沙: 0 } });
});

test('contributors fills every server', async () => {
  assert.deepEqual(await contributors(openTestDb(), { nowMs: NOW }), { windowMin: 30, servers: { 娜歐: 0, 貝婷: 0, 愛麗沙: 0 } });
});
