// /drops/ 出貨紀錄: hash-routed views over /api/drops/*; all markup helpers come from model.js.
import {
  escapeHtml as e, STAT_KINDS, RANGES, parseHash, buildHash, filterFeed, kindCounts, subCounts,
  shareRows, sTotalOf, gachaInfo, feedRowHtml, itemLineHtml, emptyHtml, fmtTime, gachaGroups, crumbSub, newRows,
  SHARE_COLS, FEED_COLS, DEFAULT_FEED_SORT, defaultShareSort, nextSort, sortShare, sortFeed, sortTh,
  contribLine, defaultStatSub, feedSubs, CRAFT_SERIES,
} from './model.js';

const SERVERS = ['全部', '娜歐', '貝婷', '愛麗沙'];
const FEED_KINDS = ['全部', '副本', '轉蛋', '製作', '其他'];
const UNGROUPED = '未分組';
const PAGE = 300;
const TTL = 60_000;
const REFRESH_MS = 65_000; // just past the 60 s edge cache, so each refresh can see new rows

const st = { server: '全部', range: '30d', kind: '全部', sub: '全部', q: '' };
const feedData = { server: null, rows: [], done: false, loading: false, error: false };
let token = 0;
// Per-table sort picked by clicking a header; cleared on every hash change so each view starts at its default.
let sorts = {};
let currentShareDefault = defaultShareSort(null); // what the share table on screen is sorted by when sorts.share is unset

const $ = (s) => document.querySelector(s);
const view = () => $('#view');

// Small in-page cache so switching back and forth does not refetch within the edge cache window.
// no-cache: always ask the network (the edge cache answers), so a reply the browser once got with
// a long max-age can never freeze the page.
const cache = new Map();
async function getJSON(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < TTL) return hit.p;
  const p = fetch(url, { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  });
  cache.set(url, { t: Date.now(), p });
  p.catch(() => cache.delete(url));
  return p;
}

function api(path, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '' && v !== '全部') q.set(k, v);
  const s = q.toString();
  return getJSON(`/api/drops/${path}${s ? '?' + s : ''}`);
}

// Recent contributors per server; null when unknown (the page then just shows no counts).
let contrib = null;
async function loadContrib() {
  try { contrib = await api('contributors', {}); } catch { contrib = null; }
}

let boxesP = null;
function boxes() {
  boxesP ??= getJSON('/_shared/drops/gacha/index.json').then((j) => (Array.isArray(j.boxes) ? j.boxes : [])).catch(() => []);
  return boxesP;
}
let aliasesP = null;
function aliases() {
  aliasesP ??= getJSON('/_shared/drops/gacha/manual.json').then((j) => (j && typeof j.aliases === 'object' ? j.aliases : {})).catch(() => ({}));
  return aliasesP;
}
function boxDetail(box) {
  return getJSON(`/_shared/drops/gacha/${encodeURIComponent(box.id)}.json`).catch(() => null);
}

// ---- markup helpers (all text goes through e()) ----

function seg(act, items, cur, cls = '') {
  return `<div class="seg${cls}" role="group">${items.map(([v, label, n]) =>
    `<button type="button" class="${v === cur ? 'on' : ''}" data-act="${act}" data-v="${e(v)}" aria-pressed="${v === cur}">`
    + `${e(label)}${n == null ? '' : ` <span class="ch">${n}</span>`}</button>`).join('')}</div>`;
}

// The counts block under the title. Written only when it changes, so the 65 s refresh does not
// touch the DOM when no count moved.
function paintContrib() {
  const box = $('#contrib');
  const html = contribLine(contrib);
  if (box && box.innerHTML !== html) box.innerHTML = html;
}

function feedTable(rows, { noKind = false, noItem = false, table = 'feed' } = {}) {
  const cls = ['feed', noKind && 'nokind', noItem && 'noitem'].filter(Boolean).join(' ');
  const sort = sorts[table] ?? DEFAULT_FEED_SORT;
  return `<table class="${cls}"><thead><tr>${FEED_COLS.map((c) => sortTh(table, c, sort)).join('')}</tr></thead><tbody>`
    + sortFeed(rows, sort).map(feedRowHtml).join('') + '</tbody></table>';
}

const card = (inner) => `<div class="card">${inner}</div>`;
const failHtml = () => card('<div class="empty">暫時讀不到資料，請稍後再試。</div>');

// ---- views ----

async function loadFeed(more = false) {
  if (!more && feedData.server === st.server) return;
  const server = st.server;
  const last = more ? feedData.rows.at(-1) : null;
  const rows = await api('feed', { server, before: last?.at, beforeId: last?.id });
  if (server !== st.server) return;
  if (more && feedData.server === server) feedData.rows = feedData.rows.concat(rows);
  else Object.assign(feedData, { server, rows, error: false });
  feedData.done = rows.length < PAGE;
}

