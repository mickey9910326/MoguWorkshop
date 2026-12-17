// Sanity checks for a parsed official gacha table. A parse can succeed on a page whose
// layout changed (columns shifted but still numeric), so these pin what every real table
// so far looks like. Thresholds come from 20315, 20413 and 20436; loosen them on purpose
// when a real table breaks one, never silently.

export const GRADES = ['S', 'A', 'B', 'C'];
const PCT_SUM_TOLERANCE = 0.05; // real tables: 100.0000–100.0021
const S_COUNT = [20, 150]; // real: 47–53, 116 on 20537 (beauty box)
const S_TOTAL = [3, 10]; // real: 5.79–5.92
const DAYS = [14, 56]; // real: 28
const DAY_MS = 86400_000;

// Weekday (Sunday = 0) and clock in Taiwan time from an ISO string like 2026-11-26T07:00+08:00.
function taipei(iso) {
  const d = new Date(Date.parse(iso) + 8 * 3600_000);
  return { weekday: d.getUTCDay(), hhmm: d.toISOString().slice(11, 16) };
}

// Returns a list of problems (empty means the table looks right). `known` are the boxes
// already in the repo; a box with the same id is ignored so re-fetching is allowed.
export function checkBox(box, known = []) {
  const errs = [];
  const items = box.items || [];
  const sum = items.reduce((a, i) => a + i.pct, 0);
  if (Math.abs(sum - 100) > PCT_SUM_TOLERANCE) errs.push(`機率合計 ${sum.toFixed(4)}%，不在 100% ± ${PCT_SUM_TOLERANCE}`);

  const bad = items.filter((i) => !GRADES.includes(i.grade)).map((i) => i.grade);
  if (bad.length) errs.push(`出現未知等級：${[...new Set(bad)].join('、')}`);
  for (const g of GRADES) if (!items.some((i) => i.grade === g)) errs.push(`沒有 ${g} 等級`);

  const s = items.filter((i) => i.grade === 'S');
  if (s.length < S_COUNT[0] || s.length > S_COUNT[1]) errs.push(`S 級 ${s.length} 項，不在 ${S_COUNT[0]}～${S_COUNT[1]}`);
  const sTotal = s.reduce((a, i) => a + i.pct, 0);
  if (sTotal < S_TOTAL[0] || sTotal > S_TOTAL[1]) errs.push(`S 級合計 ${sTotal.toFixed(4)}%，不在 ${S_TOTAL[0]}%～${S_TOTAL[1]}%`);

  for (const i of items) {
    if (!(i.pct > 0)) errs.push(`機率不是正數：${i.item} ${i.pct}`);
    if (!i.item || /[<>]|&[#a-z0-9]+;/i.test(i.item)) errs.push(`品名有殘留標記：${i.item}`);
  }
  const names = items.map((i) => i.item);
  const dups = names.filter((n, k) => names.indexOf(n) !== k);
  if (dups.length) errs.push(`品名重複：${[...new Set(dups)].join('、')}`);

  for (const [label, iso] of [['開始', box.start], ['結束', box.end]]) {
    const t = taipei(iso);
    if (t.weekday !== 4 || t.hhmm !== '07:00') errs.push(`${label}時間 ${iso} 不是週四 07:00`);
  }
  const days = (Date.parse(box.end) - Date.parse(box.start)) / DAY_MS;
  if (!(days >= DAYS[0] && days <= DAYS[1])) errs.push(`期間 ${days} 天，不在 ${DAYS[0]}～${DAYS[1]} 天`);

  const key = (b) => JSON.stringify(b.items.map((i) => [i.grade, i.item, i.pct]));
  for (const k of known) {
    if (k.id === box.id) continue;
    if (k.name === box.name && k.start === box.start) errs.push(`跟 ${k.id} 同名同開始時間`);
    else if (key(k) === key(box)) errs.push(`品項表跟 ${k.id} 完全一樣`);
  }
  return errs;
}
