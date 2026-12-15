// Pure logic for /gpupu/: slots, stat aggregation, and the mogugi import format.
// No DOM here — tests/gpupu.test.mjs runs this under node.
//
// The stat keys, labels and effect-code table mirror mogugi's
// front/src/lib/equipStats.ts so a build imported from mogugi adds up to the
// same numbers its own 裝備分析 tab shows. Change one, change both.

export const STAT_LABELS = {
  str: '力量', dex: '敏捷', int: '智力', will: '意志', luck: '幸運',
  lifeMax: '最大生命力', manaMax: '最大魔力', staminaMax: '最大體力',
  attackMin: '最小攻擊力', attackMax: '最大攻擊力', critical: '暴擊率', balance: '平衡性',
  defense: '防禦力', protection: '保護', magicAttack: '魔法攻擊力',
  magicDefense: '魔法防禦力', magicProtection: '魔法保護',
};

export const STAT_ORDER = [
  'str', 'dex', 'int', 'will', 'luck',
  'lifeMax', 'manaMax', 'staminaMax',
  'attackMin', 'attackMax', 'critical', 'balance',
  'defense', 'protection', 'magicAttack', 'magicDefense', 'magicProtection',
];

// Percent stats read as "12%" in the totals table.
export const PERCENT_STATS = new Set(['critical', 'balance']);

// The nine worn slots the page edits, with the mogugi pocket id each maps to
// (pocket ids from iruneko knowledge/itemformat/pocket-id.csv via mogugi).
// Back-set weapons (pocket 11/12) are imported but not shown: they are not
// the active set, so they contribute nothing.
export const SLOTS = [
  { id: 'head', label: '頭部', pocket: 8, kinds: ['head'] },
  { id: 'body', label: '衣服', pocket: 5, kinds: ['body'] },
  { id: 'hands', label: '手部', pocket: 6, kinds: ['hands'] },
  { id: 'feet', label: '腳部', pocket: 7, kinds: ['feet'] },
  { id: 'robe', label: '長袍／翅膀', pocket: 9, kinds: ['robe'] },
  { id: 'acc1', label: '飾品 1', pocket: 16, kinds: ['acc', 'specialacc'] },
  { id: 'acc2', label: '飾品 2', pocket: 17, kinds: ['acc', 'specialacc'] },
  { id: 'rightHand', label: '主手', pocket: 10, kinds: ['rightHand', 'twoHand'] },
  { id: 'leftHand', label: '副手', pocket: 13, kinds: ['leftHand'] },
];

export const SLOT_BY_ID = Object.fromEntries(SLOTS.map((s) => [s.id, s]));
export const SLOT_BY_POCKET = Object.fromEntries(SLOTS.map((s) => [s.pocket, s]));

// Only the active weapon set feeds attack/critical/balance; armour slots never do.
const WEAPON_SLOTS = new Set(['rightHand', 'leftHand']);

// Effect-line param codes, verified by mogugi against OptionList SetParamOnEquip.
export const PARAM_TO_STAT = {
  1: 'lifeMax', 3: 'manaMax', 16: 'attackMax', 19: 'critical', 20: 'protection',
  22: 'balance', 53: 'magicAttack', 54: 'magicProtection',
};

function addTo(stats, key, v) {
  if (!key || !v) return;
  stats[key] = (stats[key] ?? 0) + v;
}

// parseItemMetadata reads mogugi's MetaData1 KV string ("KEY:type:value;…").
export function parseItemMetadata(s) {
  const out = {};
  if (!s) return out;
  for (const tok of s.split(';')) {
    const parts = tok.split(':');
    if (parts.length >= 3) out[parts[0]] = parts.slice(2).join(':');
  }
  return out;
}

// contributionsOf totals one worn item. `item` is a slot entry: either an
// imported mogugi item (effect lines) or a catalogue pick (column stats), both
// normalised to the same field names by the callers below.
//
// Conditional lines (condSkill) are counted but not applied: whether they are
// live depends on the character's skill ranks, which no export carries.
export function contributionsOf(item, slotId) {
  const stats = {};
  const unmapped = [];
  const skipped = { conditional: 0, metalware: 0, relic: 0 };
  if (!item) return { stats, unmapped, skipped };

  const isWeapon = WEAPON_SLOTS.has(slotId);
  addTo(stats, 'defense', item.defense);
  addTo(stats, 'protection', item.protection);
  addTo(stats, 'magicDefense', item.magicDefense);
  addTo(stats, 'magicProtection', item.magicProtection);
  if (isWeapon) {
    addTo(stats, 'attackMin', item.attackMin);
    addTo(stats, 'attackMax', item.attackMax);
    addTo(stats, 'critical', item.critical);
    addTo(stats, 'balance', item.balance);
  }

  for (const e of [...(item.prefixEffects ?? []), ...(item.suffixEffects ?? []), ...(item.blessEffects ?? [])]) {
    if (e.condSkill) {
      skipped.conditional++;
      continue;
    }
    const key = PARAM_TO_STAT[e.code];
    if (key) addTo(stats, key, e.value);
    else unmapped.push({ code: e.code, value: e.value });
  }

  // Metalware and relic lines need the ability tables to resolve; counted so
  // the page can say the total is short rather than quietly under-reporting.
  skipped.metalware = item.metalware?.length ?? 0;
  skipped.relic = item.relicEffects?.length ?? 0;
  return { stats, unmapped, skipped };
}

