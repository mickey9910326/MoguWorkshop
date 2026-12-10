export const HOST = 'mabinogi.elden-mogu.com';

// Pages owned as a prefix (one `/x*` route) instead of exact paths. An exact route never matches
// a URL with a query string, and the tunnel redirects only the older pages' ?query away, so a
// shared /drops/?fbclid=… link fell through to the tunnel's 404. The tunnel has nothing under /drops.
const PREFIX_PAGES = new Set(['/drops/']);

// The Worker may only own the site's own pages (with and without the trailing
// slash) plus /_shared/* and /api/drops/*; everything else on the host belongs to the tunnel.
export function expectedRoutes(pagePaths) {
  const set = new Set([`${HOST}/_shared/*`, `${HOST}/api/drops/*`]);
  for (const p of pagePaths) {
    if (PREFIX_PAGES.has(p)) { set.add(`${HOST}${p.slice(0, -1)}*`); continue; }
    set.add(HOST + p);
    if (p !== '/' && p.endsWith('/')) set.add(HOST + p.slice(0, -1));
  }
  return set;
}

export function routeProblems(routes, pagePaths) {
  const problems = [];
  const expected = expectedRoutes(pagePaths);
  const seen = new Set();
  for (const r of routes) {
    const pattern = typeof r === 'string' ? r : r.pattern;
    if (typeof r === 'object' && r.custom_domain) problems.push(`custom_domain not allowed: ${pattern}`);
    if (!expected.has(pattern)) problems.push(`unexpected route: ${pattern}`);
    seen.add(pattern);
  }
  for (const e of expected) if (!seen.has(e)) problems.push(`missing route: ${e}`);
  return problems;
}
