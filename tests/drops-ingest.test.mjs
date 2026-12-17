import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb } from './d1.mjs';
import { ingest, taipeiDay, utcHour, utcDay, SEEN_STEP_MS } from '../src/drops/store.js';

const gacha = {
  boxes: [{
    id: '1', name: '甲箱', url: 'https://x/1',
    start: '2026-11-26T07:00:00+08:00', end: '2026-12-24T07:00:00+08:00',
    items: [{ grade: 'S', category: 'c', item: '精靈形象變換藥水(永恆太陽神)', pct: 1 }],
  }],
  manual: {},
};
const T = Date.parse('2026-11-28T16:05:05+08:00');
const NOW = T + 60_000;
const GACHA = '範例玩家獲得精靈形象變換藥水(永恆太陽神)道具.';
const DUNGEON = '測甲** 已從 格倫貝爾納 那獲得了 專用魔力賦予卷軸 - 斯奈塔 . (CHANNEL3)';
const CRAFT = 'ab** 已成功製作 靈魂解放者治癒魔杖 . (CHANNEL4)';
const CHEST = '示範角色從箱子獲得專用魔力賦予卷軸 - 昏迷道具.';

const up = (db, userId, items, extra = {}) =>
  ingest(db, { server: '娜歐', userId, items, offsetMs: 0, nowMs: NOW, gacha, ...extra });
const one = async (db, sql) => (await db.prepare(sql).all()).results[0];
const snapshot = async (db) => ({
  drops: (await one(db, 'SELECT COUNT(*) c, SUM(reporters) r, SUM(confirmed) k FROM drops')),
  by: (await one(db, "SELECT group_concat(coalesce(by1, '-') || coalesce(by2, '-')) r FROM drops")).r,
  daily: (await one(db, 'SELECT COUNT(*) c, SUM(n) n FROM daily')),
  totals: (await one(db, 'SELECT COUNT(*) c, SUM(n) n FROM totals')),
});

test('taipeiDay uses UTC+8', () => {
  assert.equal(taipeiDay(Date.parse('2026-11-28T15:59:59Z')), '2026-11-28');
  assert.equal(taipeiDay(Date.parse('2026-11-28T16:00:00Z')), '2026-11-29');
});

test('new drop writes drops (by1), daily, totals', async () => {
  const db = openTestDb();
  const r = await up(db, 'A', [{ at: T, text: '  ' + GACHA + ' ' }]);
  assert.deepEqual(r, { accepted: 1, dropped: 0 });
  const { results: d } = await db.prepare('SELECT * FROM drops').all();
  assert.equal(d.length, 1);
  assert.equal(d[0].reporters, 1);
  assert.equal(d[0].confirmed, 0);
  assert.equal(d[0].kind, '轉蛋');
  assert.equal(d[0].sub, '甲箱');
  assert.equal(d[0].text, GACHA);
  assert.equal(d[0].at, T);
  assert.equal(d[0].server, '娜歐');
  assert.equal(d[0].by1, 'A');
  assert.equal(d[0].by2, null);
  const day = await one(db, 'SELECT * FROM daily');
  assert.deepEqual(day, { server: '娜歐', kind: '轉蛋', sub: '甲箱', item: '精靈形象變換藥水(永恆太陽神)', day: '2026-11-28', n: 1, last_at: T });
  const tot = await one(db, 'SELECT * FROM totals');
  assert.deepEqual(tot, { server: '娜歐', kind: '轉蛋', sub: '甲箱', item: '精靈形象變換藥水(永恆太陽神)', n: 1, last_at: T });
});

test('sub and channel per kind', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: DUNGEON }, { at: T, text: CRAFT }, { at: T, text: CHEST }]);
  const { results } = await db.prepare('SELECT kind, sub, channel FROM drops ORDER BY kind').all();
  const by = Object.fromEntries(results.map((x) => [x.kind, x]));
  assert.deepEqual(by['副本'], { kind: '副本', sub: '格倫貝爾納', channel: 3 });
  assert.deepEqual(by['製作'], { kind: '製作', sub: '靈魂解放者系列', channel: 4 });
  const sub = async (t) => (await one(db, `SELECT sub FROM ${t} WHERE kind = '製作'`)).sub;
  assert.equal(await sub('daily'), '靈魂解放者系列');
  assert.equal(await sub('totals'), '靈魂解放者系列');
  assert.deepEqual(by['其他'], { kind: '其他', sub: '', channel: null });
});