export function sumContributions(list) {
  const out = {};
  for (const c of list) for (const [k, v] of Object.entries(c.stats)) addTo(out, k, v);
  return out;
}

// catalogItem turns a row of sim/equip.json into a slot entry. The cut stores
// short keys to keep the file near 900 KiB gzipped.
export function catalogItem(row) {
  if (!row) return null;
  return {
    id: row.i, name: row.n, englishName: row.en, category: row.c, slotKind: row.s, icon: row.ic,
    attackMin: row.amin, attackMax: row.amax, critical: row.crit, balance: row.bal,
    defense: row.def, protection: row.prot, magicDefense: row.mdef, magicProtection: row.mprot,
    upgradeMax: row.up, gemUpgradeMax: row.gem, setId: row.set,
    prefixEffects: [], suffixEffects: [], blessEffects: [], metalware: [], relicEffects: [],
    source: 'catalog',
  };
}

export function isTwoHanded(entry) {
  return entry?.slotKind === 'twoHand' || entry?.category?.startsWith('/equip/twohand/');
}

// ---- mogugi import -----------------------------------------------------

export const MOGUGI_FORMAT = 'mogugi-gear';

export class ImportError extends Error {}

// parseMogugiExport reads what mogugi's 裝備分享 button copies to the
// clipboard. Shape is mogugi's own IndexItem fields per worn pocket, so the
// exporter stays a near-passthrough and new stat fields need no format bump.
export function parseMogugiExport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ImportError('不是有效的 JSON，請確認整段都貼上了');
  }
  if (!data || typeof data !== 'object') throw new ImportError('內容不是一份配裝資料');
  if (data.format !== MOGUGI_FORMAT) {
    throw new ImportError(`這不是 mogugi 的配裝資料（format=${JSON.stringify(data.format ?? null)}）`);
  }
  if (!Array.isArray(data.slots)) throw new ImportError('資料裡沒有 slots');

  const build = {};
  const ignored = [];
  for (const s of data.slots) {
    const slot = SLOT_BY_POCKET[s.pocket];
    if (!slot) {
      // Relics, 威光, echo stones and the back weapon set have no slot on this
      // page yet; name them so the page can say what it left out.
      ignored.push({ pocket: s.pocket, name: s.name });
      continue;
    }
    build[slot.id] = {
      id: s.id, name: s.name, category: s.category, icon: s.icon,
      attackMin: s.attackMin, attackMax: s.attackMax, critical: s.critical, balance: s.balance,
      defense: s.defense, protection: s.protection,
      magicDefense: s.magicDefense, magicProtection: s.magicProtection,
      prefixEffects: s.prefixEffects ?? [], suffixEffects: s.suffixEffects ?? [],
      blessEffects: s.blessEffects ?? [], metalware: s.metalware ?? [], relicEffects: s.relicEffects ?? [],
      metadata: s.metadata, source: 'mogugi',
    };
  }
  return {
    build, ignored,
    entity: data.entity ?? '',
    // mogugi names its build 'tw-v173'; game_version is accepted too so a
    // hand-made payload or a future exporter can say just the number.
    dataSource: data.data_source ?? (data.game_version ? `v${data.game_version}` : ''),
    app: data.app ?? '',
    exportedAt: data.exported_at ?? '',
    panel: data.panel ?? null,
  };
}

// Magic defence/protection are not columns in the item table; mogugi reads
// them off the worn item's MetaData1. Fold them in so imported and catalogue
// items are comparable.
export function applyMetadataStats(entry) {
  if (!entry?.metadata) return entry;
  const meta = parseItemMetadata(entry.metadata);
  const mdef = Number(meta.MDEF) || 0;
  const mprot = Number(meta.MPROT) || 0;
  if (mdef) entry.magicDefense = (entry.magicDefense ?? 0) + mdef;
  if (mprot) entry.magicProtection = (entry.magicProtection ?? 0) + mprot;
  return entry;
}

// Totals vs the panel mogugi exported. Weapon numbers have no separate mod on
// the wire, so those compare against the panel total, not a mod field.
const PANEL_FIELD = {
  str: ['strMod', false], dex: ['dexMod', false], int: ['intMod', false],
  will: ['willMod', false], luck: ['luckMod', false],
  lifeMax: ['lifeMaxMod', false], manaMax: ['manaMaxMod', false], staminaMax: ['staminaMaxMod', false],
  attackMin: ['attackMin', true], attackMax: ['attackMax', true],
  critical: ['critical', true], balance: ['balance', true],
  defense: ['defenseMod', false], protection: ['protectionMod', false],
  magicAttack: ['magicAttackMod', false], magicDefense: ['magicDefenseMod', false],
  magicProtection: ['magicProtectionMod', false],
};

export function panelCompare(totals, panel) {
  if (!panel) return null;
  const rows = [];
  for (const key of STAT_ORDER) {
    const m = PANEL_FIELD[key];
    if (!m) continue;
    const panelValue = Number(panel[m[0]]);
    if (!Number.isFinite(panelValue)) continue;
    const ours = totals[key] ?? 0;
    rows.push({ key, ours, panel: panelValue, isTotal: m[1], diff: ours - panelValue });
  }
  return rows;
}
