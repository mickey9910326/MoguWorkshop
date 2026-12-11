import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openTestDb } from './d1.mjs';
import { ingest } from '../src/drops/store.js';
import { parseOfficialPage, readGacha, bundleText, BASE } from '../tools/gacha-fetch.mjs';
import { checkBox } from '../tools/gacha-check.mjs';
import { classifyPage, scanWindow, scanEntry } from '../tools/gacha-scan.mjs';
import { resubSql, sinceForChange } from '../tools/drops-resub.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const data = readGacha();

test('parseOfficialPage takes the box sale page from the body, never the shared footer link', () => {
  const sale = (id) => parseOfficialPage(fixture(`gacha-${id}.html`), id, BASE + id).sale;
  const G = 'https://mabinogi-gama-event.beanfun.com/index?Url=';
  assert.equal(sale('20495'), G + '926DD89DFB1E362371008480F4615115.4529');
  assert.equal(sale('20436'), G + '43821100FB624E74E476A1C12087C465.4525');
  assert.equal(sale('20413'), G + 'A7DC2B9AA4439E8631E2861D4F030BDA.4524');
  assert.equal(sale('20315'), undefined); // only the footer link: no sale page
});

test('scanEntry reports the sale page, or null when the page has none', () => {
  const others = data.boxes.filter((b) => b.id !== '20495' && b.id !== '20315');
  const e = scanEntry(fixture('gacha-20495.html'), '20495', BASE + '20495', others);
  assert.equal(e.name, '幕星晚宴箱子');
  assert.equal(e.sale, 'https://mabinogi-gama-event.beanfun.com/index?Url=926DD89DFB1E362371008480F4615115.4529');
  assert.equal(scanEntry(fixture('gacha-20315.html'), '20315', BASE + '20315', []).sale, null);
  const bad = scanEntry('<div class="h1Title">x</div>', '1', 'u', []);
  assert.equal(bad.name, null);
  assert.match(bad.problems[0], /^解析失敗：/);
});

test('every saved official page parses to exactly the committed table', () => {
  for (const id of ['20315', '20413', '20436', '20495']) {
    const box = parseOfficialPage(fixture(`gacha-${id}.html`), id, BASE + id);
    assert.deepEqual(box, data.boxes.find((b) => b.id === id), id);
  }
});

test('every committed table passes the sanity checks', () => {
  for (const b of data.boxes) assert.deepEqual(checkBox(b, data.boxes), [], b.id);
});

