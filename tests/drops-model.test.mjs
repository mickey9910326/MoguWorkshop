import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHash, buildHash, filterFeed, kindCounts, subCounts, shareRows, fmtTime, endLabel,
  gachaInfo, sTotalOf, feedRowHtml, itemLineHtml, emptyHtml, EMPTY_TEXT, STAT_KINDS, RANGES, gachaGroups, crumbSub, newRows,
  SHARE_COLS, FEED_COLS, DEFAULT_FEED_SORT, defaultShareSort, nextSort, sortShare, sortFeed, sortTh,
  contribLine, defaultStatSub, feedSubs,
} from '../public/_shared/drops/model.js';
import * as model from '../public/_shared/drops/model.js';

test('contribLine lists every server with its count', () => {
  assert.equal(contribLine({ windowMin: 30, servers: { 娜歐: 2, 貝婷: 0, 愛麗沙: 1 } }),
    '<span class="lbl">最近 30 分鐘貢獻人數</span>'
    + '<span class="srv">娜歐 <b>2</b></span><span class="srv zero">貝婷 <b>0</b></span><span class="srv">愛麗沙 <b>1</b></span>');
  assert.equal(contribLine(null), '');
  assert.equal(contribLine({ windowMin: 30 }), '');
});

test('contribLine escapes what the server sent', () => {
  const html = contribLine({ windowMin: '<i>', servers: { '<b>x</b>': '<img>' } });
  assert.ok(!html.includes('<i>') && !html.includes('<b>x') && !html.includes('<img>'), html);
});

test('defaultStatSub: 副本 starts at the busiest dungeon, 轉蛋 at the first box on sale', () => {
  assert.equal(defaultStatSub('副本', ['A', 'B'], []), 'A');
  assert.equal(defaultStatSub('轉蛋', ['舊箱', '新箱'], ['新箱']), '新箱');
  assert.equal(defaultStatSub('轉蛋', ['舊箱'], []), '舊箱');
  assert.equal(defaultStatSub('副本', [], []), null);
  assert.equal(defaultStatSub('製作', ['靈魂解放者系列', '布里安安系列'], []), '靈魂解放者系列');
  assert.equal(defaultStatSub('其他', ['A'], []), null);
});

test('howto is its own route', () => {
  assert.deepEqual(parseHash('#howto'), { view: 'howto' });
  assert.equal(buildHash({ view: 'howto' }), '#howto');
});

const T = Date.parse('2026-12-08T10:05+08:00');

test('constants', () => {
  assert.ok(!('SHARE_NOTE' in model), 'the share note is gone from every stats page');
  assert.equal(EMPTY_TEXT, '這個伺服器沒有紀錄');
  assert.deepEqual(STAT_KINDS, [['副本', '副本'], ['轉蛋', '轉蛋'], ['製作', '道具製作']]);
  assert.deepEqual(RANGES, [['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部']]);
});

test('escapes player text', () => {
  const html = feedRowHtml({ at: T, kind: '副本', sub: '<b>王</b>', name: '<img src=x onerror=alert(1)>', item: '"><script>', channel: 3 });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('&lt;img'));
  const line = itemLineHtml({ rows: [{ at: T, sub: '<i>x</i>' }], kind: '副本', map: null });
  assert.ok(!line.includes('<i>'));
});

test('empty stats view', () => {
  assert.ok(emptyHtml('貝婷').includes('這個伺服器沒有紀錄'));
});

test('shareRows percentages (no meter bar any more)', () => {
  const r = shareRows([{ item: 'a', n: 7, last_at: 1 }, { item: 'b', n: 5, last_at: 2 }, { item: 'c', n: 1, last_at: 3 }]);
  assert.deepEqual(r.map((x) => x.pct), ['53.8%', '38.5%', '7.7%']);
  assert.equal('bar' in r[0], false);
  assert.equal('offPct' in r[0], false);
  assert.deepEqual(shareRows([]), []);
});

