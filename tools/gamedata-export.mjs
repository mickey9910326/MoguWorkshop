// Cut a mabitsequal release sqlite into the per-table JSON that mabires serves.
// Design: mabinogi-project-infos MoguWorkshop/tasks/002-gamedata.md.
//
// Why JSON and not the sqlite itself: no browser-side sqlite (that task's
// 2026-12-10 conclusion) — every consumer site reads pre-cut files.
//
//   node tools/gamedata-export.mjs <release.sqlite> [--out out/gamedata] [--icons]
//
// Writes out/gamedata/<region>/v<game>-s<schema>/<table>.json.gz, an
// images.json manifest, and latest.json LAST so the switch is atomic.
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The 15 game tables the design publishes. it_file/it_file_entry/column_source/
// unmapped_attribute are build provenance, not game data, so they stay out.
export const TABLES = [
  'autobot', 'autobot_buffer', 'autobot_collect_category', 'character_condition',
  'feature', 'item', 'item_icon_color', 'item_image', 'item_upgrade',
  'magic_circle_ability', 'manual_form', 'metalware_ability', 'optionset',
  'race', 'race_skill', 'skill', 'title',
];

// Dropped from every row: localisation keys are region-join plumbing, the raw
// xml is re-parsed into explicit fields below, and the PNG bytes go to R2.
const DROP_SUFFIX = ['_key'];
const DROP_EXACT = new Set(['xml', 'image_png', 'source_it', 'source_xml', 'feature', 'locale']);

// item.xml holds stats that have no column yet (roadmap B6 item_stat). The gear
// simulator needs these, and the design drops `xml`, so parse them out here
// rather than ship the blob. Keys are the xml attribute names.
const ITEM_XML_STATS = [
  'magic_defense', 'magic_protect', 'immune_melee', 'immune_ranged', 'immune_magic',
  'splash_radius', 'splash_angle', 'splash_damage', 'stamina_usage',
  'enchant_type', 'set_id', 'random_product',
];

export function parseXmlAttrs(xml) {
  const out = {};
  if (!xml) return out;
  // Tolerant on purpose: v174 ships at least one unterminated quote
  // (item 13816 magic_protect="2 ), and a throw would drop the whole row.
  for (const m of xml.matchAll(/([a-z_0-9]+)\s*=\s*"([^"]*)"?/gi)) out[m[1]] = m[2];
  return out;
}

// Keep the payload small: null, '' and 0 are the overwhelming majority of cells
// and every consumer treats "absent" as "zero/none".
function clean(row, extra) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (DROP_EXACT.has(k) || DROP_SUFFIX.some((s) => k.endsWith(s))) continue;
    if (v === null || v === '' || v === 0) continue;
    out[k] = v;
  }
  return extra ? { ...out, ...extra } : out;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function rowsOf(db, table, iconSha) {
  const rows = [];
  for (const row of db.prepare(`select * from "${table}"`).iterate()) {
    let extra;
    if (table === 'item') {
      const a = parseXmlAttrs(row.xml);
      extra = {};
      for (const k of ITEM_XML_STATS) if (a[k] !== undefined) extra[k] = num(a[k]) ?? a[k];
      if (!Object.keys(extra).length) extra = undefined;
    }
    // icon_id is a per-build row number and shifts between schema versions
    // (v15 moved it when title icons were written first); sha256 is stable.
    if (iconSha && row.icon_id && iconSha.has(row.icon_id)) {
      extra = { ...extra, icon: iconSha.get(row.icon_id) };
      delete row.icon_id;
    }
    rows.push(clean(row, extra));
  }
  return rows;
}

// ---- /gpupu/ cut -------------------------------------------------------
// mabitsequal ADR 001 leaves slimming to the front ends: the gear page needs a
// few stat columns off ~17k wearable items, not the 57 MB item table.

// Slot comes from the category path. twohand is its own path and is kept
// distinct from rightHand so the page can block the off-hand.
const SLOT_BY_PREFIX = [
  ['/equip/head/', 'head'],
  ['/equip/armor/', 'body'],
  ['/equip/hand/', 'hands'],
  ['/equip/foot/', 'feet'],
  ['/equip/robe/', 'robe'],
  ['/equip/wing/', 'robe'],
  ['/equip/accessary/', 'acc'],
  ['/equip/specialacc/', 'specialacc'],
  ['/equip/righthand/', 'rightHand'],
  ['/equip/lefthand/', 'leftHand'],
  ['/equip/twohand/', 'twoHand'],
];