// Everything under the search box; typing re-renders only this part so the input (and IME) survives.
function feedBodyHtml() {
  const all = feedData.rows;
  const counts = kindCounts(all);
  const kinds = FEED_KINDS.map((k) => [k, k, counts[k]]);
  const subs = feedSubs(all, st.kind);
  const rows = filterFeed(all, st);
  let body;
  if (!all.length) body = emptyHtml(st.server);
  else if (!rows.length) body = '<div class="empty">沒有符合的紀錄</div>';
  else body = feedTable(rows);
  const more = all.length && !feedData.done
    ? `<div class="more"><button type="button" data-act="more"${feedData.loading ? ' disabled' : ''}>${feedData.loading ? '載入中…' : '載入更多'}</button>`
      + `${feedData.error ? '<span class="note">載入失敗，請再按一次。</span>' : ''}</div>`
    : '';
  return `<div class="bar fill">${seg('kind', kinds, st.kind)}</div>
    ${subs.length ? `<div class="bar subseg fill">${seg('sub', [['全部', '全部', counts[st.kind]], ...subs.map(([s, n]) => [s, s, n])], st.sub, ' sub')}</div>` : ''}
    ${card(body + more)}`;
}

function feedHtml() {
  return `<div class="bar search">${serverSel()}<input id="q" type="search" placeholder="搜尋物品、名字、副本、轉蛋…" value="${e(st.q)}" aria-label="搜尋"></div>
    <div id="feed-body">${feedBodyHtml()}</div>`;
}

async function renderFeed() {
  await loadFeed();
  return feedHtml();
}

function statSubs(kindFeed, kind, sub, boxList) {
  // Crafts: a fixed list of series, whatever the feed holds.
  if (kind === '製作') return sub === '全部' || CRAFT_SERIES.includes(sub) ? [...CRAFT_SERIES] : [...CRAFT_SERIES, sub];
  const names = subCounts(kindFeed, kind).map(([s]) => s).filter((s) => s !== UNGROUPED);
  if (kind === '轉蛋') for (const b of boxList) if (!names.includes(b.name)) names.push(b.name);
  if (sub !== '全部' && sub !== UNGROUPED && !names.includes(sub)) names.push(sub);
  if (kindFeed.some((r) => r.kind === kind && r.sub === UNGROUPED) || sub === UNGROUPED) names.push(UNGROUPED);
  return names;
}

// Gacha: boxes still on sale as buttons, ended ones (and 未分組) in a drop-down.
function gachaBar(boxList, subs, sub) {
  const { active, past } = gachaGroups(boxList, Date.now());
  const known = new Set([...active, ...past.map((p) => p.name)]);
  const extra = subs.filter((s) => !known.has(s) && s !== UNGROUPED);
  const buttons = [...active.map((s) => [s, s]), ...extra.map((s) => [s, s])];
  const others = [...past.map((p) => [p.name, p.label]), ...(subs.includes(UNGROUPED) ? [[UNGROUPED, UNGROUPED]] : [])];
  const inList = others.some(([v]) => v === sub);
  const pick = others.length
    ? `<select class="pick${inList ? ' on' : ''}" data-act="ssub" aria-label="過去的轉蛋">`
      + `<option value=""${inList ? '' : ' selected'} disabled>過去的</option>`
      + others.map(([v, label]) => `<option value="${e(v)}"${v === sub ? ' selected' : ''}>${e(label)}</option>`).join('')
      + '</select>'
    : '';
  return `${seg('ssub', buttons, sub, ' sub')}${pick}`;
}

// A small drop-down for a filter that rarely changes (server, range).
function optSel(act, items, cur, aria) {
  return `<select class="pick" data-act="${act}" aria-label="${e(aria)}">`
    + items.map(([v, label]) => `<option value="${e(v)}"${v === cur ? ' selected' : ''}>${e(label)}</option>`).join('')
    + '</select>';
}

// Stats filters: 種類 (most used) first, then its subs (boxes / bosses), then server and range
// as drop-downs. One line on desktop; on phones each group takes its own line.
const serverSel = () => optSel('server', SERVERS.map((s) => [s, s === '全部' ? '全部伺服器' : s]), st.server, '伺服器');
const rangeSel = () => optSel('range', RANGES.map(([v, l]) => [v, v === 'all' ? '全部期間' : l]), st.range, '期間');

function statsFilters(kind, subGroup) {
  return `<div class="bar filters"><div class="f-kind">${seg('skind', STAT_KINDS, kind)}</div>`
    + (subGroup ? `<div class="f-sub">${subGroup}</div>` : '')
    + `<div class="f-opt">${serverSel()}${rangeSel()}</div></div>`;
}

