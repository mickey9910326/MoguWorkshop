import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SLOTS, SLOT_BY_POCKET, STAT_ORDER, STAT_LABELS, PARAM_TO_STAT,
  contributionsOf, sumContributions, catalogItem, isTwoHanded,
  parseMogugiExport, applyMetadataStats, panelCompare, parseItemMetadata, ImportError,
} from '../public/_shared/gpupu/stats.js';
import { parseOptionList, parseXmlAttrs, slotOf, normalizeParam } from '../tools/gamedata-export.mjs';
import { imagePath, gamedata } from '../public/_shared/gamedata.js';

test('every stat in STAT_ORDER has a label and no label is orphaned', () => {
  assert.deepEqual([...STAT_ORDER].sort(), Object.keys(STAT_LABELS).sort());
});

test('each slot maps to one pocket and the pockets are distinct', () => {
  assert.equal(SLOTS.length, 9);
  assert.equal(new Set(SLOTS.map((s) => s.pocket)).size, 9);
  assert.equal(SLOT_BY_POCKET[10].id, 'rightHand');
  assert.equal(SLOT_BY_POCKET[13].id, 'leftHand');
});

test('armour contributes defence but never attack; weapons contribute both', () => {
  const item = { defense: 6, protection: 2, attackMin: 8, attackMax: 13, critical: 10, balance: 20 };
  const armour = contributionsOf(item, 'body').stats;
  assert.equal(armour.defense, 6);
  assert.equal(armour.protection, 2);
  assert.equal(armour.attackMax, undefined, 'a chestplate must not add weapon damage');

  const weapon = contributionsOf(item, 'rightHand').stats;
  assert.equal(weapon.attackMin, 8);
  assert.equal(weapon.attackMax, 13);
  assert.equal(weapon.critical, 10);
  assert.equal(weapon.balance, 20);
});

test('enchant lines map through PARAM_TO_STAT; unknown codes are reported, not dropped', () => {
  const c = contributionsOf({
    prefixEffects: [{ code: 16, value: 12 }, { code: 19, value: 3 }],
    suffixEffects: [{ code: 999, value: 5 }],
  }, 'head');
  assert.equal(c.stats.attackMax, 12);
  assert.equal(c.stats.critical, 3);
  assert.deepEqual(c.unmapped, [{ code: 999, value: 5 }]);
  assert.equal(PARAM_TO_STAT[16], 'attackMax');
});

test('conditional enchant lines are counted but not applied', () => {
  const c = contributionsOf({
    prefixEffects: [{ code: 16, value: 10, condSkill: 23002, condRank: 4 }, { code: 16, value: 5 }],
  }, 'head');
  assert.equal(c.stats.attackMax, 5, 'only the unconditional line counts');
  assert.equal(c.skipped.conditional, 1);
});

test('metalware and relic lines are counted so the page can say the total is short', () => {
  const c = contributionsOf({ metalware: [{ id: 1, level: 20 }], relicEffects: [{ code: 16, value: 7 }] }, 'head');
  assert.equal(c.skipped.metalware, 1);
  assert.equal(c.skipped.relic, 1);
  assert.deepEqual(c.stats, {});
});

test('sumContributions adds across slots', () => {
  const total = sumContributions([
    contributionsOf({ defense: 6 }, 'body'),
    contributionsOf({ defense: 3, protection: 1 }, 'head'),
  ]);
  assert.deepEqual(total, { defense: 9, protection: 1 });
});

test('catalogItem renames the short keys of sim/equip', () => {
  const e = catalogItem({ i: 40745, n: '基本型人偶手把', s: 'rightHand', c: '/equip/righthand/weapon/handle/', amin: 8, amax: 13, crit: 10, bal: 10 });
  assert.equal(e.id, 40745);
  assert.equal(e.name, '基本型人偶手把');
  assert.equal(e.attackMax, 13);
  assert.equal(contributionsOf(e, 'rightHand').stats.attackMax, 13);
});

