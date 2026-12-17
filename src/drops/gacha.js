// Resolve a gacha item to its box from official tables (Worker-safe, pure).
export const UNGROUPED = '未分組';

export function boxOf(data, item, atMs) {
  const m = data.manual || {};
  const name = (m.aliases && m.aliases[item]) || item;
  const forced = m.items && m.items[name];
  if (forced) {
    const b = data.boxes.find((x) => x.id === forced);
    if (b) return b.name;
  }
  const cands = data.boxes.filter((b) => b.items.some((i) => i.item === name));
  const inPeriod = cands.find((b) => Date.parse(b.start) <= atMs && atMs <= Date.parse(b.end));
  if (inPeriod) return inPeriod.name;
  return cands.length === 1 ? cands[0].name : UNGROUPED;
}

export function officialOf(data, boxName) {
  const b = data.boxes.find((x) => x.name === boxName);
  if (!b) return null;
  const sItems = b.items.filter((i) => i.grade === 'S').map(({ item, pct }) => ({ item, pct }));
  const sTotal = sItems.reduce((a, i) => a + i.pct, 0);
  return { url: b.url, start: b.start, end: b.end, sTotal, sItems };
}