// 2026還我漂亮箱子 (20537) announces with 「從箱子獲得」 although it is a gacha box.
test('a 從箱子獲得 item found in a gacha table counts as 轉蛋 of that box', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: '示範角色從箱子獲得精靈形象變換藥水(永恆太陽神)道具.' }, { at: T + 5000, text: CHEST }]);
  const { results } = await db.prepare('SELECT kind, sub, item FROM drops ORDER BY at').all();
  assert.deepEqual(results.map((r) => [r.kind, r.sub]), [['轉蛋', '甲箱'], ['其他', '']]);
  for (const t of ['daily', 'totals']) {
    const rows = (await db.prepare(`SELECT kind, sub FROM ${t} ORDER BY kind`).all()).results;
    assert.deepEqual(rows.map((r) => [r.kind, r.sub]), [['其他', ''], ['轉蛋', '甲箱']], t);
  }
});

test('two reporters 1.5s apart merge', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T + 1500, text: GACHA }]);
  const { results: d } = await db.prepare('SELECT * FROM drops').all();
  assert.equal(d.length, 1);
  assert.equal(d[0].reporters, 2);
  assert.equal(d[0].confirmed, 1);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM daily')).n, 1);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM totals')).n, 1);
  assert.equal(d[0].by1, 'A');
  assert.equal(d[0].by2, 'B');
});

test('2.5s apart is a different drop', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T + 2500, text: GACHA }]);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 2);
});

test('other server is a different drop', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T, text: GACHA }], { server: '貝婷' });
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 2);
});

test('third reporter writes nothing', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T + 1000, text: GACHA }]);
  const before = await snapshot(db);
  const r = await up(db, 'C', [{ at: T + 500, text: GACHA }]);
  assert.deepEqual(r, { accepted: 1, dropped: 0 });
  assert.deepEqual(await snapshot(db), before);
});

test('same person twice within 6s stays two', async () => {
  const db = openTestDb();
  const t2 = Date.parse('2026-11-28T16:05:11+08:00');
  await up(db, 'A', [{ at: T, text: GACHA }, { at: t2, text: GACHA }]);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 2);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM daily')).n, 2);
});

test('same text twice within 1s in one batch stays two', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }, { at: T + 800, text: GACHA }]);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 2);
  await up(db, 'B', [{ at: T + 900, text: GACHA }, { at: T + 100, text: GACHA }]);
  const { results } = await db.prepare('SELECT reporters, confirmed FROM drops').all();
  assert.deepEqual(results, [{ reporters: 2, confirmed: 1 }, { reporters: 2, confirmed: 1 }]);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM daily')).n, 2);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM totals')).n, 2);
});

test('retrying the same batch writes nothing new', async () => {
  const db = openTestDb();
  const items = [{ at: T, text: GACHA }, { at: T + 800, text: GACHA }, { at: T, text: DUNGEON }];
  await up(db, 'A', items);
  const before = await snapshot(db);
  const r = await up(db, 'A', items);
  assert.deepEqual(r, { accepted: 3, dropped: 0 });
  assert.deepEqual(await snapshot(db), before);
});

test('clock offset is corrected before matching', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T + 180_000 + 300, text: GACHA }], { offsetMs: -180_000 });
  const { results: d } = await db.prepare('SELECT * FROM drops').all();
  assert.equal(d.length, 1);
  assert.equal(d[0].reporters, 2);
});

test('stored at is the corrected time', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T + 5000, text: GACHA }], { offsetMs: -5000 });
  assert.equal((await one(db, 'SELECT at FROM drops')).at, T);
});

test('out of range and unknown text are dropped', async () => {
  const db = openTestDb();
  const r = await up(db, 'A', [
    { at: NOW + 60_000, text: GACHA },
    { at: NOW - 25 * 3600_000, text: DUNGEON },
    { at: T, text: 'Tiunjiun成為了第一位一代宗師.恭喜!' },
    { at: T, text: CRAFT },
  ]);
  assert.deepEqual(r, { accepted: 1, dropped: 3 });
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 1);
});

