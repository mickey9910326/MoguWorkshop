import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb } from './d1.mjs';
import { craftSeries, CRAFT_SERIES } from '../src/drops/craft.js';
import { CRAFT_SERIES as UI_SERIES } from '../public/_shared/drops/model.js';

const SAMPLES = [
  ['靈魂解放者治癒魔杖', '靈魂解放者系列'],
  ['靈魂解放者盾牌', '靈魂解放者系列'],
  ['布里安安德斯秘術手套', '布里安安系列'],
  ['布里安安德斯重裝盔甲(女性用)', '布里安安系列'],
  ['破滅長袍(男性用)', '破滅長袍'],
  ['深淵長袍(男性用)', '破滅長袍'], // the earlier stage of 破滅長袍
  ['某種新的製作物', '其他'],
];

test('craftSeries groups crafted items by name prefix', () => {
  for (const [item, series] of SAMPLES) assert.equal(craftSeries(item), series, item);
  assert.equal(craftSeries(null), '其他');
  assert.equal(craftSeries(''), '其他');
});

test('the page lists the same series, in this order', () => {
  assert.deepEqual(CRAFT_SERIES, ['靈魂解放者系列', '布里安安系列', '破滅長袍', '其他']);
  assert.deepEqual(UI_SERIES, CRAFT_SERIES);
});

test('0006 groups existing crafts and rebuilds their daily/totals rows', async () => {
  const db = openTestDb({ stopBefore: '0006' });
  const run = (sql) => db.prepare(sql).run();
  const day = '2026-12-10';
  const at = Date.parse('2026-12-10T12:00:00+08:00');
  let id = 0;
  for (const [item] of SAMPLES) {
    id++;
    await run(`INSERT INTO drops (id, server, kind, sub, name, item, at, text) VALUES (${id}, '娜歐', '製作', '', 'n', '${item}', ${at + id}, 't${id}')`);
    await run(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) VALUES ('娜歐', '製作', '', '${item}', '${day}', 1, ${at + id})`);
    await run(`INSERT INTO totals (server, kind, sub, item, n, last_at) VALUES ('娜歐', '製作', '', '${item}', 1, ${at + id})`);
  }
  // Written by the new Worker before the migration ran: already grouped, must not double up.
  await run(`INSERT INTO drops (id, server, kind, sub, name, item, at, text) VALUES (99, '娜歐', '製作', '破滅長袍', 'n', '破滅長袍(男性用)', ${at + 99}, 't99')`);
  await run(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) VALUES ('娜歐', '製作', '破滅長袍', '破滅長袍(男性用)', '${day}', 1, ${at + 99})`);
  await run(`INSERT INTO totals (server, kind, sub, item, n, last_at) VALUES ('娜歐', '製作', '破滅長袍', '破滅長袍(男性用)', 1, ${at + 99})`);
  // A hidden craft does not count, and other kinds are left alone.
  await run(`INSERT INTO drops (id, server, kind, sub, name, item, at, text, hidden) VALUES (100, '娜歐', '製作', '', 'n', '靈魂解放者拳套', ${at}, 't100', 1)`);
  await run(`INSERT INTO daily (server, kind, sub, item, day, n, last_at) VALUES ('娜歐', '副本', '格倫貝爾納', 'x', '${day}', 5, ${at})`);

  await db.migrateRest();

  const all = async (sql) => (await db.prepare(sql).all()).results;
  const drops = await all("SELECT item, sub FROM drops WHERE kind = '製作' AND hidden = 0 AND id < 99 ORDER BY id");
  assert.deepEqual(drops.map((r) => [r.item, r.sub]), SAMPLES.map(([item]) => [item, craftSeries(item)]));
  assert.equal((await all("SELECT sub FROM drops WHERE id = 100"))[0].sub, '靈魂解放者系列');

  const daily = await all("SELECT sub, item, day, n FROM daily WHERE kind = '製作' ORDER BY sub, item");
  assert.ok(daily.every((r) => r.sub !== ''), JSON.stringify(daily));
  assert.deepEqual(daily.find((r) => r.item === '破滅長袍(男性用)'), { sub: '破滅長袍', item: '破滅長袍(男性用)', day, n: 2 });
  assert.equal(daily.reduce((a, r) => a + r.n, 0), SAMPLES.length + 1);
  const totals = await all("SELECT sub, item, n FROM totals WHERE kind = '製作'");
  assert.ok(totals.every((r) => r.sub !== ''));
  assert.equal(totals.find((r) => r.item === '破滅長袍(男性用)').n, 2);
  assert.equal(totals.reduce((a, r) => a + r.n, 0), SAMPLES.length + 1);
  assert.deepEqual(await all("SELECT n FROM daily WHERE kind = '副本'"), [{ n: 5 }]);
});
