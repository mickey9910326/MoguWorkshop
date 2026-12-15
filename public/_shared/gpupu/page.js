// /gpupu/ — gear simulator: nine slots, per-item stat contributions, totals,
// and import of a worn build from mogugi. Logic lives in stats.js.
import { gamedata } from '/_shared/gamedata.js';
import {
  SLOTS, SLOT_BY_ID, STAT_ORDER, STAT_LABELS, PERCENT_STATS,
  contributionsOf, sumContributions, catalogItem, isTwoHanded,
  parseMogugiExport, applyMetadataStats, panelCompare, ImportError,
} from '/_shared/gpupu/stats.js';

const STORE_KEY = 'mw-gpupu-build';
const MAX_SUGGEST = 40;

const els = {
  status: document.querySelector('#gpStatus'),
  slots: document.querySelector('#gpSlots'),
  totals: document.querySelector('#gpTotals'),
  notes: document.querySelector('#gpNotes'),
  imported: document.querySelector('#gpImported'),
  picker: document.querySelector('#gpPicker'),
  pickerTitle: document.querySelector('#gpPickerTitle'),
  pickerClear: document.querySelector('#gpPickerClear'),
  search: document.querySelector('#gpSearch'),
  suggest: document.querySelector('#gpSuggest'),
  importDialog: document.querySelector('#gpImport'),
  importText: document.querySelector('#gpImportText'),
  importError: document.querySelector('#gpImportError'),
};

const state = {
  build: {},        // slot id -> entry
  catalog: [],      // sim/equip rows
  byKind: new Map(), // slot kind -> rows
  activeSlot: null,
  imported: null,   // { entity, gameVersion, exportedAt, ignored, panel }
};

// A page opened with ?gamedata=http://localhost:8787 reads a local export, so
// the page can be worked on before mabires is up.
const params = new URLSearchParams(location.search);
const gd = gamedata(params.get('gamedata') ? { base: params.get('gamedata') } : {});

const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString('zh-TW') : n.toFixed(1));
const signed = (n) => (n > 0 ? `+${fmt(n)}` : fmt(n));

function statText(key, value) {
  return PERCENT_STATS.has(key) ? `${fmt(value)}%` : fmt(value);
}

// Icons come from mabires; until that bucket is filled every one 404s, and a
// broken-image glyph in each slot reads as a bug. Hide the ones that fail.
function iconImg(className, id, size) {
  const img = el('img', className);
  img.src = gd.imageUrl('inv', id);
  img.alt = '';
  img.loading = 'lazy';
  img.width = size;
  img.height = size;
  img.addEventListener('error', () => img.remove(), { once: true });
  return img;
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ---- persistence -------------------------------------------------------
// Only the picked item ids are stored: an imported build also keeps its own
// effect lines, which the catalogue cannot rebuild.
function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ build: state.build, imported: state.imported }));
  } catch (e) { /* private mode: the build just does not survive a reload */ }
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved.build === 'object') {
      state.build = saved.build ?? {};
      state.imported = saved.imported ?? null;
    }
  } catch (e) { /* ignore a corrupt entry */ }
}

// ---- rendering ---------------------------------------------------------
function briefOf(entry) {
  const bits = [];
  if (entry.attackMin || entry.attackMax) bits.push(`攻 ${entry.attackMin ?? 0}–${entry.attackMax ?? 0}`);
  if (entry.critical) bits.push(`暴 ${entry.critical}%`);
  if (entry.balance) bits.push(`平 ${entry.balance}%`);
  if (entry.defense) bits.push(`防 ${entry.defense}`);
  if (entry.protection) bits.push(`保 ${entry.protection}`);
  const lines = (entry.prefixEffects?.length ?? 0) + (entry.suffixEffects?.length ?? 0) + (entry.blessEffects?.length ?? 0);
  if (lines) bits.push(`附魔 ${lines} 行`);
  if (entry.metalware?.length) bits.push(`細工 ${entry.metalware.length}`);
  return bits.join('　');
}

function renderSlots() {
  els.slots.replaceChildren();
  const twoHanded = isTwoHanded(state.build.rightHand);
  for (const slot of SLOTS) {
    const entry = state.build[slot.id];
    const button = el('button', 'gp-slot');
    button.type = 'button';
    button.dataset.slot = slot.id;
    if (entry) button.classList.add('filled');

    const blocked = slot.id === 'leftHand' && twoHanded;
    if (blocked) button.classList.add('blocked');

    button.append(el('span', 'gp-slot-label', slot.label));
    if (entry) {
      if (entry.id) button.append(iconImg('gp-slot-icon', entry.id, 32));
      button.append(el('span', 'gp-slot-name', entry.name ?? `#${entry.id}`));
      const brief = briefOf(entry);
      if (brief) button.append(el('span', 'gp-slot-brief', brief));
      if (entry.source === 'mogugi') button.append(el('span', 'gp-tag', 'mogugi'));
    } else {
      button.append(el('span', 'gp-slot-empty', blocked ? '雙手武器佔用' : '未選擇'));
    }
    button.addEventListener('click', () => openPicker(slot.id));
    els.slots.append(button);
  }
}