test('a two-hander is recognised from either the cut or a mogugi category', () => {
  assert.ok(isTwoHanded({ slotKind: 'twoHand' }));
  assert.ok(isTwoHanded({ category: '/equip/twohand/weapon/edged/' }));
  assert.ok(!isTwoHanded({ category: '/equip/righthand/weapon/handle/' }));
  assert.ok(!isTwoHanded(null));
});

// ---- mogugi import -----------------------------------------------------

const EXPORT = JSON.stringify({
  format: 'mogugi-gear',
  version: 1,
  exported_at: '2026-12-15T10:00:00+08:00',
  data_source: 'tw-v174',
  app: '0.7.0',
  entity: '小雞',
  slots: [
    { pocket: 10, id: 40745, name: '基本型人偶手把', attackMin: 8, attackMax: 13, critical: 10, balance: 10, prefixEffects: [{ code: 16, value: 12 }] },
    { pocket: 5, id: 13000, name: '環甲', defense: 6, protection: 2, metadata: 'MDEF:4:3;MPROT:4:2' },
    { pocket: 32, id: 77000, name: '遺物' },
  ],
  panel: { attackMin: 8, attackMax: 25, critical: 10, balance: 10, defenseMod: 6, protectionMod: 2 },
});

test('parseMogugiExport fills the slots it knows and names the ones it does not', () => {
  const r = parseMogugiExport(EXPORT);
  assert.equal(r.entity, '小雞');
  assert.equal(r.dataSource, 'tw-v174');
  assert.equal(r.app, '0.7.0');
  assert.equal(Object.keys(r.build).length, 2);
  assert.equal(r.build.rightHand.name, '基本型人偶手把');
  assert.equal(r.build.body.defense, 6);
  assert.deepEqual(r.ignored, [{ pocket: 32, name: '遺物' }], 'relic slots are reported, not silently dropped');
});

test('parseMogugiExport refuses anything that is not a mogugi export', () => {
  assert.throws(() => parseMogugiExport('not json'), ImportError);
  assert.throws(() => parseMogugiExport('{"format":"something-else","slots":[]}'), ImportError);
  assert.throws(() => parseMogugiExport('{"format":"mogugi-gear"}'), ImportError);
  assert.throws(() => parseMogugiExport('null'), ImportError);
});

test('MetaData1 gives magic defence and protection, which no item column carries', () => {
  assert.deepEqual(parseItemMetadata('MDEF:4:3;MPROT:4:2'), { MDEF: '3', MPROT: '2' });
  const entry = applyMetadataStats({ metadata: 'MDEF:4:3;MPROT:4:2' });
  assert.equal(entry.magicDefense, 3);
  assert.equal(entry.magicProtection, 2);
  assert.deepEqual(applyMetadataStats({}), {});
});

test('an imported build adds up to what the mogugi panel reported', () => {
  const r = parseMogugiExport(EXPORT);
  for (const e of Object.values(r.build)) applyMetadataStats(e);
  const totals = sumContributions(Object.entries(r.build).map(([slot, e]) => contributionsOf(e, slot)));
  assert.equal(totals.attackMax, 25, '13 base + 12 from the prefix');
  assert.equal(totals.defense, 6);

  const rows = panelCompare(totals, r.panel);
  const byKey = Object.fromEntries(rows.map((x) => [x.key, x]));
  assert.equal(byKey.attackMax.diff, 0);
  assert.equal(byKey.defense.diff, 0);
  assert.ok(byKey.attackMax.isTotal, 'weapon numbers compare against the panel total');
  assert.ok(!byKey.defense.isTotal, 'defence compares against the panel mod');
  assert.equal(panelCompare(totals, null), null);
});

// ---- exporter ----------------------------------------------------------

test('slotOf reads the slot off the category path', () => {
  assert.equal(slotOf('/equip/righthand/weapon/handle/basic_handle/'), 'rightHand');
  assert.equal(slotOf('/equip/twohand/weapon/edged/'), 'twoHand');
  assert.equal(slotOf('/equip/armor/cloth/'), 'body');
  assert.equal(slotOf('/equip/wing/activate_action/'), 'robe');
  assert.equal(slotOf('/usable/potion/'), null);
  assert.equal(slotOf(null), null);
});