async function renderStats(route) {
  const kind = STAT_KINDS.some(([k]) => k === route.kind) ? route.kind : '副本';
  const base = { server: st.server, kind };
  const statsFor = (s) => Promise.all([api('stats', { ...base, sub: s, range: st.range }), api('feed', { ...base, sub: s, limit: 30 })]);
  // No kind has 全部: with no sub in the hash, pick one once the list of subs is known.
  const picked = route.sub || null;
  const early = picked ? statsFor(picked) : null;
  // 製作's series are a fixed list, so it needs no feed to know them.
  const [kindFeed, boxList] = await Promise.all([kind === '製作' ? Promise.resolve([]) : api('feed', base), boxes()]);
  const sub = picked
    ?? defaultStatSub(kind, statSubs(kindFeed, kind, '全部', boxList), gachaGroups(boxList, Date.now()).active) ?? '全部';
  const [statRows, recent] = await (early ?? statsFor(sub));
  const box = kind === '轉蛋' && sub !== '全部' ? boxList.find((b) => b.name === sub) : null;
  const [official, aliasMap] = box ? await Promise.all([boxDetail(box), aliases()]) : [null, {}];

  const subs = statSubs(kindFeed, kind, sub, boxList);
  const subGroup = kind === '轉蛋' ? gachaBar(boxList, subs, sub)
    : subs.length ? seg('ssub', subs.map((s) => [s, s]), sub, ' sub') : '';
  const head = statsFilters(kind, subGroup);

  if (!statRows.length && !recent.length && !official) return head + card(emptyHtml(st.server));

  let share;
  if (!statRows.length && !official) share = '<div class="empty">這段期間沒有紀錄</div>';
  else {
    currentShareDefault = defaultShareSort(official);
    const sort = sorts.share ?? currentShareDefault;
    const rows = sortShare(shareRows(statRows, official, aliasMap), sort);
    const cols = SHARE_COLS.filter((c) => official || (c.key !== 'offShare' && c.key !== 'offPct'));
    const ths = cols.map((c) => sortTh('share', c, sort)).join('');
    share = `<table class="share${official ? ' off' : ''}"><thead><tr>${ths}</tr></thead><tbody>`
      + rows.map((r) => `<tr class="${r.n ? '' : 'zero'}"><td class="it"><a href="${e(buildHash({ view: 'item', item: r.item }))}">${e(r.item)}</a></td>`
        + `<td class="num">${r.n}</td><td class="num">${r.pct}</td>`
        + (official ? `<td class="num">${e(r.offShare)}</td><td class="num">${e(r.offPct)}</td>` : '')
        + `<td class="t">${r.last_at ? fmtTime(r.last_at) : '—'}</td></tr>`).join('')
      + '</tbody></table>';
  }
  const recentCard = recent.length ? card(`<h2>近期上廣</h2>${feedTable(recent, { noKind: true, table: 'recent' })}`) : '';
  const total = statRows.reduce((a, r) => a + r.n, 0);
  // A gacha box with official rates gets its own info card above the table.
  const info = official ? card(gachaInfo(official, sTotalOf(official), total)) : '';
  return head + info + card(`<h2>出貨計算</h2>${share}`) + recentCard;
}

async function renderItem(route) {
  const name = route.item;
  const [rows, boxList] = await Promise.all([api('item', { server: st.server, item: name, range: st.range }), boxes()]);
  const kind = rows[0]?.kind ?? '';
  let map = null;
  if (kind === '轉蛋') {
    const subs = new Set(rows.map((r) => r.sub).filter((s) => s && s !== UNGROUPED));
    if (subs.size === 1 && rows.every((r) => r.sub !== UNGROUPED)) map = boxList.find((b) => b.name === [...subs][0]) ?? null;
  }
  const backSub = crumbSub(rows, kind);
  const back = STAT_KINDS.some(([k]) => k === kind) ? buildHash({ view: 'stats', kind, ...(backSub ? { sub: backSub } : {}) }) : '#stats';
  const tag = kind ? ` <span class="k ${e(kind)}">${e(kind)}</span>` : '';
  return `<div class="crumb"><a href="${e(back)}">統計</a> › ${e(name)}</div>
    <div class="bar opts">${serverSel()}${rangeSel()}</div>
    <h2 class="itemtitle">${e(name)}${tag}</h2>${itemLineHtml({ rows, kind, map })}
    ${rows.length ? card(`<h2>誰出的</h2>${feedTable(rows, { noKind: true, noItem: true, table: 'who' })}`) : card(emptyHtml(st.server))}`;
}

// ---- render loop ----

