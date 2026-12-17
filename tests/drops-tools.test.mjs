import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openTestDb } from './d1.mjs';
import { ingest } from '../src/drops/store.js';
import { parseOfficialPage, idFromArg } from '../tools/gacha-fetch.mjs';
import { resubSql } from '../tools/drops-resub.mjs';

const URL20436 = 'https://mabinogi-event.beanfun.com/EventAD/EventAD?EventADID=20436';
const html = readFileSync(new URL('./fixtures/gacha-20436.html', import.meta.url), 'utf8');
const box = parseOfficialPage(html, '20436', URL20436);

test('parses the official page', () => {
  assert.equal(box.id, '20436');
  assert.equal(box.name, '霜雪白兔箱子');
  assert.equal(box.url, URL20436);
  assert.equal(box.start, '2026-11-26T07:00+08:00');
  assert.equal(box.end, '2026-12-24T07:00+08:00');
  assert.equal(box.items.length, 120);
  const n = (g) => box.items.filter((i) => i.grade === g).length;
  assert.deepEqual([n('S'), n('A'), n('B'), n('C')], [53, 25, 17, 25]);
  assert.deepEqual(box.items[0], { grade: 'S', category: '潮流', item: '特別霜雪白兔舒適服裝(男性用)', pct: 0.0722 });
  const last = box.items.at(-1);
  assert.equal(last.item, '苦惱中姿勢卡片');
  assert.equal(last.pct, 1.8061);
  assert.equal(Math.round(box.items.reduce((a, i) => a + i.pct, 0) * 100) / 100, 100);
});

test('12 AM / PM convert correctly, "/" category becomes empty', () => {
  const page = `<div class="h1Title"> X箱 </div><span>2026/01/02 PM 12:30~</span><span>2026/01/03 AM 12:05</span>
    <table><tr><td>等級</td></tr>
    <tr><td>&nbsp;B 等級&nbsp;</td><td><span>/</span></td><td><b>A&amp;B</b> 道具</td><td> 1.5% </td></tr></table>`;
  const b = parseOfficialPage(page, '1', 'u');
  assert.equal(b.start, '2026-01-02T12:30+08:00');
  assert.equal(b.end, '2026-01-03T00:05+08:00');
  assert.deepEqual(b.items, [{ grade: 'B', category: '', item: 'A&B 道具', pct: 1.5 }]);
});

test('missing pieces throw instead of producing partial data', () => {
  assert.throws(() => parseOfficialPage(html.replace(/<table[\s\S]*<\/table>/i, ''), '1', 'u'), /no item rows/);
  assert.throws(() => parseOfficialPage(html.replace('霜雪白兔箱子', ''), '1', 'u'), /name/);
  assert.throws(() => parseOfficialPage(html.replace(/2026\/11\/26 AM/, 'x'), '1', 'u'), /period/);
  assert.throws(() => parseOfficialPage(html.replace('0.0722%', 'n/a'), '1', 'u'), /bad row/);
});

test('idFromArg accepts an id or a url', () => {
  assert.equal(idFromArg('20436'), '20436');
  assert.equal(idFromArg(URL20436), '20436');
  assert.throws(() => idFromArg('https://x/y'));
});

const T0 = Date.parse('2026-12-01T12:00:00+08:00');
const say = (n) => `範例玩家獲得${n}道具.`;