test('parseXmlAttrs survives the unterminated quote shipped in tw v174', () => {
  const a = parseXmlAttrs('<xml immune_melee="0.2" magic_defense="3" magic_protect="2 />');
  assert.equal(a.immune_melee, '0.2');
  assert.equal(a.magic_defense, '3');
  assert.deepEqual(parseXmlAttrs(null), {});
});

test('parseOptionList reads value, roll range and condition off each line', () => {
  const { effects } = parseOptionList(
    ': : SetParamOnEquip(Dex, +3);\n:IsGreaterEqualSkillLv(10011,2) : SetParamOnEquip(StaminaMax, -6);',
  );
  assert.deepEqual(effects, [
    { p: 'dex', min: 3, max: 3 },
    { p: 'staminaMax', min: -6, max: -6, cond: 'IsGreaterEqualSkillLv(10011,2)' },
  ]);

  const ranged = parseOptionList(': : SetParamOnEquip(AttMax, -(10~12));').effects;
  assert.deepEqual(ranged, [{ p: 'attackMax', min: -12, max: -10 }], 'a negative range keeps min <= max');
});

test('parseOptionList keeps non-stat actions aside instead of discarding them', () => {
  const { effects, other } = parseOptionList(': : setpersonalize(true);\n:cumulatedlevel<=200: SetParamOnEquip(Def,+1);');
  assert.deepEqual(effects, [{ p: 'defense', min: 1, max: 1, cond: 'cumulatedlevel<=200' }]);
  assert.deepEqual(other, ['setpersonalize(true)']);
  assert.deepEqual(parseOptionList(null), { effects: [], other: [] });
});

test('normalizeParam folds the case variants the 1,848 optionset rows use', () => {
  for (const n of ['AttMax', 'Attmax', 'attMax', 'attmax', 'wAttMax']) assert.equal(normalizeParam(n), 'attackMax');
  for (const n of ['Crit', 'Critical', 'critical']) assert.equal(normalizeParam(n), 'critical');
  assert.equal(normalizeParam('Rate'), 'balance', 'Rate is balance, not a rate');
  assert.equal(normalizeParam('marionette_damage_max'), 'marionette_damage_max', 'unknown params pass through');
});

// ---- gamedata reader ---------------------------------------------------

test('image paths match prilus but for the host', () => {
  assert.equal(imagePath('inv', 40745), 'invimage/tw/40745/40745.png');
  assert.equal(imagePath('title', 1), 'titleimage/tw/1/1.png');
  assert.throws(() => imagePath('nope', 1), /unknown image kind/);
});

test('table() follows latest.json and asks for the gzipped file once per table', async () => {
  const asked = [];
  const gd = gamedata({
    base: 'https://example.test/',
    fetch: async (url) => {
      asked.push(url);
      const body = url.endsWith('latest.json') ? { version: 'v174-s15', game_version: '174', schema: 15 } : [{ i: 1 }];
      return { ok: true, json: async () => body };
    },
  });
  const [a, b] = await Promise.all([gd.table('sim/equip'), gd.table('sim/equip')]);
  assert.deepEqual(a, [{ i: 1 }]);
  assert.equal(a, b, 'the second caller gets the same promise');
  assert.deepEqual(asked, [
    'https://example.test/gamedata/tw/latest.json',
    'https://example.test/gamedata/tw/v174-s15/sim/equip.json.gz',
  ]);
  assert.equal(gd.imageUrl('inv', 7), 'https://example.test/invimage/tw/7/7.png');
});

test('a failed fetch does not poison the cache', async () => {
  let calls = 0;
  const gd = gamedata({
    base: 'https://example.test',
    fetch: async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 503, statusText: 'nope' };
      return { ok: true, json: async () => ({ version: 'v1-s1' }) };
    },
  });
  await assert.rejects(() => gd.latest(), /503/);
  assert.deepEqual(await gd.latest(), { version: 'v1-s1' }, 'a retry can still succeed');
});
