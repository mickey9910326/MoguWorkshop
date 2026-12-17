// Pure page model for /drops/: no DOM, shared by the browser page and tests.

import { escapeHtml } from '../mogugi/releases.js';

export { escapeHtml };

export const EMPTY_TEXT = '這個伺服器沒有紀錄';
export const STAT_KINDS = [['副本', '副本'], ['轉蛋', '轉蛋'], ['製作', '道具製作']];
export const RANGES = [['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部']];

const KINDS = ['副本', '轉蛋', '製作', '其他'];
const UNGROUPED = '未分組';
// Same list and order as src/drops/craft.js (a test keeps them equal).
export const CRAFT_SERIES = ['靈魂解放者系列', '布里安安系列', '破滅長袍', '其他'];
const e = escapeHtml;

export function parseHash(hash) {
  const feed = { view: 'feed' };
  let parts;
  try {
    parts = String(hash ?? '').replace(/^#/, '').split('/').map(decodeURIComponent);
  } catch {
    return feed;
  }
  const [view, a, b] = parts;
  if (view === 'stats') {
    const out = { view };
    if (a) out.kind = a;
    if (a && b) out.sub = b;
    return out;
  }
  if (view === 'item' && a) return { view, item: a };
  if (view === 'howto') return { view };
  return feed;
}

export function buildHash(s) {
  const enc = (list) => '#' + list.map(encodeURIComponent).join('/');
  if (s.view === 'stats') return enc(['stats', ...(s.kind ? [s.kind, ...(s.sub ? [s.sub] : [])] : [])]);
  if (s.view === 'item') return enc(['item', s.item]);
  if (s.view === 'howto') return '#howto';
  return '#feed';
}

export function filterFeed(rows, { kind, sub, q } = {}) {
  const needle = q ? q.toLowerCase() : '';
  return rows.filter((r) => {
    if (kind && kind !== '全部' && r.kind !== kind) return false;
    if (sub && sub !== '全部' && r.sub !== sub) return false;
    if (!needle) return true;
    return [r.name, r.item, r.sub].some((x) => x && String(x).toLowerCase().includes(needle));
  });
}

export function kindCounts(rows) {
  const out = { 全部: rows.length };
  for (const k of KINDS) out[k] = 0;
  for (const r of rows) if (KINDS.includes(r.kind)) out[r.kind]++;
  return out;
}

// Sub filter buttons on 近期: crafts show every series in a fixed order (zeros too).
export function feedSubs(rows, kind) {
  if (kind === '製作') {
    const n = Object.fromEntries(subCounts(rows, kind));
    return CRAFT_SERIES.map((s) => [s, n[s] ?? 0]);
  }
  return kind === '副本' || kind === '轉蛋' ? subCounts(rows, kind) : [];
}

export function subCounts(rows, kind) {
  const m = new Map();
  for (const r of rows) if (r.kind === kind) m.set(r.sub, (m.get(r.sub) || 0) + 1);
  return [...m].sort((a, b) => (a[0] === UNGROUPED) - (b[0] === UNGROUPED) || b[1] - a[1]);
}

const sGrade = (box) => (box?.items ?? []).filter((o) => o.grade === 'S');
export const sTotalOf = (box) => sGrade(box).reduce((a, o) => a + o.pct, 0);

// With official data, rows whose alias names an official S item count as that item;
// the game's raw spelling stays on screen and both spellings merge into one row.
export function shareRows(statsRows, official, aliases = {}) {
  const sTotal = sTotalOf(official);
  const byName = new Map(sGrade(official).map((o) => [o.item, o]));
  let list = statsRows.map((r) => ({ item: r.item, n: r.n, last_at: r.last_at ?? null }));
  if (official) {
    const keyOf = (name) => {
      const to = Object.hasOwn(aliases ?? {}, name) ? aliases[name] : null;
      return to && byName.has(to) ? to : name;
    };
    const merged = new Map();
    for (const r of list) {
      const key = keyOf(r.item);
      const cur = merged.get(key);
      if (!cur) merged.set(key, { ...r, key });
      else {
        cur.n += r.n;
        cur.last_at = Math.max(cur.last_at ?? 0, r.last_at ?? 0) || null;
        if (cur.item === key && r.item !== key) cur.item = r.item;
      }
    }
    list = [...merged.values()].sort((x, y) => y.n - x.n || (y.last_at ?? 0) - (x.last_at ?? 0));
    // A 0 row shows the game's spelling too, when an alias gives one (drops are stored under it).
    const raw = new Map();
    for (const [from, to] of Object.entries(aliases ?? {})) if (byName.has(to) && !raw.has(to)) raw.set(to, from);
    for (const o of byName.values()) {
      if (!merged.has(o.item)) list.push({ item: raw.get(o.item) ?? o.item, n: 0, last_at: null, key: o.item });
    }
  }
  const total = list.reduce((a, r) => a + r.n, 0);
  return list.map(({ key, ...r }) => {
    const out = { ...r, pct: (total ? (r.n / total) * 100 : 0).toFixed(1) + '%' };
    if (official) {
      const o = byName.get(key);
      out.offPctNum = o ? o.pct : null;
      out.offShareNum = o && sTotal ? (o.pct / sTotal) * 100 : null;
      out.offPct = o ? o.pct.toFixed(4) + '%' : '—';
      out.offShare = out.offShareNum == null ? '—' : out.offShareNum.toFixed(2) + '%';
    }
    return out;
  });
}

// ---- sorting: click a header to sort by it, again to flip; blanks stay last either way ----

const collator = new Intl.Collator('zh-Hant');
const col = (key, label, type, get, cls = '') => ({ key, label, type, get, cls });

export const SHARE_COLS = [
  col('item', '物品', 'text', (r) => r.item),
  col('n', '出貨次數', 'num', (r) => r.n, 'num'),
  col('pct', '占比', 'num', (r) => r.n, 'num'),
  col('offShare', '官方占比', 'num', (r) => r.offShareNum, 'num'),
  col('offPct', '官方機率', 'num', (r) => r.offPctNum, 'num'),
  col('last_at', '最近一次', 'num', (r) => r.last_at, 'num'),
];

const srcText = (r) => (r.kind === '其他' ? '開箱' : r.sub);
export const FEED_COLS = [
  col('at', '時間', 'num', (r) => r.at),
  col('kind', '種類', 'text', (r) => r.kind, 'kd'),
  col('server', '伺服器', 'text', (r) => r.server, 'sv'),
  col('name', '名字', 'text', (r) => r.name, 'nm'),
  col('item', '物品', 'text', (r) => r.item),
  col('src', '來源', 'text', srcText, 'src-col'),
  col('channel', '頻道', 'num', (r) => r.channel),
];

export const DEFAULT_FEED_SORT = { key: 'at', dir: 'desc' };
export const defaultShareSort = (official) => (official ? { key: 'offShare', dir: 'asc' } : { key: 'n', dir: 'desc' });

export function nextSort(cur, key, cols) {
  if (cur?.key === key) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: cols.find((c) => c.key === key)?.type === 'num' ? 'desc' : 'asc' };
}