function renderTotals() {
  const entries = SLOTS.map((s) => [s, state.build[s.id]]).filter(([, e]) => e);
  const twoHanded = isTwoHanded(state.build.rightHand);
  const contributions = entries
    .filter(([s]) => !(s.id === 'leftHand' && twoHanded))
    .map(([s, e]) => [s, contributionsOf(e, s.id)]);
  const totals = sumContributions(contributions.map(([, c]) => c));

  els.totals.replaceChildren();
  if (!contributions.length) {
    els.totals.append(el('p', 'gp-hint', '還沒有裝備。點上面的欄位挑一件，或從 mogugi 匯入整套。'));
    renderNotes([], totals);
    return;
  }

  const table = el('table', 'gp-table');
  const thead = el('thead');
  const hrow = el('tr');
  hrow.append(el('th', 'gp-th-stat', '數值'));
  for (const [s] of contributions) hrow.append(el('th', 'gp-th-slot', s.label));
  hrow.append(el('th', 'gp-th-total', '合計'));
  thead.append(hrow);
  table.append(thead);

  const tbody = el('tbody');
  for (const key of STAT_ORDER) {
    const total = totals[key];
    if (!total) continue;
    const row = el('tr');
    row.append(el('th', 'gp-stat-name', STAT_LABELS[key]));
    for (const [, c] of contributions) {
      const v = c.stats[key];
      row.append(el('td', 'gp-num' + (v ? '' : ' gp-zero'), v ? statText(key, v) : '·'));
    }
    row.append(el('td', 'gp-num gp-total', statText(key, total)));
    tbody.append(row);
  }
  table.append(tbody);
  els.totals.append(table);
  renderNotes(contributions, totals);
}

function renderNotes(contributions, totals) {
  els.notes.replaceChildren();

  const skipped = { conditional: 0, metalware: 0, relic: 0 };
  const unmapped = new Map();
  for (const [, c] of contributions) {
    skipped.conditional += c.skipped.conditional;
    skipped.metalware += c.skipped.metalware;
    skipped.relic += c.skipped.relic;
    for (const u of c.unmapped) unmapped.set(u.code, (unmapped.get(u.code) ?? 0) + 1);
  }

  const notes = [];
  if (skipped.conditional) notes.push(`${skipped.conditional} 行附魔有技能條件，沒有計入（要不要生效取決於角色的技能等級，匯出資料裡沒有）。`);
  if (skipped.metalware) notes.push(`${skipped.metalware} 件裝備有細工，數值還沒計入。`);
  if (skipped.relic) notes.push(`${skipped.relic} 件裝備有遺物效果，還沒計入。`);
  if (unmapped.size) {
    const codes = [...unmapped.keys()].sort((a, b) => a - b).join('、');
    notes.push(`有 ${unmapped.size} 種附魔效果代碼還沒對應到數值（${codes}）。`);
  }
  if (notes.length) {
    const box = el('div', 'gp-note');
    box.append(el('strong', null, '還沒算進去的部分'));
    const ul = el('ul');
    for (const n of notes) ul.append(el('li', null, n));
    box.append(ul);
    els.notes.append(box);
  }

  const rows = panelCompare(totals, state.imported?.panel);
  if (rows?.length) {
    const box = el('div', 'gp-note');
    box.append(el('strong', null, '跟 mogugi 面板對帳'));
    const table = el('table', 'gp-table gp-compare');
    const hrow = el('tr');
    for (const h of ['數值', '本頁合計', 'mogugi 面板', '差']) hrow.append(el('th', null, h));
    const thead = el('thead');
    thead.append(hrow);
    table.append(thead);
    const tbody = el('tbody');
    for (const r of rows) {
      const tr = el('tr', r.diff ? 'gp-diff' : null);
      tr.append(el('th', null, STAT_LABELS[r.key] + (r.isTotal ? '（面板為總值）' : '')));
      tr.append(el('td', 'gp-num', statText(r.key, r.ours)));
      tr.append(el('td', 'gp-num', statText(r.key, r.panel)));
      tr.append(el('td', 'gp-num', r.diff ? signed(r.diff) : '一致'));
      tbody.append(tr);
    }
    table.append(tbody);
    box.append(table);
    els.notes.append(box);
  }
}

function renderImported() {
  const info = state.imported;
  if (!info) {
    els.imported.hidden = true;
    return;
  }
  const parts = [];
  if (info.entity) parts.push(info.entity);
  if (info.dataSource) parts.push(`遊戲資料 ${info.dataSource}`);
  if (info.app) parts.push(`mogugi ${info.app}`);
  if (info.exportedAt) parts.push(info.exportedAt.slice(0, 16).replace('T', ' '));
  let text = `已從 mogugi 匯入：${parts.join('　')}`;
  if (info.ignored?.length) {
    text += `（另有 ${info.ignored.length} 個欄位這頁還沒有：${info.ignored.map((i) => i.name ?? `pocket ${i.pocket}`).slice(0, 6).join('、')}）`;
  }
  els.imported.textContent = text;
  els.imported.hidden = false;
}