test('src/drops/gacha-data.js is in sync with the JSON files (run gacha-fetch --rebuild)', () => {
  const file = readFileSync(new URL('../src/drops/gacha-data.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(file, bundleText(data));
});

const base = data.boxes.find((b) => b.id === '20436');
const tweak = (f) => { const b = structuredClone(base); b.id = '99999'; f(b); return b; };
const errs = (b) => checkBox(b, data.boxes).join(' | ');

test('checkBox flags tables that look wrong', () => {
  assert.match(errs(tweak((b) => { b.items[0].pct += 1; })), /機率合計/);
  assert.match(errs(tweak((b) => { b.items = b.items.filter((i) => i.grade !== 'C'); })), /沒有 C 等級/);
  assert.match(errs(tweak((b) => { b.items[0].grade = 'SS'; })), /未知等級：SS/);
  assert.match(errs(tweak((b) => { b.items = b.items.filter((i, k) => i.grade !== 'S' || k < 5); })), /S 級 5 項/);
  assert.match(errs(tweak((b) => { b.items[0].item = '<b>x</b>'; })), /殘留標記/);
  assert.match(errs(tweak((b) => { b.items[0].item = 'A&amp;B'; })), /殘留標記/);
  assert.match(errs(tweak((b) => { b.items[1].item = b.items[0].item; })), /品名重複/);
  assert.match(errs(tweak((b) => { b.items[0].pct = 0; })), /不是正數/);
  assert.match(errs(tweak((b) => { b.start = '2026-11-25T07:00+08:00'; })), /開始時間.*不是週四 07:00/);
  assert.match(errs(tweak((b) => { b.end = '2026-12-24T08:00+08:00'; })), /結束時間/);
  assert.match(errs(tweak((b) => { b.end = '2027-03-04T07:00+08:00'; })), /期間 98 天/);
  assert.match(errs(tweak(() => {})), /跟 20436 同名同開始時間/);
  assert.match(errs(tweak((b) => { b.name = '別的箱子'; b.start = '2027-01-07T07:00+08:00'; b.end = '2027-02-04T07:00+08:00'; })), /品項表跟 20436 完全一樣/);
  // Re-fetching the same id is not a duplicate of itself.
  assert.deepEqual(checkBox(base, data.boxes), []);
});

test('classifyPage tells a gacha table from other event pages and the empty shell', () => {
  assert.equal(classifyPage(fixture('gacha-20436.html')), 'gacha');
  assert.equal(classifyPage(fixture('eventad-other-20418.html')), 'other');
  assert.equal(classifyPage(fixture('eventad-missing-20437.html')), 'missing');
});

test('scanWindow covers a little below and well above the highest known id, skipping known ones', () => {
  const ids = scanWindow(['20315', '20413', '20436'], 20, 60);
  assert.equal(ids[0], '20416');
  assert.equal(ids.at(-1), '20496');
  assert.equal(ids.length, 80);
  assert.ok(!ids.includes('20436'));
});

const box = (id, start, end, items) => ({ id, name: `箱${id}`, url: 'u', start, end, items: items.map((item) => ({ grade: 'S', category: '', item, pct: 1 })) });
const A = box('1', '2026-11-12T07:00+08:00', '2026-12-10T07:00+08:00', ['甲', '共通']);
const B = box('2', '2026-12-10T07:00+08:00', '2027-01-07T07:00+08:00', ['乙', '共通']);

test('sinceForChange finds the earliest start the change can affect', () => {
  const v1 = { boxes: [A], manual: { aliases: {}, items: {} } };
  assert.equal(sinceForChange(v1, structuredClone(v1)), null);
  assert.equal(sinceForChange(v1, { ...v1, boxes: [A, B] }), Date.parse(B.start));
  const v2 = { boxes: [A, B], manual: { aliases: {}, items: {} } };
  assert.equal(sinceForChange(v2, { ...v2, manual: { aliases: { 乙版: '乙' }, items: {} } }), Date.parse(B.start));
  assert.equal(sinceForChange(v2, { ...v2, manual: { aliases: { 共通版: '共通' }, items: {} } }), Date.parse(A.start));
  assert.equal(sinceForChange(v2, { ...v2, manual: { aliases: {}, items: { 不明: '2' } } }), Date.parse(B.start));
  assert.equal(sinceForChange(v2, { ...v2, manual: { aliases: { 沒人用: '不在表上' }, items: {} } }), null);
});

test('resubSql with since only regroups newer drops and keeps aggregates equal to visible rows', async () => {
  const db = openTestDb();
  const old = Date.parse('2026-12-03T12:00+08:00');
  const fresh = Date.parse('2026-12-10T08:00+08:00');
  const say = (n) => `範例玩家獲得${n}道具.`;
  const empty = { boxes: [], manual: {} };
  const put = (items, nowMs) => ingest(db, { server: '娜歐', userId: 'u1', items, offsetMs: 0, nowMs, gacha: empty });
  await put([{ text: say('乙'), at: old }, { text: say('共通'), at: old + 1000 * 60 }], old + 60_000 * 5);
  await put([{ text: say('乙'), at: fresh }, { text: say('共通'), at: fresh + 60_000 }, { text: say('共通'), at: fresh + 120_000 }], fresh + 600_000);
  await db.prepare('UPDATE drops SET hidden = 1 WHERE at = ?').bind(fresh + 120_000).run();
  await db.prepare("UPDATE daily SET n = n - 1 WHERE item = '共通' AND day = '2026-12-10'").run();
  await db.prepare("UPDATE totals SET n = n - 1 WHERE item = '共通'").run();

  const sql = resubSql({ boxes: [A, B], manual: {} }, { since: Date.parse(B.start) });
  for (const st of sql.split(';\n').map((s) => s.trim()).filter(Boolean)) await db.prepare(st).run();

  const subs = (await db.prepare("SELECT at, item, sub FROM drops ORDER BY at").all()).results.map((r) => `${r.at === old || r.at === old + 60_000 ? '舊' : '新'}${r.item}:${r.sub}`);
  assert.deepEqual(subs, ['舊乙:未分組', '舊共通:未分組', '新乙:箱2', '新共通:箱2', '新共通:箱2']);
  const agg = await db.prepare(`SELECT (SELECT sum(n) FROM daily) d, (SELECT sum(n) FROM totals) t,
    (SELECT count(*) FROM drops WHERE hidden = 0) c`).first();
  assert.deepEqual({ ...agg }, { d: 4, t: 4, c: 4 });
  const t = (await db.prepare("SELECT sub, item, n FROM totals ORDER BY sub, item").all()).results.map((r) => `${r.sub}/${r.item}=${r.n}`);
  assert.deepEqual(t, ['未分組/乙=1', '未分組/共通=1', '箱2/乙=1', '箱2/共通=1']);
  const days = (await db.prepare("SELECT day, sum(n) n FROM daily GROUP BY day ORDER BY day").all()).results.map((r) => `${r.day}=${r.n}`);
  assert.deepEqual(days, ['2026-12-03=2', '2026-12-10=2']);
  assert.equal(await db.prepare("SELECT name FROM sqlite_master WHERE name='resub_keys'").first(), null);
});

test('parseOfficialPage folds same-named rows (20495 lists dyes on several rows) into one with summed odds', () => {
  const box = parseOfficialPage(fixture('gacha-20495.html'), '20495', BASE + '20495');
  const dye = box.items.filter((i) => i.item === '指定染色劑');
  assert.deepEqual(dye.map((i) => i.pct), [5.3106]);
  assert.equal(box.items.filter((i) => i.item === '寵物指定顏色染劑')[0].pct, 3.5404);
  assert.deepEqual(checkBox(box, data.boxes), []);
});