const blank = (v) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v));

function sortBy(rows, cols, sort) {
  const c = cols.find((x) => x.key === sort?.key);
  if (!c) return [...rows];
  const sign = sort.dir === 'asc' ? 1 : -1;
  const cmp = c.type === 'num' ? (a, b) => a - b : (a, b) => collator.compare(String(a), String(b));
  return rows.map((r, i) => [r, c.get(r), i]).sort(([, a, i], [, b, j]) => {
    const ba = blank(a);
    const bb = blank(b);
    if (ba || bb) return ba - bb || i - j;
    return sign * cmp(a, b) || i - j;
  }).map(([r]) => r);
}

export const sortShare = (rows, sort) => sortBy(rows, SHARE_COLS, sort);
export const sortFeed = (rows, sort) => sortBy(rows, FEED_COLS, sort);

export function sortTh(table, c, sort) {
  const on = sort?.key === c.key;
  const aria = on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  // A thin line arrow in the text colour, before the label; the CSS hangs it outside the
  // label's box so the label never moves when the sort changes.
  const arrow = on
    ? `<svg class="arr ${sort.dir === 'asc' ? 'up' : 'down'}" viewBox="0 0 10 12" aria-hidden="true"><path d="M5 11V1.5M1.5 5 5 1.5 8.5 5"/></svg>`
    : '';
  return `<th${c.cls ? ` class="${c.cls}"` : ''} aria-sort="${aria}"><button type="button" class="sort" data-act="sort" data-v="${e(table)}:${c.key}">${arrow}${e(c.label)}</button></th>`;
}