test('shareRows with official data', () => {
  const box = { id: '1', name: '箱', url: 'https://x.test/', start: '2026-11-26T07:00+08:00', end: '2026-12-24T07:00+08:00', items: [
    { grade: 'S', category: '稱號', item: '黃昏星座第2稱號取得券', pct: 0.1346 },
    { grade: 'S', category: 'x', item: '沒出過', pct: 5.7855 },
    { grade: 'A', category: 'x', item: 'A物', pct: 1 },
  ] };
  const r = shareRows([{ item: '黃昏星座第2稱號取得券', n: 2, last_at: 5 }, { item: '外來物', n: 1, last_at: 4 }], box);
  assert.equal(r[0].offPct, '0.1346%');
  assert.equal(r[0].offShare, '2.27%');
  assert.equal(r[1].offPct, '—');
  assert.equal(r[1].offShare, '—');
  assert.equal(r.length, 3);
  assert.deepEqual([r[2].item, r[2].n, r[2].last_at, r[2].pct, r[2].offPct], ['沒出過', 0, null, '0.0%', '5.7855%']);
});

const ALIAS_BOX = { id: '1', name: '箱', items: [
  { grade: 'S', item: '特別霜雪白兔舒適服裝(女性用)', pct: 0.0722 },
  { grade: 'S', item: '其他S', pct: 0.5 },
  { grade: 'A', item: 'A物', pct: 1 },
] };
const ALIASES = { '特別版霜雪白兔舒適服裝(女性用)': '特別霜雪白兔舒適服裝(女性用)' };

test('sTotalOf sums only S grade', () => {
  assert.ok(Math.abs(sTotalOf(ALIAS_BOX) - 0.5722) < 1e-9);
  assert.equal(sTotalOf(null), 0);
});

test('shareRows matches official rows through aliases and keeps the raw name', () => {
  const r = shareRows([{ item: '特別版霜雪白兔舒適服裝(女性用)', n: 2, last_at: 9 }], ALIAS_BOX, ALIASES);
  assert.deepEqual(r.map((x) => [x.item, x.n, x.offPct]), [
    ['特別版霜雪白兔舒適服裝(女性用)', 2, '0.0722%'],
    ['其他S', 0, '0.5000%'],
  ]);
  assert.equal(r[0].offShare, ((0.0722 / 0.5722) * 100).toFixed(2) + '%');
});

test('shareRows merges raw and official spellings into one row', () => {
  const r = shareRows([
    { item: '其他S', n: 4, last_at: 1 },
    { item: '特別霜雪白兔舒適服裝(女性用)', n: 2, last_at: 7 },
    { item: '特別版霜雪白兔舒適服裝(女性用)', n: 3, last_at: 5 },
  ], ALIAS_BOX, ALIASES);
  assert.deepEqual(r.map((x) => [x.item, x.n, x.last_at]), [
    ['特別版霜雪白兔舒適服裝(女性用)', 5, 7],
    ['其他S', 4, 1],
  ]);
  assert.deepEqual(r.map((x) => x.pct), ['55.6%', '44.4%']);
});

// 20537 lists 率性風格長髮髮型美容兌換券(女); the game item is …(女性用). Not drawn yet, its 0 row
// must still show the game's name.
test('shareRows shows the game spelling on an official item nobody has drawn yet', () => {
  const r = shareRows([{ item: '其他S', n: 1, last_at: 1 }], ALIAS_BOX, ALIASES);
  assert.deepEqual(r.map((x) => [x.item, x.n, x.offPct]), [
    ['其他S', 1, '0.5000%'],
    ['特別版霜雪白兔舒適服裝(女性用)', 0, '0.0722%'],
  ]);
});

test('shareRows ignores aliases without official data', () => {
  const r = shareRows([{ item: '特別版霜雪白兔舒適服裝(女性用)', n: 1, last_at: 1 }], null, ALIASES);
  assert.deepEqual(r.map((x) => x.item), ['特別版霜雪白兔舒適服裝(女性用)']);
  assert.equal('offPct' in r[0], false);
});

test('subCounts and kindCounts', () => {
  const rows = [
    { kind: '轉蛋', sub: '未分組' }, { kind: '轉蛋', sub: 'A' }, { kind: '轉蛋', sub: 'B' }, { kind: '轉蛋', sub: 'B' },
    { kind: '副本', sub: '王' }, { kind: '製作', sub: '' }, { kind: '其他', sub: '' },
  ];
  assert.deepEqual(subCounts(rows, '轉蛋'), [['B', 2], ['A', 1], ['未分組', 1]]);
  assert.deepEqual(kindCounts(rows), { 全部: 7, 副本: 1, 轉蛋: 4, 製作: 1, 其他: 1 });
});