export function slotOf(category) {
  if (!category) return null;
  for (const [p, s] of SLOT_BY_PREFIX) if (category.startsWith(p)) return s;
  return null;
}

// option_list is a line-per-effect mini language:
//   ':' <condition> ':' <action> ';'
// An empty condition means "always". Values are +N, -N or ±(lo~hi) for the
// roll range an enchant scroll can land on.
export function parseOptionList(list) {
  const effects = [];
  const other = [];
  if (!list) return { effects, other };
  for (const raw of list.split(/[\r\n]+/)) {
    for (const seg of raw.split(';')) {
      const line = seg.trim();
      if (!line || !line.startsWith(':')) continue;
      const i = line.indexOf(':', 1);
      if (i < 0) continue;
      const cond = line.slice(1, i).trim();
      const action = line.slice(i + 1).trim();
      const m = /^SetParamOnEquip\(\s*([A-Za-z_0-9]+)\s*,\s*([+-]?)\s*\(?\s*([0-9.]+)\s*(?:~\s*([0-9.]+))?\s*\)?/i.exec(action);
      if (!m) {
        if (action) other.push(action);
        continue;
      }
      const sign = m[2] === '-' ? -1 : 1;
      const lo = sign * Number(m[3]);
      const hi = m[4] === undefined ? lo : sign * Number(m[4]);
      const e = { p: normalizeParam(m[1]), min: Math.min(lo, hi), max: Math.max(lo, hi) };
      if (cond) e.cond = cond;
      effects.push(e);
    }
  }
  return { effects, other };
}

// The same stat is written a dozen ways across 1,848 rows (AttMax / Attmax /
// attMax / attmax), so fold case and the known aliases onto one key.
const PARAM_ALIAS = {
  attmax: 'attackMax', wattmax: 'attackMax',
  attmin: 'attackMin', wattmin: 'attackMin',
  crit: 'critical', critical: 'critical',
  rate: 'balance',
  def: 'defense', prot: 'protection',
  magicattack: 'magicAttack', magicdefense: 'magicDefense', magicprotect: 'magicProtection',
  str: 'str', int: 'int', dex: 'dex', will: 'will', luck: 'luck',
  lifemax: 'lifeMax', manamax: 'manaMax', staminamax: 'staminaMax',
};

export function normalizeParam(name) {
  const k = String(name).toLowerCase();
  return PARAM_ALIAS[k] ?? name;
}

function simCut(db, iconSha) {
  const equip = [];
  for (const r of db.prepare(`select item_id, local_name, english_name, category, attack_min, attack_max,
      critical_rate, par_attack_balance, defense, par_protect_rate, par_upgrade_max, par_gem_upgrade_max,
      attr_item_enhance_set, icon_id, xml from item where category like '/equip/%'`).iterate()) {
    const slot = slotOf(r.category);
    if (!slot) continue;
    const a = parseXmlAttrs(r.xml);
    const e = { i: r.item_id, n: r.local_name, s: slot, c: r.category };
    const put = (k, v) => { if (v) e[k] = v; };
    put('en', r.english_name);
    put('amin', r.attack_min);
    put('amax', r.attack_max);
    put('crit', r.critical_rate);
    put('bal', r.par_attack_balance);
    put('def', r.defense);
    put('prot', r.par_protect_rate);
    put('mdef', num(a.magic_defense));
    put('mprot', num(a.magic_protect));
    put('up', r.par_upgrade_max);
    put('gem', r.par_gem_upgrade_max);
    put('set', r.attr_item_enhance_set);
    if (r.icon_id && iconSha.has(r.icon_id)) e.ic = iconSha.get(r.icon_id);
    equip.push(e);
  }

  // usage 0/1 are the prefix/suffix pools (648/789 rows in tw v174).
  const enchant = [];
  for (const r of db.prepare(`select optionset_id, local_name, english_name, description, rarity, level,
      usage, allow_item, block_item, option_list from optionset`).iterate()) {
    if (r.usage !== 0 && r.usage !== 1) continue;
    const { effects, other } = parseOptionList(r.option_list);
    if (!effects.length && !other.length) continue;
    const e = {
      i: r.optionset_id, n: r.local_name, side: r.usage === 0 ? 'prefix' : 'suffix',
      rarity: r.rarity, lv: r.level, eff: effects,
    };
    if (r.english_name) e.en = r.english_name;
    if (r.description) e.desc = r.description;
    if (r.allow_item) e.allow = r.allow_item;
    if (r.block_item) e.block = r.block_item;
    if (other.length) e.other = other;
    enchant.push(e);
  }

  // Metalware: value is initial + per-level, and each row carries one column
  // per equip type saying where it may be applied.
  const metalware = [];
  for (const r of db.prepare('select * from metalware_ability').iterate()) {
    const types = Object.entries(r)
      .filter(([k, v]) => v === 1 && !['ability_id', 'is_float', 'limit_break'].includes(k))
      .map(([k]) => k);
    metalware.push({
      i: r.ability_id, n: r.name, code: r.ability_code,
      v0: r.initial_value, vper: r.value_per_level, maxlv: r.base_max_level,
      acc: r.base_max_level_acc, oh: r.base_max_level_oh,
      float: r.is_float === 1 ? 1 : undefined, desc: r.sub_desc, types,
    });
  }
  return { equip, enchant, metalware };
}

function writeGz(dir, name, value) {
  const buf = gzipSync(Buffer.from(JSON.stringify(value)), { level: 9 });
  writeFileSync(join(dir, `${name}.json.gz`), buf);
  return buf.length;
}

function main(argv) {
  const src = argv.find((a) => !a.startsWith('--'));
  if (!src) {
    console.error('usage: node tools/gamedata-export.mjs <release.sqlite> [--out DIR] [--icons]');
    process.exit(2);
  }
  const outRoot = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'out/gamedata';

  const db = new DatabaseSync(src, { readOnly: true });
  const meta = Object.fromEntries(db.prepare('select key, value from meta').all().map((r) => [r.key, r.value]));
  const schema = db.prepare('select * from pragma_user_version').get().user_version;
  const region = meta.region;
  const version = `v${meta.game_version}-s${schema}`;
  const dir = join(outRoot, region, version);
  mkdirSync(dir, { recursive: true });
  console.log(`${region} game v${meta.game_version} schema v${schema} -> ${dir}`);

  // icon first: every other table's icon_id is rewritten to this sha256.
  const iconSha = new Map();
  const images = [];
  for (const r of db.prepare('select icon_id, sha256, width, height from icon').iterate()) {
    iconSha.set(r.icon_id, r.sha256);
    images.push({ sha256: r.sha256, w: r.width, h: r.height });
  }
  console.log(`  icon            ${iconSha.size.toLocaleString()} rows`);

  let total = 0;
  for (const t of TABLES) {
    const rows = rowsOf(db, t, iconSha);
    const n = writeGz(dir, t, rows);
    total += n;
    console.log(`  ${t.padEnd(26)} ${String(rows.length).padStart(8)} rows  ${(n / 1024).toFixed(0)} KiB gz`);
  }
  total += writeGz(dir, 'images', images);

  const simDir = join(dir, 'sim');
  mkdirSync(simDir, { recursive: true });
  const sim = simCut(db, iconSha);
  for (const [name, rows] of Object.entries(sim)) {
    const n = writeGz(simDir, name, rows);
    total += n;
    console.log(`  sim/${name.padEnd(22)} ${String(rows.length).padStart(8)} rows  ${(n / 1024).toFixed(0)} KiB gz`);
  }

  // latest.json last: readers follow it to a directory that is already whole.
  writeFileSync(
    join(outRoot, region, 'latest.json'),
    `${JSON.stringify({ region, game_version: meta.game_version, schema, version, built_at: meta.built_at_iso, client_ident: meta.client_ident, feature_gs: meta.feature_gs }, null, 2)}\n`,
  );
  console.log(`  total ${(total / 1024 / 1024).toFixed(1)} MiB gz`);
  db.close();
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
