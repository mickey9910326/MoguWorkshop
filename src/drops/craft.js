// Crafted items grouped into series by name prefix (Worker-safe, pure).
// migrations/0006_craft_sub.sql applies the same rules to rows written before this existed.
export const CRAFT_SERIES = ['靈魂解放者系列', '布里安安系列', '破滅長袍', '其他'];

const RULES = [
  [/^靈魂解放者/, '靈魂解放者系列'],
  [/^布里安安/, '布里安安系列'],
  [/^(破滅|深淵)長袍/, '破滅長袍'], // 深淵長袍 is the stage before 破滅長袍
];

export function craftSeries(item) {
  const name = String(item ?? '');
  for (const [re, series] of RULES) if (re.test(name)) return series;
  return '其他';
}