test('filterFeed', () => {
  const rows = [
    { kind: '轉蛋', sub: 'Box', name: 'A***', item: 'Sword' },
    { kind: '副本', sub: '王', name: 'b***', item: '盾' },
  ];
  assert.equal(filterFeed(rows, {}).length, 2);
  assert.equal(filterFeed(rows, { kind: '轉蛋' }).length, 1);
  assert.equal(filterFeed(rows, { kind: '副本', sub: '王' }).length, 1);
  assert.equal(filterFeed(rows, { kind: '副本', sub: 'x' }).length, 0);
  assert.equal(filterFeed(rows, { q: 'a*' }).length, 1);
  assert.equal(filterFeed(rows, { q: 'box' }).length, 1);
  assert.equal(filterFeed(rows, { q: '盾' }).length, 1);
});

test('names render as the API sends them (already masked), all in the muted style', () => {
  for (const name of ['玩***', 'A***']) {
    assert.ok(feedRowHtml({ at: T, kind: '轉蛋', sub: '未分組', name, item: 'x', channel: 1 }).includes(`<span class="who">${name}</span>`));
  }
});

test('hash round trip', () => {
  for (const h of ['#stats/轉蛋/霜雪白兔箱子', '#item/組合效果治癒強化 +1 卷軸', '#stats', '#stats/副本', '#feed']) {
    assert.equal(buildHash(parseHash(h)), h.replace(/[^#/a-zA-Z0-9]+/g, (m) => encodeURIComponent(m)));
  }
  assert.deepEqual(parseHash('#stats/轉蛋/' + encodeURIComponent('霜雪白兔箱子')), { view: 'stats', kind: '轉蛋', sub: '霜雪白兔箱子' });
  assert.deepEqual(parseHash('#item/' + encodeURIComponent('a/b')), { view: 'item', item: 'a/b' });
  assert.deepEqual(parseHash(''), { view: 'feed' });
  assert.deepEqual(parseHash('#nonsense'), { view: 'feed' });
  assert.deepEqual(parseHash('#item/%E0%A4%A'), { view: 'feed' });
});

test('times are Taiwan time', () => {
  assert.equal(fmtTime(Date.parse('2026-12-08T16:05:00Z')), '12/09 00:05');
  assert.equal(fmtTime(T), '12/08 10:05');
  assert.equal(endLabel({ end: '2026-12-24T07:00+08:00' }), '12/24 截止');
  assert.equal(endLabel({}), '');
  assert.equal(endLabel(null), '');
});

test('gachaInfo', () => {
  const box = { name: '幕星晚宴箱子', url: 'https://x.test/?a=1&b="2"', sale: 'https://s.test/?u=1',
    start: '2026-11-26T07:00+08:00', end: '2026-12-24T07:00+08:00' };
  const html = gachaInfo(box, 5.9729, 4341);
  assert.ok(html.includes('href="https://x.test/?a=1&amp;b=&quot;2&quot;"'));
  assert.ok(html.includes('官方機率網頁'));
  assert.match(html, /<a href="https:\/\/x\.test[^"]*"[^>]*>幕星晚宴箱子機率表<\/a>/);
  assert.ok(html.includes('官方銷售網頁'));
  assert.match(html, /<a href="https:\/\/s\.test\/\?u=1"[^>]*>幕星晚宴箱子<\/a>/);
  assert.ok(html.indexOf('官方銷售網頁') < html.indexOf('官方機率網頁'));
  const noSale = gachaInfo({ ...box, sale: undefined }, 5.9729, 1);
  assert.ok(!noSale.includes('官方銷售網頁'), 'no sale page, no row');
  assert.ok(!gachaInfo({ ...box, sale: 'javascript:alert(1)' }, 1, 1).includes('href="javascript'));
  assert.ok(html.includes('銷售時間'));
  assert.ok(html.includes('2026/11/26'));
  assert.ok(html.includes('2026/12/24'));
  assert.ok(!/<a [^>]*>[^<]*2026\/11\/26/.test(html), 'sale period sits outside the link');
  const at = (k) => html.indexOf(k);
  assert.ok(at('統計上廣次數') < at('預估總轉蛋數') && at('預估總轉蛋數') < at('S 級總機率')
    && at('S 級總機率') < at('官方機率網頁') && at('官方機率網頁') < at('銷售時間'), 'figures come first');
  assert.ok(html.includes('S 級總機率'));
  assert.ok(html.includes('5.9729%'));
  assert.ok(html.includes('統計上廣次數'));
  assert.ok(html.includes('4,341'));
  assert.ok(html.includes('預估總轉蛋數'));
  assert.ok(html.includes('72,678')); // 4341 / 0.059729 = 72678.3
  assert.ok(html.includes('占比非獎品機率!!!'));
  assert.ok(!html.includes('公告'));
  const bad = gachaInfo({ ...box, url: 'javascript:alert(1)' }, 1, 1);
  assert.ok(!bad.includes('href="javascript'));
  assert.ok(!gachaInfo(box, 0, 10).includes('NaN'));
  assert.ok(!gachaInfo(box, 0, 10).includes('Infinity'));
});

test('itemLineHtml', () => {
  const rows = [{ at: T, sub: 'Box' }, { at: T - 1000, sub: 'Box' }];
  const box = { name: 'Box', end: '2026-12-24T07:00+08:00' };
  const l = itemLineHtml({ rows, kind: '轉蛋', map: box });
  assert.ok(l.includes('來自'));
  assert.ok(l.includes('Box'));
  assert.ok(l.includes('（12/24 截止）'));
  assert.ok(l.includes('最近一次 12/08 10:05'));
  assert.ok(!itemLineHtml({ rows, kind: '轉蛋', map: null }).includes('截止'));
  const b = itemLineHtml({ rows: [{ at: T, sub: '王' }], kind: '副本', map: null });
  assert.ok(b.includes('來自') && b.includes('王') && !b.includes('截止'));
  const m = itemLineHtml({ rows: [{ at: T, sub: '' }], kind: '製作', map: null });
  assert.ok(!m.includes('來自') && m.includes('最近一次'));
  const c = itemLineHtml({ rows: [{ at: T, sub: '布里安安系列' }], kind: '製作', map: null });
  assert.ok(c.includes('來自') && c.includes(`href="${buildHash({ view: 'stats', kind: '製作', sub: '布里安安系列' })}"`), c);
  assert.equal(itemLineHtml({ rows: [], kind: '副本', map: null }), '');
});

test('其他 rows show 開箱 as the source', () => {
  const html = feedRowHtml({ at: T, kind: '其他', sub: '', name: '示***', item: 'x', channel: null });
  assert.ok(html.includes('<td class="src-col"><span class="src">開箱</span></td>'));
});

test('製作 rows link their series as the source (old ungrouped rows show none)', () => {
  const html = feedRowHtml({ at: T, kind: '製作', sub: '破滅長袍', server: '娜歐', name: 'a', item: '深淵長袍(男性用)', channel: 1 });
  assert.ok(html.includes(`<td class="src-col"><a href="${buildHash({ view: 'stats', kind: '製作', sub: '破滅長袍' })}">破滅長袍</a></td>`), html);
  assert.ok(feedRowHtml({ at: T, kind: '製作', sub: '', name: 'a', item: 'x' }).includes('<td class="src-col"></td>'));
  const src = FEED_COLS.find((c) => c.key === 'src');
  assert.equal(src.get({ kind: '製作', sub: '破滅長袍' }), '破滅長袍');
});

test('feedSubs: 製作 lists every series in order, zeros included; others by count', () => {
  const rows = [
    { kind: '製作', sub: '破滅長袍' }, { kind: '製作', sub: '破滅長袍' }, { kind: '製作', sub: '布里安安系列' },
    { kind: '副本', sub: 'B' }, { kind: '副本', sub: 'A' }, { kind: '副本', sub: 'A' },
  ];
  assert.deepEqual(feedSubs(rows, '製作'), [['靈魂解放者系列', 0], ['布里安安系列', 1], ['破滅長袍', 2], ['其他', 0]]);
  assert.deepEqual(feedSubs(rows, '副本'), [['A', 2], ['B', 1]]);
  assert.deepEqual(feedSubs(rows, '其他'), []);
});

test('feed rows show the server and escape it', () => {
  const html = feedRowHtml({ at: T, kind: '製作', sub: '', server: '愛麗沙', name: '示***', item: 'x', channel: 2 });
  assert.ok(html.includes('<td class="sv">愛麗沙</td>'));
  assert.ok(html.indexOf('class="kd"') < html.indexOf('class="sv"') && html.indexOf('class="sv"') < html.indexOf('class="nm"'));
  assert.ok(feedRowHtml({ at: T, kind: '製作', server: '<b>', name: 'a', item: 'x' }).includes('<td class="sv">&lt;b&gt;</td>'));
});

test('gachaGroups: boxes not yet ended are buttons, ended ones go to the list newest first', () => {
  const b = (name, start, end) => ({ name, start, end });
  const list = [
    b('舊A', '2026-10-29T07:00+08:00', '2026-11-26T07:00+08:00'),
    b('中B', '2026-11-12T07:00+08:00', '2026-12-10T07:00+08:00'),
    b('新C', '2026-11-26T07:00+08:00', '2026-12-24T07:00+08:00'),
    b('未來D', '2026-12-10T07:00+08:00', '2027-01-07T07:00+08:00'),
  ];
  const g = gachaGroups(list, Date.parse('2026-12-10T08:00+08:00'));
  assert.deepEqual(g.active, ['未來D', '新C']);
  assert.deepEqual(g.past.map((p) => p.name), ['中B', '舊A']);
  assert.equal(g.past[0].label, '中B（11/12～12/10）');
  assert.deepEqual(gachaGroups(list, Date.parse('2026-12-10T06:59+08:00')).active, ['未來D', '新C', '中B']);
});

test('crumbSub keeps the sub only when every row shares one real sub', () => {
  assert.equal(crumbSub([{ sub: '霜雪白兔箱子' }, { sub: '霜雪白兔箱子' }], '轉蛋'), '霜雪白兔箱子');
  assert.equal(crumbSub([{ sub: '格倫貝爾納' }], '副本'), '格倫貝爾納');
  assert.equal(crumbSub([{ sub: 'A' }, { sub: 'B' }], '轉蛋'), null);
  assert.equal(crumbSub([{ sub: '未分組' }], '轉蛋'), null);
  assert.equal(crumbSub([{ sub: '' }], '製作'), null);
  assert.equal(crumbSub([{ sub: '破滅長袍' }, { sub: '破滅長袍' }], '製作'), '破滅長袍');
  assert.equal(crumbSub([], '副本'), null);
});

test('newRows returns only rows not already shown, matched by id', () => {
  assert.deepEqual(newRows([{ id: 5 }, { id: 4 }, { id: 3 }], [{ id: 3 }, { id: 2 }]).map((r) => r.id), [5, 4]);
  assert.deepEqual(newRows([{ id: 3 }], [{ id: 3 }]), []);
  assert.deepEqual(newRows([{ at: 1 }], []), []);
});

// ---- sorting ----

const OFF_BOX = { id: '1', name: '箱', items: [
  { grade: 'S', item: '稀有', pct: 0.1 },
  { grade: 'S', item: '普通', pct: 0.4 },
  { grade: 'S', item: '沒出過', pct: 0.1 },
  { grade: 'S', item: '常見', pct: 0.4 },
] };

test('shareRows keeps numeric official values for sorting', () => {
  const r = shareRows([{ item: '稀有', n: 1, last_at: 1 }, { item: '外來物', n: 3, last_at: 2 }], OFF_BOX);
  const rare = r.find((x) => x.item === '稀有');
  assert.equal(rare.offShareNum, 10);
  assert.equal(rare.offPctNum, 0.1);
  assert.equal(r.find((x) => x.item === '外來物').offShareNum, null);
  assert.equal('offShareNum' in shareRows([{ item: 'a', n: 1 }])[0], false);
});

test('defaultShareSort: official share low to high, else count high to low', () => {
  assert.deepEqual(defaultShareSort(OFF_BOX), { key: 'offShare', dir: 'asc' });
  assert.deepEqual(defaultShareSort(null), { key: 'n', dir: 'desc' });
  assert.deepEqual(DEFAULT_FEED_SORT, { key: 'at', dir: 'desc' });
});

test('sortShare by official share: rows off the official table stay last both ways', () => {
  const rows = shareRows([
    { item: '普通', n: 5, last_at: 5 }, { item: '外來物', n: 4, last_at: 4 }, { item: '常見', n: 2, last_at: 3 }, { item: '稀有', n: 1, last_at: 2 },
  ], OFF_BOX);
  assert.deepEqual(sortShare(rows, { key: 'offShare', dir: 'asc' }).map((r) => r.item), ['稀有', '沒出過', '普通', '常見', '外來物']);
  assert.deepEqual(sortShare(rows, { key: 'offShare', dir: 'desc' }).map((r) => r.item), ['普通', '常見', '稀有', '沒出過', '外來物']);
  assert.deepEqual(sortShare(rows, { key: 'n', dir: 'asc' }).map((r) => r.item), ['沒出過', '稀有', '常見', '外來物', '普通']);
  assert.deepEqual(sortShare(rows, { key: 'last_at', dir: 'desc' }).map((r) => r.item), ['普通', '外來物', '常見', '稀有', '沒出過']);
  assert.notEqual(sortShare(rows, { key: 'n', dir: 'desc' }), rows);
});

test('sortFeed: text columns put blanks last, time desc keeps order', () => {
  const rows = [
    { id: 1, at: 3, kind: '轉蛋', sub: '箱', server: '娜歐', name: '', item: 'b', channel: 2 },
    { id: 2, at: 2, kind: '其他', sub: '', server: '貝婷', name: '乙***', item: 'a', channel: null },
    { id: 3, at: 1, kind: '製作', sub: '', server: '愛麗沙', name: '甲***', item: 'c', channel: 1 },
  ];
  assert.deepEqual(sortFeed(rows, DEFAULT_FEED_SORT).map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(sortFeed(rows, { key: 'at', dir: 'asc' }).map((r) => r.id), [3, 2, 1]);
  assert.deepEqual(sortFeed(rows, { key: 'name', dir: 'asc' }).map((r) => r.id).at(-1), 1);
  assert.deepEqual(sortFeed(rows, { key: 'name', dir: 'desc' }).map((r) => r.id).at(-1), 1);
  assert.deepEqual(sortFeed(rows, { key: 'item', dir: 'asc' }).map((r) => r.id), [2, 1, 3]);
  assert.deepEqual(sortFeed(rows, { key: 'channel', dir: 'desc' }).map((r) => r.id), [1, 3, 2]);
  // 來源: 開箱 for 其他, the sub for 副本/轉蛋, blank for 製作 (last)
  assert.deepEqual(sortFeed(rows, { key: 'src', dir: 'asc' }).map((r) => r.id).at(-1), 3);
});

test('nextSort flips the same column, starts numbers high and text low', () => {
  assert.deepEqual(nextSort({ key: 'n', dir: 'desc' }, 'n', SHARE_COLS), { key: 'n', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'n', dir: 'desc' }, 'offShare', SHARE_COLS), { key: 'offShare', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'n', dir: 'desc' }, 'item', SHARE_COLS), { key: 'item', dir: 'asc' });
  assert.deepEqual(nextSort(DEFAULT_FEED_SORT, 'server', FEED_COLS), { key: 'server', dir: 'asc' });
  assert.deepEqual(nextSort(DEFAULT_FEED_SORT, 'at', FEED_COLS), { key: 'at', dir: 'asc' });
});

test('column sets', () => {
  assert.deepEqual(SHARE_COLS.map((c) => c.key), ['item', 'n', 'pct', 'offShare', 'offPct', 'last_at']);
  // 最近一次's header looks like the other number headers (same font, right aligned).
  assert.deepEqual(SHARE_COLS.map((c) => c.cls), ['', 'num', 'num', 'num', 'num', 'num']);
  assert.deepEqual(FEED_COLS.map((c) => [c.key, c.label]), [
    ['at', '時間'], ['kind', '種類'], ['server', '伺服器'], ['name', '名字'], ['item', '物品'], ['src', '來源'], ['channel', '頻道'],
  ]);
});

test('sortTh marks the active column and escapes', () => {
  const col = FEED_COLS.find((c) => c.key === 'kind');
  const on = sortTh('feed', col, { key: 'kind', dir: 'asc' });
  assert.ok(on.includes('aria-sort="ascending"'));
  assert.ok(on.includes('data-act="sort"'));
  assert.ok(on.includes('data-v="feed:kind"'));
  assert.ok(on.includes('<svg class="arr up"'));
  assert.ok(on.indexOf('<svg') < on.indexOf(col.label), 'the arrow sits before the label');
  assert.ok(!/[▲▼]/.test(on), 'no triangle glyphs');
  assert.ok(on.includes('class="kd"'));
  const off = sortTh('feed', col, { key: 'at', dir: 'desc' });
  assert.ok(off.includes('aria-sort="none"'));
  assert.ok(!off.includes('class="arr'));
  assert.ok(sortTh('feed', FEED_COLS[0], DEFAULT_FEED_SORT).includes('<svg class="arr down"'));
  assert.ok(!sortTh('<x>', col, DEFAULT_FEED_SORT).includes('<x>'));
});