test('daily equals drops', async () => {
  const db = openTestDb();
  const base = Date.parse('2026-11-28T23:59:58+08:00');
  const now = base + 3600_000;
  const mix = [
    { at: base - 9000, text: DUNGEON },
    { at: base - 8000, text: '測甲** 已從 喀輪巴斯深淵 那獲得了 某物 . (CHANNEL1)' },
    { at: base - 7000, text: CRAFT },
    { at: base - 6000, text: CHEST },
    { at: base - 5000, text: GACHA },
    { at: base - 4000, text: '某人獲得不在表上的東西道具.' },
    { at: base, text: GACHA },
    { at: base + 3000, text: GACHA }, // next Taipei day
    { at: base + 4000, text: DUNGEON },
  ];
  const go = (server, userId, shift) => ingest(db, {
    server, userId, offsetMs: 0, nowMs: now, gacha,
    items: mix.map((x) => ({ at: x.at + shift, text: x.text })),
  });
  await go('娜歐', 'A', 0);
  await go('娜歐', 'B', 700);
  await go('娜歐', 'C', -400);
  await go('貝婷', 'A', 0);
  await go('貝婷', 'D', 1200);
  const drops = (await one(db, 'SELECT COUNT(*) c FROM drops')).c;
  assert.equal(drops, mix.length * 2);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM daily')).n, drops);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM totals')).n, drops);
  assert.equal((await one(db, "SELECT COUNT(DISTINCT day) c FROM daily")).c, 2);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops WHERE reporters <> 2')).c, 0);
});

test('uploads no longer write reports', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }, { at: T, text: DUNGEON }, { at: T, text: CRAFT }]);
  await up(db, 'B', [{ at: T + 500, text: GACHA }, { at: T + 500, text: CHEST }]);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM reports')).c, 0);
  assert.equal((await db.prepare('SELECT reporters FROM drops WHERE text = ?').bind(GACHA).first()).reporters, 2);
});

test('legacy drop without by1 can be confirmed once', async () => {
  const db = openTestDb();
  await db.prepare(`INSERT INTO drops (server, kind, sub, name, item, at, text, reporters)
    VALUES ('娜歐', '轉蛋', '甲箱', 'n', '精靈形象變換藥水(永恆太陽神)', ?, ?, 1)`).bind(T, GACHA).run();
  await up(db, 'B', [{ at: T, text: GACHA }]);
  const row = () => one(db, 'SELECT COUNT(*) c, reporters, confirmed, by1, by2 FROM drops');
  assert.deepEqual(await row(), { c: 1, reporters: 2, confirmed: 1, by1: null, by2: 'B' });
  await up(db, 'C', [{ at: T, text: GACHA }]);
  assert.deepEqual(await row(), { c: 1, reporters: 2, confirmed: 1, by1: null, by2: 'B' });
});

test('a user never confirms their own drop', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'A', [{ at: T + 500, text: GACHA }, { at: T, text: GACHA }], { nowMs: NOW + 30_000 });
  const { results } = await db.prepare('SELECT reporters, by1, by2 FROM drops ORDER BY at').all();
  assert.deepEqual(results.map((x) => ({ ...x })), [{ reporters: 1, by1: 'A', by2: null }, { reporters: 1, by1: 'A', by2: null }]);
});

function counting(db) {
  const c = { queries: 0, batches: 0 };
  const wrap = (st) => ({
    ...st,
    bind: (...a) => wrap(st.bind(...a)),
    all: () => (c.queries++, st.all()),
    first: () => (c.queries++, st.first()),
    run: () => (c.queries++, st.run()),
  });
  return { c, db: { prepare: (sql) => wrap(db.prepare(sql)), batch: (s) => (c.batches++, db.batch(s)) } };
}

test('uses at most 3 queries and 1 batch', async () => {
  const raw = openTestDb();
  const { c, db } = counting(raw);
  const many = Array.from({ length: 150 }, (_, i) => ({ at: T - i * 10, text: `p${i}獲得精靈形象變換藥水(永恆太陽神)道具.` }));
  await up(db, 'A', many);
  assert.ok(c.queries <= 3, `queries ${c.queries}`);
  assert.equal(c.batches, 1);
  assert.equal((await one(raw, 'SELECT COUNT(*) c FROM drops')).c, 150);
  c.queries = 0; c.batches = 0;
  await up(db, 'B', many.concat([{ at: T, text: CRAFT }]));
  assert.ok(c.queries <= 3, `queries ${c.queries}`);
  assert.equal(c.batches, 1);
  assert.equal((await one(raw, 'SELECT COUNT(*) c FROM drops WHERE confirmed = 1')).c, 150);
});

