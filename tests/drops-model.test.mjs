import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHash, buildHash, filterFeed, kindCounts, subCounts, shareRows, fmtTime, endLabel,
  officialNote, sTotalOf, feedRowHtml, itemLineHtml, emptyHtml, SHARE_NOTE, EMPTY_TEXT, STAT_KINDS, RANGES, gachaGroups, crumbSub, newRows,
} from '../public/_shared/drops/model.js';

const T = Date.parse('2026-12-08T10:05+08:00');

test('constants', () => {
  assert.equal(SHARE_NOTE, '占比是出貨次數/總廣播次數，非掉落率！');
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

test('shareRows percentages and bars', () => {
  const r = shareRows([{ item: 'a', n: 7, last_at: 1 }, { item: 'b', n: 5, last_at: 2 }, { item: 'c', n: 1, last_at: 3 }]);
  assert.deepEqual(r.map((x) => x.pct), ['53.8%', '38.5%', '7.7%']);
  assert.equal(r[0].bar, 100);
  assert.ok(Math.abs(r[1].bar - 71.428) < 0.01);
  assert.ok(Math.abs(r[2].bar - 14.285) < 0.01);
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
  assert.deepEqual([r[2].item, r[2].n, r[2].last_at, r[2].pct, r[2].bar, r[2].offPct], ['沒出過', 0, null, '0.0%', 0, '5.7855%']);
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
  assert.equal(r[0].bar, 100);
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

test('officialNote', () => {
  const box = { url: 'https://x.test/?a=1&b="2"', start: '2026-11-26T07:00+08:00', end: '2026-12-24T07:00+08:00' };
  const html = officialNote(box, 5.9201);
  assert.ok(html.includes('href="https://x.test/?a=1&amp;b=&quot;2&quot;"'));
  assert.ok(html.includes('5.9201%'));
  assert.ok(!html.includes('公告'));
  assert.ok(html.includes('2026/11/26'));
  assert.ok(html.includes('2026/12/24'));
  const bad = officialNote({ ...box, url: 'javascript:alert(1)' }, 1);
  assert.ok(!bad.includes('href="javascript'));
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
  assert.equal(itemLineHtml({ rows: [], kind: '副本', map: null }), '');
});

test('其他 rows show 開箱 as the source', () => {
  const html = feedRowHtml({ at: T, kind: '其他', sub: '', name: '示***', item: 'x', channel: null });
  assert.ok(html.includes('<td class="src-col"><span class="src">開箱</span></td>'));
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
  assert.equal(crumbSub([], '副本'), null);
});

test('newRows returns only rows not already shown, matched by id', () => {
  assert.deepEqual(newRows([{ id: 5 }, { id: 4 }, { id: 3 }], [{ id: 3 }, { id: 2 }]).map((r) => r.id), [5, 4]);
  assert.deepEqual(newRows([{ id: 3 }], [{ id: 3 }]), []);
  assert.deepEqual(newRows([{ at: 1 }], []), []);
});
