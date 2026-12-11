// Look for official gacha probability pages that are not in the repo yet.
// EventADIDs are sparse and shared with other events (20413 gacha, 20418 campfire, 20436 gacha),
// and a missing id still answers 200 with an empty shell, so pages are classified by content.
// New boxes go live at the Thursday maintenance; ids only grow, but a lower id can be published
// late, so the window starts a little below the highest known id.
import { fileURLToPath } from 'node:url';
import { parseOfficialPage, readGacha, BASE, FETCH_TIMEOUT_MS } from './gacha-fetch.mjs';
import { checkBox } from './gacha-check.mjs';

export const BELOW = 20;
export const ABOVE = 60;
const DELAY_MS = 500;

// 'missing' (empty shell), 'other' (an event page without a grade table) or 'gacha'.
export function classifyPage(html) {
  if (!/class="[^"]*h1Title/i.test(html)) return 'missing';
  return /[A-Z]\s*等級/.test(html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')) ? 'gacha' : 'other';
}

export function scanWindow(knownIds, below = BELOW, above = ABOVE) {
  const max = Math.max(...knownIds.map(Number));
  const known = new Set(knownIds.map(String));
  const ids = [];
  for (let id = max - below; id <= max + above; id++) if (!known.has(String(id))) ids.push(String(id));
  return ids;
}

// One found page as the scheduled task sees it; sale is the box's own sale page, null when the
// official page links none (the PR then says so).
export function scanEntry(html, id, url, boxes) {
  try {
    const box = parseOfficialPage(html, id, url);
    return { id, url, name: box.name, sale: box.sale ?? null, start: box.start, end: box.end, problems: checkBox(box, boxes) };
  } catch (e) {
    return { id, url, name: null, sale: null, problems: [`解析失敗：${e.message}`] };
  }
}

async function main() {
  const data = readGacha();
  const ids = scanWindow(data.boxes.map((b) => b.id));
  const found = [];
  for (const id of ids) {
    const url = BASE + id;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; gacha-scan)' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const html = await res.text();
    if (classifyPage(html) === 'gacha') found.push(scanEntry(html, id, url, data.boxes));
    await new Promise((r) => setTimeout(r, DELAY_MS));
  }
  // One JSON document on stdout: the scheduled task reads it.
  console.log(JSON.stringify({ scanned: [ids[0], ids.at(-1)], found }, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