async function render() {
  const route = parseHash(location.hash);
  const tab = route.view === 'item' ? 'stats' : route.view;
  for (const a of document.querySelectorAll('#tabs a')) a.classList.toggle('on', a.dataset.v === tab);
  // 如何貢獻 is static markup in the page (id differs from the hash so the browser does not jump
  // to it); the other tabs draw into #view.
  const howto = route.view === 'howto';
  $('#howto-page').hidden = !howto;
  view().hidden = howto;
  const my = ++token;
  if (howto) { loadContrib().then(() => { if (my === token) paintContrib(); }); return; }
  const slow = setTimeout(() => { if (my === token) view().innerHTML = card('<div class="empty">載入中…</div>'); }, 200);
  // In parallel with the view and never awaited by it: a slow or stuck counts request must not
  // hold the page on 載入中; the counts are painted in place whenever they arrive.
  const counts = loadContrib();
  let html;
  try {
    html = route.view === 'stats' ? await renderStats(route)
      : route.view === 'item' ? await renderItem(route)
        : await renderFeed();
  } catch {
    html = failHtml();
  }
  clearTimeout(slow);
  if (my !== token) return;
  view().innerHTML = html;
  counts.then(() => { if (my === token) paintContrib(); });
}

function go(route) {
  const h = buildHash(route);
  if (location.hash === h) render();
  else location.hash = h;
}

const ACTIONS = {
  server(v) { st.server = v; render(); },
  range(v) { st.range = v; render(); },
  kind(v) { st.kind = v; st.sub = '全部'; render(); },
  sub(v) { st.sub = v; render(); },
  sort(v) {
    const [table, key] = v.split(':');
    const cols = table === 'share' ? SHARE_COLS : FEED_COLS;
    const cur = sorts[table] ?? (table === 'share' ? currentShareDefault : DEFAULT_FEED_SORT);
    sorts[table] = nextSort(cur, key, cols);
    const body = table === 'feed' && $('#feed-body');
    if (body) body.innerHTML = feedBodyHtml(); // keeps the search box and its IME state
    else render();
  },
  skind(v) { go({ view: 'stats', kind: v }); },
  ssub(v) {
    const { kind } = parseHash(location.hash);
    const k = STAT_KINDS.some(([x]) => x === kind) ? kind : '副本';
    go({ view: 'stats', kind: k, ...(v === '全部' ? {} : { sub: v }) });
  },
  async more(_, btn) {
    if (feedData.loading) return;
    feedData.loading = true;
    btn.disabled = true;
    btn.textContent = '載入中…';
    try {
      await loadFeed(true);
      feedData.error = false;
    } catch {
      feedData.error = true; // the button stays, with a note, so the user can retry
    }
    feedData.loading = false;
    render();
  },
};

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest?.('#view button[data-act]');
  if (!btn) return;
  ACTIONS[btn.dataset.act]?.(btn.dataset.v, btn);
});

document.addEventListener('change', (ev) => {
  const sel = ev.target.closest?.('#view select[data-act]');
  if (sel && sel.value) ACTIONS[sel.dataset.act]?.(sel.value, sel);
});

// 最新 picks up new rows on its own: every REFRESH_MS while the tab is visible, and when it
// becomes visible again. Only #feed-body is redrawn, so the search box keeps its text and focus.
async function refreshFeed() {
  if (parseHash(location.hash).view !== 'feed' || document.hidden || feedData.loading || feedData.server !== st.server) return;
  const server = st.server;
  let fresh;
  try { fresh = await api('feed', { server }); } catch { return; }
  if (server !== st.server || feedData.server !== server) return;
  if (feedData.rows.some((r) => r.id == null)) return; // rows cached before ids existed
  const add = newRows(fresh, feedData.rows);
  if (!add.length) return;
  feedData.rows = add.concat(feedData.rows);
  const body = $('#feed-body');
  if (body) body.innerHTML = feedBodyHtml();
}
setInterval(refreshFeed, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshFeed(); });

// The contributor counts refresh on every view, in place, on the same cadence.
async function refreshContrib() {
  if (document.hidden) return;
  await loadContrib();
  paintContrib();
}
setInterval(refreshContrib, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshContrib(); });

// Search only redraws #feed-body; mid-composition (Zhuyin, Cangjie) input waits for compositionend.
function search(ev) {
  if (ev.target.id !== 'q' || ev.isComposing) return;
  st.q = ev.target.value;
  const body = $('#feed-body');
  if (body) body.innerHTML = feedBodyHtml();
}
document.addEventListener('input', search);
document.addEventListener('compositionend', search);

window.addEventListener('hashchange', () => { sorts = {}; render(); window.scrollTo(0, 0); });
render();