// Taiwan is a fixed UTC+8, so shifting the instant avoids any dependence on the local TZ.
const TW = 8 * 3600 * 1000;
const p2 = (n) => String(n).padStart(2, '0');
function twParts(ms) {
  const d = new Date(ms + TW);
  return { y: d.getUTCFullYear(), mo: p2(d.getUTCMonth() + 1), d: p2(d.getUTCDate()), h: p2(d.getUTCHours()), mi: p2(d.getUTCMinutes()) };
}

export function fmtTime(ms) {
  const t = twParts(ms);
  return `${t.mo}/${t.d} ${t.h}:${t.mi}`;
}

const dayOf = (iso) => {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const t = twParts(ms);
  return `${t.mo}/${t.d}`;
};

export function endLabel(box) {
  const d = box?.end ? dayOf(box.end) : '';
  return d ? `${d} 截止` : '';
}

function periodOf(box) {
  const f = (iso) => {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '';
    const t = twParts(ms);
    return `${t.y}/${t.mo}/${t.d} ${t.h}:${t.mi}`;
  };
  const a = box.start ? f(box.start) : '';
  const b = box.end ? f(box.end) : '';
  return a && b ? `${a} ~ ${b}` : a || b;
}

// Only S-grade pulls are broadcast, so broadcasts ÷ (S total %) estimates every pull made.
export function gachaInfo(box, sTotal, total) {
  const out = (url, label) => (/^https?:\/\//i.test(String(url ?? ''))
    ? `<a href="${e(url)}" target="_blank" rel="noopener">${e(label)}</a>` : e(label));
  const name = box.name ?? '';
  const period = periodOf(box);
  const s = Number(sTotal);
  const est = s > 0 ? Math.round(total / (s / 100)).toLocaleString('en-US') : '—';
  const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<dl class="info">${row('統計上廣次數', Number(total).toLocaleString('en-US'))}${row('預估總轉蛋數', est)}`
    + `${row('S 級總機率', s > 0 ? `${s.toFixed(4)}%` : '—')}</dl>`
    + `<dl class="meta">${box.sale ? row('官方銷售網頁', out(box.sale, name)) : ''}`
    + `${row('官方機率網頁', out(box.url, `${name}機率表`))}${row('銷售時間', period ? e(period) : '—')}</dl>`
    + '<p class="warn">占比非獎品機率!!!</p>';
}

const link = (href, txt) => `<a href="${e(href)}">${e(txt)}</a>`;
const itemLink = (item) => link(buildHash({ view: 'item', item }), item);

function sourceHtml(r) {
  if (r.kind === '副本') return link(buildHash({ view: 'stats', kind: '副本', sub: r.sub }), r.sub);
  if (r.kind === '轉蛋') {
    return r.sub === UNGROUPED || !r.sub
      ? `<span class="src">${UNGROUPED}</span>`
      : link(buildHash({ view: 'stats', kind: '轉蛋', sub: r.sub }), r.sub);
  }
  if (r.kind === '其他') return '<span class="src">開箱</span>';
  if (r.kind === '製作' && r.sub) return link(buildHash({ view: 'stats', kind: '製作', sub: r.sub }), r.sub);
  return '';
}

export function feedRowHtml(r) {
  return `<tr><td class="t">${fmtTime(r.at)}</td><td class="kd"><span class="k ${e(r.kind)}">${e(r.kind)}</span></td>`
    + `<td class="sv">${e(r.server ?? '')}</td><td class="nm"><span class="who">${e(r.name ?? '')}</span></td><td class="it">${itemLink(r.item)}</td>`
    + `<td class="src-col">${sourceHtml(r)}</td><td class="ch">${r.channel ? 'CH' + e(r.channel) : ''}</td></tr>`;
}

export function itemLineHtml({ rows, kind, map }) {
  if (!rows.length) return '';
  let src = '';
  if (kind === '轉蛋' && map) {
    const end = endLabel(map);
    src = link(buildHash({ view: 'stats', kind, sub: map.name }), map.name) + (end ? `（${e(end)}）` : '');
  } else if (kind === '副本' || kind === '轉蛋' || kind === '製作') {
    const counts = new Map();
    for (const r of rows) if (r.sub) counts.set(r.sub, (counts.get(r.sub) || 0) + 1);
    src = [...counts].sort((a, b) => (a[0] === UNGROUPED) - (b[0] === UNGROUPED) || b[1] - a[1])
      .map(([s]) => (s === UNGROUPED ? UNGROUPED : link(buildHash({ view: 'stats', kind, sub: s }), s))).join('、');
  }
  const last = Math.max(...rows.map((r) => r.at));
  return `<p class="itemline">${src ? `來自 ${src} · ` : ''}最近一次 ${fmtTime(last)}</p>`;
}

export function emptyHtml(server) {
  return `<div class="empty" data-server="${e(server ?? '')}">${EMPTY_TEXT}</div>`;
}

// Gacha boxes for the stats picker: ones on sale (or announced) now as buttons, ended ones in a
// list newest first, so the button row does not grow with every period.
export function gachaGroups(boxList, nowMs) {
  const byStart = [...boxList].sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const active = [];
  const past = [];
  for (const b of byStart) {
    if (Date.parse(b.end) > nowMs) active.push(b.name);
    else past.push({ name: b.name, label: `${b.name}（${dayOf(b.start)}～${dayOf(b.end)}）` });
  }
  return { active, past };
}

// The stats sub to go back to from an item page: the one sub every row shares, if any.
export function crumbSub(rows, kind) {
  if (kind !== '副本' && kind !== '轉蛋' && kind !== '製作') return null;
  const subs = new Set(rows.map((r) => r.sub));
  const [only] = subs;
  return subs.size === 1 && only && only !== UNGROUPED ? only : null;
}

// The block under the title: how many uploaded lately on each server ('' while unknown).
export function contribLine(data) {
  if (!data?.servers) return '';
  return `<span class="lbl">最近 ${e(data.windowMin)} 分鐘貢獻人數</span>`
    + Object.entries(data.servers).map(([s, n]) =>
      `<span class="srv${Number(n) > 0 ? '' : ' zero'}">${e(s)} <b>${e(n)}</b></span>`).join('');
}

// The stats sub shown when none is picked (副本 and 轉蛋 have no 全部): the busiest dungeon, or
// the first gacha box on sale. subs is ordered busiest first; null when there is nothing to pick.
export function defaultStatSub(kind, subs, activeBoxes) {
  if (kind === '轉蛋') return activeBoxes[0] ?? subs[0] ?? null;
  if (kind === '副本' || kind === '製作') return subs[0] ?? null;
  return null;
}

// Rows from a fresh first page that are not on screen yet (matched by id), newest first.
export function newRows(fresh, current) {
  const seen = new Set(current.map((r) => r.id));
  return fresh.filter((r) => r.id != null && !seen.has(r.id));
}