function renderAll() {
  renderSlots();
  renderTotals();
  renderImported();
  save();
}

// ---- item picker -------------------------------------------------------
function openPicker(slotId) {
  state.activeSlot = slotId;
  const slot = SLOT_BY_ID[slotId];
  els.pickerTitle.textContent = `選擇裝備 — ${slot.label}`;
  els.search.value = '';
  renderSuggest('');
  els.picker.showModal();
  els.search.focus();
}

function candidatesFor(slotId) {
  const slot = SLOT_BY_ID[slotId];
  const out = [];
  for (const kind of slot.kinds) out.push(...(state.byKind.get(kind) ?? []));
  return out;
}

function renderSuggest(query) {
  const q = query.trim().toLowerCase();
  const rows = candidatesFor(state.activeSlot);
  const hits = [];
  for (const row of rows) {
    if (!q) {
      hits.push(row);
    } else if (row.n?.toLowerCase().includes(q) || row.en?.toLowerCase().includes(q) || String(row.i) === q) {
      hits.push(row);
    }
    if (hits.length >= MAX_SUGGEST * 4) break;
  }
  // Strongest gear first: it is what people are usually looking for.
  hits.sort((a, b) => (b.amax ?? 0) - (a.amax ?? 0) || (b.def ?? 0) - (a.def ?? 0) || a.i - b.i);

  els.suggest.replaceChildren();
  if (!rows.length) {
    els.suggest.append(el('li', 'gp-hint', '裝備資料還沒載入。'));
    return;
  }
  if (!hits.length) {
    els.suggest.append(el('li', 'gp-hint', '找不到符合的裝備。'));
    return;
  }
  for (const row of hits.slice(0, MAX_SUGGEST)) {
    const li = el('li');
    const button = el('button', 'gp-suggest-item');
    button.type = 'button';
    button.append(iconImg('gp-suggest-icon', row.i, 28));
    const text = el('span', 'gp-suggest-text');
    text.append(el('span', 'gp-suggest-name', row.n ?? `#${row.i}`));
    text.append(el('span', 'gp-suggest-brief', briefOf(catalogItem(row))));
    button.append(text);
    button.addEventListener('click', () => {
      state.build[state.activeSlot] = catalogItem(row);
      // A two-hander takes the off-hand with it.
      if (state.activeSlot === 'rightHand' && row.s === 'twoHand') delete state.build.leftHand;
      els.picker.close();
      renderAll();
    });
    li.append(button);
    els.suggest.append(li);
  }
}

// ---- import ------------------------------------------------------------
function applyImport() {
  els.importError.hidden = true;
  try {
    const parsed = parseMogugiExport(els.importText.value);
    const count = Object.keys(parsed.build).length;
    if (!count) throw new ImportError('資料裡沒有這頁用得到的裝備欄位');
    for (const entry of Object.values(parsed.build)) applyMetadataStats(entry);
    state.build = parsed.build;
    state.imported = {
      entity: parsed.entity, dataSource: parsed.dataSource, app: parsed.app,
      exportedAt: parsed.exportedAt, ignored: parsed.ignored, panel: parsed.panel,
    };
    els.importDialog.close();
    els.importText.value = '';
    renderAll();
    els.status.textContent = `匯入了 ${count} 個欄位。`;
  } catch (e) {
    els.importError.textContent = e instanceof ImportError ? e.message : `匯入失敗：${e.message}`;
    els.importError.hidden = false;
  }
}

// ---- boot --------------------------------------------------------------
document.querySelector('#gpImportBtn').addEventListener('click', () => {
  els.importError.hidden = true;
  els.importDialog.showModal();
  els.importText.focus();
});
document.querySelector('#gpImportApply').addEventListener('click', applyImport);
document.querySelector('#gpClearBtn').addEventListener('click', () => {
  state.build = {};
  state.imported = null;
  renderAll();
});
els.pickerClear.addEventListener('click', () => {
  delete state.build[state.activeSlot];
  els.picker.close();
  renderAll();
});

let searchTimer = 0;
els.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => renderSuggest(els.search.value), 120);
});

load();
renderAll();

gd.latest()
  .then(async (v) => {
    els.status.textContent = `載入裝備資料（遊戲 v${v.game_version}、schema v${v.schema}）…`;
    const rows = await gd.table('sim/equip');
    state.catalog = rows;
    state.byKind = new Map();
    for (const row of rows) {
      if (!state.byKind.has(row.s)) state.byKind.set(row.s, []);
      state.byKind.get(row.s).push(row);
    }
    els.status.textContent = `裝備資料：遊戲 v${v.game_version}、schema v${v.schema}、${rows.length.toLocaleString('zh-TW')} 件可穿戴。`;
  })
  .catch((e) => {
    // Import still works without the catalogue: an imported build carries its
    // own numbers, so say what is lost rather than blocking the page.
    els.status.textContent = `讀不到裝備資料（${e.message}）。還是可以從 mogugi 匯入，但不能自己挑裝備。`;
    els.status.classList.add('gp-status-error');
  });