test('nothing to write means no batch', async () => {
  const { c, db } = counting(openTestDb());
  await up(db, 'A', [{ at: T, text: '不是上廣' }]);
  assert.equal(c.batches, 0);
  assert.equal(c.queries, 0);
  await up(db, 'A', []); // heartbeat: one statement, no batch
  assert.equal(c.batches, 0);
  assert.equal(c.queries, 1);
  c.queries = 0;
  await up(db, 'A', [{ at: T, text: GACHA }]);
  c.queries = 0; c.batches = 0;
  await up(db, 'A', [{ at: T, text: GACHA }]);
  assert.equal(c.batches, 0);
  assert.ok(c.queries <= 3);
});

// Holds every batch until release(), so two ingests can both read before either writes.
function gated(db) {
  const waiting = [];
  return {
    db: { prepare: (sql) => db.prepare(sql), batch: (s) => new Promise((ok) => waiting.push(() => ok(db.batch(s)))) },
    async release() { while (waiting.length) await waiting.shift()(); },
  };
}
const flush = () => new Promise((r) => setImmediate(r));

test('interleaved uploads of one drop insert it once', async () => {
  const raw = openTestDb();
  await up(raw, 'A', [{ at: T - 60_000, text: CRAFT }]); // unrelated older row
  const g = gated(raw);
  const a = up(g.db, 'A', [{ at: T, text: GACHA }]);
  const b = up(g.db, 'B', [{ at: T - 100, text: DUNGEON }, { at: T + 500, text: GACHA }]);
  await flush();
  await g.release();
  assert.deepEqual(await Promise.all([a, b]), [{ accepted: 1, dropped: 0 }, { accepted: 2, dropped: 0 }]);
  const { results } = await raw.prepare('SELECT text, reporters, confirmed, by1, by2 FROM drops ORDER BY at').all();
  assert.deepEqual(results.map((x) => ({ ...x })), [
    { text: CRAFT, reporters: 1, confirmed: 0, by1: 'A', by2: null },
    { text: DUNGEON, reporters: 1, confirmed: 0, by1: 'B', by2: null },
    { text: GACHA, reporters: 2, confirmed: 1, by1: 'A', by2: 'B' },
  ]);
  assert.equal((await one(raw, 'SELECT SUM(n) n FROM daily')).n, 3);
  assert.equal((await one(raw, 'SELECT SUM(n) n FROM totals')).n, 3);
});

test('interleaved same-text pairs stay two drops with two reporters each', async () => {
  const raw = openTestDb();
  const g = gated(raw);
  const a = up(g.db, 'A', [{ at: T, text: GACHA }, { at: T + 800, text: GACHA }]);
  const b = up(g.db, 'B', [{ at: T + 100, text: GACHA }, { at: T + 900, text: GACHA }]);
  const c = up(g.db, 'C', [{ at: T + 50, text: GACHA }]);
  await flush();
  await g.release();
  await Promise.all([a, b, c]);
  const { results } = await raw.prepare('SELECT reporters, confirmed FROM drops ORDER BY at').all();
  assert.deepEqual(results.map((x) => ({ ...x })), [{ reporters: 2, confirmed: 1 }, { reporters: 2, confirmed: 1 }]);
  assert.equal((await one(raw, 'SELECT COUNT(by1) + COUNT(by2) n FROM drops')).n, 4);
  assert.equal((await one(raw, 'SELECT SUM(n) n FROM daily')).n, 2);
  assert.equal((await one(raw, 'SELECT SUM(n) n FROM totals')).n, 2);
});

test('a user creates at most perHour new drops per hour; matches still count', async () => {
  const db = openTestDb();
  const fake = (p, i) => ({ at: T - i * 10, text: `${p}${i}獲得精靈形象變換藥水(永恆太陽神)道具.` });
  await up(db, 'B', [{ at: T, text: DUNGEON }]);
  const r1 = await up(db, 'A', Array.from({ length: 140 }, (_, i) => fake('p', i)), { perHour: 150 });
  assert.deepEqual(r1, { accepted: 140, dropped: 0 });
  const r2 = await up(db, 'A', [{ at: T + 300, text: DUNGEON }, ...Array.from({ length: 20 }, (_, i) => fake('q', i))],
    { nowMs: NOW + 30_000, perHour: 150 });
  assert.deepEqual(r2, { accepted: 11, dropped: 10 });
  assert.equal((await one(db, "SELECT hour_n FROM contributors WHERE user_id = 'A'")).hour_n, 150);
  assert.equal((await one(db, "SELECT reporters FROM drops WHERE kind = '副本'")).reporters, 2);
  assert.equal((await one(db, 'SELECT SUM(n) n FROM totals')).n, 151);
  const later = await up(db, 'A', [fake('r', 0)], { nowMs: NOW + 3600_000, perHour: 150 });
  assert.deepEqual(later, { accepted: 1, dropped: 0 });
});