test('resubSql re-assigns sub and rebuilds aggregates from visible rows only', async () => {
  const db = openTestDb();
  const s1 = box.items[0].item;
  const names = [s1, '特別版霜雪白兔舒適服裝(女性用)', '外部物品', "it'em"];
  const items = [];
  names.forEach((n, i) => { items.push({ text: say(n), at: T0 + i * 60_000 }); });
  items.push({ text: say(s1), at: T0 + 10 * 60_000 }); // same item again, other time
  // Before the table exists everything is ungrouped.
  await ingest(db, { server: '娜歐', userId: 'u1', items, offsetMs: 0, nowMs: T0 + 3600_000, gacha: { boxes: [], manual: {} } });
  await db.prepare("UPDATE drops SET hidden = 1 WHERE at = ?").bind(T0 + 10 * 60_000).run();
  await ingest(db, { server: '貝婷', userId: 'u1', items: [{ text: '測甲** 已成功製作 靈魂解放者治癒魔杖 . (CHANNEL4)', at: T0 }], offsetMs: 0, nowMs: T0 + 3600_000, gacha: { boxes: [], manual: {} } });

  const manual = { aliases: { '特別版霜雪白兔舒適服裝(女性用)': '特別霜雪白兔舒適服裝(女性用)' }, items: {} };
  const sql = resubSql({ boxes: [box], manual });
  for (const st of sql.split(';\n').map((s) => s.trim()).filter(Boolean)) await db.prepare(st).run();

  const subs = (await db.prepare("SELECT item, sub FROM drops WHERE kind='轉蛋' ORDER BY at").all()).results;
  assert.deepEqual(subs.map((r) => r.sub), ['霜雪白兔箱子', '霜雪白兔箱子', '未分組', '未分組', '霜雪白兔箱子']);
  // Crafts are not the gacha resub's business: their series stays as ingest wrote it.
  assert.equal((await db.prepare("SELECT sub FROM drops WHERE kind='製作'").first()).sub, '靈魂解放者系列');

  const agg = await db.prepare(`SELECT
    (SELECT sum(n) FROM daily WHERE kind='轉蛋') dn, (SELECT sum(n) FROM totals WHERE kind='轉蛋') tn,
    (SELECT count(*) FROM drops WHERE kind='轉蛋' AND hidden = 0) c,
    (SELECT sum(n) FROM totals WHERE kind='製作') craft`).first();
  // One of the five gacha rows is hidden: aggregates equal the visible rows.
  assert.equal(agg.c, 4);
  assert.equal(agg.dn, agg.c);
  assert.equal(agg.tn, agg.c);
  assert.equal(agg.craft, 1);
  const t = (await db.prepare("SELECT n, last_at FROM totals WHERE kind='轉蛋' AND sub='霜雪白兔箱子' AND item=?").bind(s1).first());
  assert.deepEqual({ ...t }, { n: 1, last_at: T0 });
  const d = await db.prepare("SELECT day FROM daily WHERE item=?").bind(s1).first();
  assert.equal(d.day, '2026-12-01');
});

test('resubSql only touches rows whose sub changes', () => {
  const sql = resubSql({ boxes: [box], manual: {} });
  assert.match(sql, /AND sub <> /);
});

test('resubSql statements stay bounded with many boxes and match boxOf', async () => {
  const boxes = [];
  for (let b = 0; b < 40; b++) {
    const day = (n) => new Date(Date.parse('2026-01-01T07:00:00Z') + n * 30 * 86400_000).toISOString().slice(0, 16) + '+00:00';
    boxes.push({
      id: String(b), name: `箱子${b}`, url: 'u', start: day(b), end: day(b + 1),
      items: Array.from({ length: 60 }, (_, i) => ({ grade: 'S', category: '', item: `物品${b}-${i}-${'長'.repeat(15)}`, pct: 1 })),
    });
  }
  const data = { boxes, manual: { aliases: {}, items: {} } };
  const sql = resubSql(data);
  const stmts = sql.split(';\n').map((s) => s.trim()).filter(Boolean);
  for (const st of stmts) assert.ok(Buffer.byteLength(st) < 90_000);

  const db = openTestDb();
  const probes = [[boxes[3].items[5].item, Date.parse(boxes[3].start) + 1000], ['不存在', Date.parse(boxes[0].start)]];
  for (const [item, at] of probes) {
    await db.prepare("INSERT INTO drops (server, kind, sub, name, item, at, text) VALUES ('娜歐','轉蛋','舊',?,?,?,?)")
      .bind('x', item, at, item + at).run();
  }
  for (const st of stmts) await db.prepare(st).run();
  const { boxOf } = await import('../src/drops/gacha.js');
  for (const [item, at] of probes) {
    const r = await db.prepare('SELECT sub FROM drops WHERE item = ?').bind(item).first();
    assert.equal(r.sub, boxOf(data, item, at));
  }
  assert.equal((await db.prepare("SELECT name FROM sqlite_master WHERE name='resub_known'").first()), null);
});

test('parseOfficialPage: 3-column page without 分類 (20537)', () => {
  const h = readFileSync(new URL('./fixtures/gacha-20537.html', import.meta.url), 'utf8');
  const b = parseOfficialPage(h, '20537', 'https://mabinogi-event.beanfun.com/EventAD/EventAD?EventADID=20537');
  assert.ok(b.items.length > 0);
  assert.ok(b.items.every((i) => i.category === ''));
  assert.ok(b.items.some((i) => i.item === '謬特低語髮型美容兌換券(男性用)'));
  assert.ok(b.items.reduce((a, i) => a + i.pct, 0) < 100.05, '美容密技 table must be skipped');
});