const counts = async (db) => (await db.prepare(
  'SELECT server, user_id, hour, hour_n, day, day_n FROM contributors ORDER BY server, user_id',
).all()).results;
const seed = (db, rows) => Promise.all(rows.map(([server, user, hour, hourN, day, dayN]) => db.prepare(
  'INSERT INTO contributors (server, user_id, last_at, hour, hour_n, day, day_n) VALUES (?, ?, ?, ?, ?, ?, ?)',
).bind(server, user, NOW, hour, hourN, day, dayN).run()));
const H = utcHour(NOW);
const D = utcDay(NOW);
const fakes = (p, n) => Array.from({ length: n }, (_, i) => ({ at: T - i * 10, text: `${p}${i}獲得精靈形象變換藥水(永恆太陽神)道具.` }));

test('utcHour and utcDay use UTC', () => {
  assert.equal(utcDay(Date.parse('2026-11-28T23:59:59Z')), '2026-11-28');
  assert.equal(utcDay(Date.parse('2026-11-29T00:00:00Z')), '2026-11-29');
  assert.equal(utcHour(7200_000), 2);
});

test("new drops add to the uploader's hour and day counts", async () => {
  const db = openTestDb();
  await up(db, 'A', fakes('p', 3));
  assert.deepEqual(await counts(db), [{ server: '娜歐', user_id: 'A', hour: H, hour_n: 3, day: D, day_n: 3 }]);
});

test('the hourly cap sums every server of one user', async () => {
  const db = openTestDb();
  await seed(db, [['貝婷', 'A', H, 498, D, 498]]);
  assert.deepEqual(await up(db, 'A', fakes('p', 5)), { accepted: 2, dropped: 3 });
});

test('a user creates at most 3,000 new drops per UTC day', async () => {
  const db = openTestDb();
  await seed(db, [['貝婷', 'A', H - 1, 0, D, 2998]]);
  assert.deepEqual(await up(db, 'A', fakes('p', 5)), { accepted: 2, dropped: 3 });
});

test('the site creates at most 9,000 new drops per UTC day, confirmations still count', async () => {
  const db = openTestDb();
  await seed(db, [['娜歐', 'X', H, 0, D, 8999]]);
  assert.deepEqual(await up(db, 'B', [{ at: T, text: DUNGEON }]), { accepted: 1, dropped: 0 });
  const r = await up(db, 'A', [{ at: T + 300, text: DUNGEON }, ...fakes('p', 2)]);
  assert.deepEqual(r, { accepted: 1, dropped: 2 });
  assert.equal((await one(db, "SELECT reporters FROM drops WHERE kind = '副本'")).reporters, 2);
});

test('a new UTC hour starts a fresh hourly count', async () => {
  const db = openTestDb();
  await seed(db, [['娜歐', 'A', H - 1, 500, D, 500]]);
  assert.deepEqual(await up(db, 'A', fakes('p', 2)), { accepted: 2, dropped: 0 });
  assert.deepEqual(await counts(db), [{ server: '娜歐', user_id: 'A', hour: H, hour_n: 2, day: D, day_n: 502 }]);
});

test("yesterday's counts do not count toward today", async () => {
  const db = openTestDb();
  await seed(db, [['娜歐', 'A', H - 30, 500, '2000-01-01', 3000], ['貝婷', 'X', H - 30, 0, '2000-01-01', 9000]]);
  assert.deepEqual(await up(db, 'A', fakes('p', 2)), { accepted: 2, dropped: 0 });
  const a = (await counts(db)).find((r) => r.user_id === 'A');
  assert.equal(a.day, D);
  assert.equal(a.day_n, 2);
});

test('retrying the same batch does not add to the counters', async () => {
  const db = openTestDb();
  const items = fakes('p', 3);
  await up(db, 'A', items);
  await up(db, 'A', items, { nowMs: NOW + 1000 });
  assert.equal((await counts(db))[0].hour_n, 3);
});

test('an upload with only confirmations writes no counter change', async () => {
  const db = openTestDb();
  await up(db, 'B', [{ at: T, text: DUNGEON }]);
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T, text: GACHA }], { nowMs: NOW + SEEN_STEP_MS - 1 });
  assert.equal((await counts(db)).find((r) => r.user_id === 'B').hour_n, 1);
});

test('texts over 200 characters are dropped', async () => {
  const db = openTestDb();
  const tail = '獲得精靈形象變換藥水(永恆太陽神)道具.';
  const ok = 'a'.repeat(200 - tail.length) + tail;
  const r = await up(db, 'A', [{ at: T, text: ok }, { at: T, text: 'b' + ok }]);
  assert.deepEqual(r, { accepted: 1, dropped: 1 });
  assert.equal((await one(db, 'SELECT length(text) n FROM drops')).n, 200);
});

const seen = async (db) => (await db.prepare('SELECT server, user_id, last_at FROM contributors ORDER BY server, user_id').all()).results;

test('first upload records the contributor', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  assert.deepEqual(await seen(db), [{ server: '娜歐', user_id: 'A', last_at: NOW }]);
});

test('contributor is written at most once per SEEN_STEP_MS', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'A', [{ at: T + 1000, text: DUNGEON }], { nowMs: NOW + SEEN_STEP_MS - 1 });
  assert.equal((await seen(db))[0].last_at, NOW);
  await up(db, 'A', [{ at: T + 2000, text: DUNGEON }], { nowMs: NOW + SEEN_STEP_MS });
  assert.equal((await seen(db))[0].last_at, NOW + SEEN_STEP_MS);
});

test('each server keeps its own contributor row', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'A', [{ at: T, text: GACHA }], { server: '貝婷' });
  assert.deepEqual((await seen(db)).map((r) => r.server), ['娜歐', '貝婷']);
});

test('invalid-only upload is not a contribution', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: '普通聊天' }, { at: NOW - 2 * 86_400_000, text: GACHA }]);
  assert.deepEqual(await seen(db), []);
});

// mogugi sends items: [] as a heartbeat when it has seen no 上廣 for a while.
test('an empty upload is a heartbeat: it records the contributor, throttled, with no counts', async () => {
  const db = openTestDb();
  assert.deepEqual(await up(db, 'A', []), { accepted: 0, dropped: 0 });
  assert.deepEqual(await seen(db), [{ server: '娜歐', user_id: 'A', last_at: NOW }]);
  assert.deepEqual((await counts(db)).map((r) => [r.hour_n, r.day_n]), [[0, 0]]);
  await up(db, 'A', [], { nowMs: NOW + SEEN_STEP_MS - 1 });
  assert.equal((await seen(db))[0].last_at, NOW);
  await up(db, 'A', [], { nowMs: NOW + SEEN_STEP_MS });
  assert.equal((await seen(db))[0].last_at, NOW + SEEN_STEP_MS);
  assert.equal((await one(db, 'SELECT COUNT(*) c FROM drops')).c, 0);
});

test('a heartbeat keeps this hour and day upload counts', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'A', [], { nowMs: NOW + SEEN_STEP_MS });
  const [r] = await counts(db);
  assert.deepEqual([r.hour_n, r.day_n], [1, 1]);
  assert.equal((await seen(db))[0].last_at, NOW + SEEN_STEP_MS);
});

test('duplicates-only upload still counts', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T, text: GACHA }]);
  await up(db, 'B', [{ at: T, text: GACHA }]); // confirms: reporters = 2
  const r = await up(db, 'C', [{ at: T, text: GACHA }]); // 3rd reporter: nothing else to write
  assert.deepEqual(r, { accepted: 1, dropped: 0 });
  assert.deepEqual((await seen(db)).map((x) => x.user_id), ['A', 'B', 'C']);
});

test('contributor last_at is server time', async () => {
  const db = openTestDb();
  await up(db, 'A', [{ at: T - 3 * 3600_000, text: GACHA }], { offsetMs: 3 * 3600_000 });
  assert.equal((await seen(db))[0].last_at, NOW);
});
