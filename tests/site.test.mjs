import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_ITEMS } from '../public/_shared/nav.js';
import { routeProblems } from './routes.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const HOST = 'mabinogi.elden-mogu.com';

// Paths on this host that are served by something other than this site.
export const ALLOWED_ORIGIN_PATHS = [];

const FOOTER = '魔古工坊 ‧ 非官方玩家工具，與遊戲營運商無關';

// Pages reachable only by typing the URL until launch: no nav item, so em-nav may name none.
export const UNLISTED_PAGES = [];

function htmlFiles(dir = PUBLIC) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return htmlFiles(p);
    return name.endsWith('.html') ? [p] : [];
  });
}

function urlPath(file) {
  const rel = relative(PUBLIC, file).split(sep).join('/');
  return '/' + rel.replace(/index\.html$/, '');
}

const pages = htmlFiles().map((file) => ({ file, path: urlPath(file), html: readFileSync(file, 'utf8') }));

function resolvesLocally(href) {
  const clean = href.split(/[?#]/)[0];
  if (ALLOWED_ORIGIN_PATHS.includes(clean)) return true;
  const target = join(PUBLIC, clean);
  if (clean.endsWith('/')) return existsSync(join(target, 'index.html'));
  return existsSync(target) && statSync(target).isFile();
}

function readRoutes() {
  const text = readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(text).routes || [];
}

test('there are pages to check', () => {
  assert.deepEqual(pages.map((p) => p.path).sort(), ['/', '/doll/', '/drops/', '/gpupu/', '/mabilat/', '/mogugi/']);
});

test('every page loads theme.js synchronously before site.css, and nav.js as module', () => {
  for (const { path, html } of pages) {
    const theme = html.indexOf('<script src="/_shared/theme.js"></script>');
    const css = html.indexOf('<link rel="stylesheet" href="/_shared/site.css">');
    const head = html.indexOf('</head>');
    assert.ok(theme > 0 && theme < css && css < head, `${path}: theme.js must be a plain script before site.css in <head>`);
    assert.ok(html.includes('<script type="module" src="/_shared/nav.js"></script>'), `${path}: nav.js module`);
  }
});

test('every page has exactly one <em-nav current> naming a nav item', () => {
  const ids = NAV_ITEMS.map((i) => i.id);
  for (const { path, html } of pages) {
    const found = [...html.matchAll(/<em-nav current="([^"]*)">/g)].map((m) => m[1]);
    assert.equal(found.length, 1, `${path}: one em-nav`);
    if (UNLISTED_PAGES.includes(path)) assert.equal(found[0], '', `${path}: unlisted page marks no nav item`);
    else assert.ok(ids.includes(found[0]), `${path}: em-nav current="${found[0]}"`);
  }
});

test('every page uses the 蘑菇雞 icon for favicon, touch icon and link preview', () => {
  for (const { path, html } of pages) {
    assert.ok(html.includes('<link rel="icon" href="/_shared/img/mogu-chicken-32.png" type="image/png">'), `${path}: favicon`);
    assert.ok(html.includes('<link rel="apple-touch-icon" href="/_shared/img/mogu-chicken-180.png">'), `${path}: touch icon`);
    assert.ok(html.includes('<meta property="og:image" content="https://mabinogi.elden-mogu.com/_shared/img/mogu-chicken-256.png">'), `${path}: og:image`);
  }
});

test('every page has a title with 魔古工坊, viewport-fit=cover and the footer text', () => {
  for (const { path, html } of pages) {
    assert.match(html, /<title>[^<]*魔古工坊[^<]*<\/title>/, `${path}: title`);
    assert.ok(html.includes('viewport-fit=cover'), `${path}: viewport-fit`);
    assert.ok(html.includes(FOOTER), `${path}: footer`);
  }
});

test('every internal href and src resolves to a file in public/ or an allowed origin path', () => {
  for (const { path, html } of pages) {
    for (const m of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
      assert.ok(resolvesLocally(m[1]), `${path}: broken link ${m[1]}`);
    }
  }
});

test('NAV_ITEMS internal hrefs resolve the same way', () => {
  for (const item of NAV_ITEMS.filter((i) => !i.external)) {
    assert.ok(resolvesLocally(item.href), `nav ${item.id}: ${item.href}`);
  }
});

test('main content is in the HTML, not injected by JS', () => {
  const home = pages.find((p) => p.path === '/').html;
  for (const text of ['魔古工坊', 'mogugi', 'mabilat', '人偶傷害計算機', '加入群組', 'https://discord.gg/KRDQBUgaAN']) {
    assert.ok(home.includes(text), `home: ${text}`);
  }
  assert.ok(home.includes('傷害統計工具，另有物品索引、CC 提醒、戰鬥紀錄等功能。'), 'home: mogugi blurb');
  assert.ok(home.includes('試算旋律人偶師的傷害、技能倍率、裝備效益。'), 'home: doll blurb');
  assert.ok(home.includes('src="/_shared/img/mogugi.png"'), 'home: mogugi icon');
  assert.ok(!home.includes('娜歐／貝婷／愛麗沙'), 'home: server eyebrow removed');
  assert.ok(home.includes('<p class="lead">放一些奇怪東西的地方。</p>'), 'home: lead');
  assert.ok(home.includes('<meta name="description" content="放一些奇怪東西的地方。">'), 'home: description');
  assert.ok(home.includes('<meta property="og:description" content="放一些奇怪東西的地方。">'), 'home: og:description');
  const doll = pages.find((p) => p.path === '/doll/').html;
  for (const text of ['人偶傷害計算機', '到 Discord 追蹤進度']) {
    assert.ok(doll.includes(text), `doll: ${text}`);
  }
  assert.ok(doll.includes('<p>試算旋律人偶師的傷害、技能倍率、裝備效益。完成後會在 Discord 公告。</p>'), 'doll: blurb matches home');
  assert.ok(doll.includes('<meta name="description" content="試算旋律人偶師的傷害、技能倍率、裝備效益。開發中。">'), 'doll: description');
  assert.ok(doll.includes('<meta property="og:description" content="試算旋律人偶師的傷害、技能倍率、裝備效益。開發中。">'), 'doll: og:description');
});

test('mogugi release page content is in the HTML', () => {
  const html = pages.find((p) => p.path === '/mogugi/').html;
  assert.match(html, /<title>mogugi‧魔古工坊<\/title>/);
  assert.ok(html.includes('<em-nav current="mogugi">'));
  const desc = '瑪奇台服的免費傷害統計工具。只在本機讀取封包，不修改遊戲、不送出任何封包，資料全部留在你的電腦。';
  assert.ok(html.includes(`<meta name="description" content="${desc}">`));
  assert.ok(html.includes(`<meta property="og:description" content="${desc}">`));
  assert.ok(html.includes('<meta property="og:title" content="mogugi‧魔古工坊">'));
  for (const text of [
    `<p class="lead">${desc}</p>`,
    '<p><b>免費軟體：</b>mogugi 為免費軟體，不收任何費用。如果有人向你收費販售 mogugi，那不是我們提供的，請不要付款，並到 <a rel="noopener" href="https://discord.gg/KRDQBUgaAN" data-umami-event="discord-mogugi-report">Discord</a> 回報。</p>',
    '<p><b>OAuth 驗證：</b>第一次開啟會提示需要 Discord 驗證（<a rel="noopener" href="https://zh.wikipedia.org/zh-tw/%E9%96%8B%E6%94%BE%E6%8E%88%E6%AC%8A">什麼是 OAuth？</a>）以啟用，需加入 <a rel="noopener" href="https://discord.gg/KRDQBUgaAN" data-umami-event="discord-mogugi-oauth">魔古工坊 Discord 群組</a>以完成。啟用的效期是 30 天，到期後 mogugi 會請你再用 Discord 登入一次。</p>',
    '加入 Discord 群組',
    'https://npcap.com/#download',
    '下載上面的 exe 並執行。',
    '之後每 30 天重新登入一次。',
    '開遊戲、進副本，打完就能在戰鬥分頁看結果。',
    '<h3>傷害統計</h3>', '<h3>戰鬥紀錄</h3>', '<h3>角色與裝備</h3>', '<h3>物品索引</h3>', '<img src="/_shared/mogugi/shots/gear.webp"', '<h3>遊戲內 Overlay <span class="pill dev">測試中</span></h3>',
    '<img src="/_shared/mogugi/shots/battle.webp"', '<img src="/_shared/mogugi/shots/log.webp"',
    '<img src="/_shared/mogugi/shots/items.webp"', '<img src="/_shared/mogugi/shots/overlay.webp"',
    '<script type="module" src="/_shared/mogugi/page.js"></script>',
    '<link rel="stylesheet" href="/_shared/mogugi/mogugi.css">',
  ]) assert.ok(html.includes(text), `mogugi: ${text}`);
  assert.ok(!html.includes('Windows 桌面程式'));
  assert.ok(!html.includes('data-shot'), 'no placeholder drawings left');
  assert.ok(!html.includes('shot-hero') && !html.includes('<figure'), 'no hero screenshot');
  assert.ok(!html.includes('能做什麼'));
  const order = ['id="dl"', '<h2 class="section-title">目前功能</h2>', '<b>免費軟體：</b>', '開始使用', '更新紀錄'].map((t) => html.indexOf(t));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), `section order ${order}`);
  const shots = [...html.matchAll(/<a class="zoom" href="([^"]+)"[^>]*>\s*<img src="([^"]+)"/g)];
  assert.equal(shots.length, 5, 'every feature screenshot opens full size');
  assert.ok(html.includes('<div class="features" id="features">'), 'showcase hook');
  assert.equal([...html.matchAll(/<div class="card feat" id="feat-[a-z]+">/g)].length, 5, 'each feature has an id');
  for (const [, href, src] of shots) assert.equal(href, src);
  assert.ok(!html.includes('示意圖'), 'real screenshots are not labelled 示意圖');
  for (const m of html.matchAll(/<img [^>]*>/g)) {
    assert.match(m[0], / alt="[^"]+"/, m[0]);
    assert.match(m[0], / width="\d+" height="\d+"/, m[0]);
  }
  for (const id of ['dl', 'notes']) {
    const m = new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</div>`).exec(html);
    assert.ok(m && m[1].includes('暫時讀不到版本資料') && m[1].includes('https://github.com/irusan-fanclub/mogugi/releases'), `#${id} fallback`);
  }
});

test('home links the mogugi card to the release page and shows its version from JS', () => {
  const home = pages.find((p) => p.path === '/').html;
  assert.ok(home.includes('<a class="card tool" href="/mogugi/">'));
  assert.ok(!home.includes('href="https://github.com/irusan-fanclub/mogugi/releases"'));
  assert.ok(home.includes('data-mogugi-ver hidden'));
  assert.ok(home.includes('<script type="module" src="/_shared/mogugi/home.js"></script>'));
});

test('mabilat page content is in the HTML', () => {
  const html = pages.find((p) => p.path === '/mabilat/').html;
  assert.match(html, /<title>mabilat 即時延遲‧魔古工坊<\/title>/);
  assert.ok(html.includes('<em-nav current="mabilat">'));
  assert.ok(html.includes('<main class="wide">'));
  for (const text of [
    'mabilat 即時延遲',
    '瑪奇台服各頻道的網路品質估算。量測主機 ISP 為中華電信，物理位置在新竹。數據可能因電信業者以及地理位置有偏差，僅供參考。',
    '<h2>頻道分數</h2>', '<h2 id="heat-title">分數熱度圖</h2>', '表格檢視',
    '<link rel="stylesheet" href="/_shared/mabilat/mabilat.css">',
    '<script type="module" src="/_shared/mabilat/page.js"></script>',
  ]) assert.ok(html.includes(text), `mabilat: ${text}`);
  assert.doesNotMatch(html, /id="score-summary"|近 60 分鐘分數/);
  assert.doesNotMatch(html, /各指標仍在測試中|大字是近 60 分鐘的分數/);
  // 目前沒有公告：標題下面不放 notice
  assert.doesNotMatch(html, /<div class="notice"/);
  // 公告記錄：預設收起，最新在上，舊公告都留著
  assert.match(html, /<section class="card" id="notice-log">\s*<details class="fold">\s*<summary><h2>公告記錄<\/h2>/);
  const log = html.slice(html.indexOf('id="notice-log"'), html.indexOf('</section>', html.indexOf('id="notice-log"')));
  const order = ['11/15：', '11/13 18:00~20:00 準備去當流亡者', '修正 11/09~10 主機資源不夠量測失真問題'].map((x) => log.indexOf(x));
  assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], 'notice log newest first');
  assert.doesNotMatch(html, /<span class="badge">測試中<\/span>/);
  // 頻道分數與熱度圖預設展開；表格、對照組、說明預設收起
  for (const h of ['頻道分數', '分數熱度圖']) {
    assert.match(html, new RegExp(String.raw`<details class="fold" open>\s*<summary><h2[^>]*>${h}`), `${h} starts open`);
  }
  for (const h of ['表格檢視', '對照組', '取樣與分數說明']) {
    assert.match(html, new RegExp(String.raw`<details class="fold">\s*<summary><h2[^>]*>${h}`), `${h} starts folded`);
  }
  // 一張熱度圖，指標與時間範圍在它的標題列；數值切換在頻道分數的標題列；最上面只剩伺服器
  for (const id of ['heat-score', 'heat95', 'legend-score', 'legend95', 'p95-title', 'heat-unit']) assert.doesNotMatch(html, new RegExp(`id="${id}"`), id);
  const summaryOf = (title) => html.slice(html.indexOf(title), html.indexOf('</summary>', html.indexOf(title)));
  assert.ok(summaryOf('分數熱度圖</h2>').includes('id="f-metric"') && summaryOf('分數熱度圖</h2>').includes('id="f-window"'), 'heatmap controls in its title row');
  assert.ok(summaryOf('頻道分數</h2>').includes('id="f-stat"') && summaryOf('頻道分數</h2>').includes('id="stat-ctl"'), 'stat toggle in the score title row');
  const filters = html.slice(html.indexOf('<div class="filters">'), html.indexOf('<section'));
  assert.ok(filters.includes('id="f-server"') && !filters.includes('id="f-window"'), 'top filters: server only');
  assert.ok(html.indexOf('id="tiles"') < html.indexOf('id="heat"') && html.indexOf('id="heat"') < html.indexOf('id="table"') &&
    html.indexOf('id="table"') < html.indexOf('id="control-card"') && html.indexOf('id="control-card"') < html.indexOf('id="about"'), 'card order');
  assert.doesNotMatch(html, /上方所選時間範圍/);
  assert.ok(html.includes('取樣與分數說明'));
  assert.match(html, /id="score-explain"/);
  assert.ok(html.includes('每 0.5 秒'));
  for (const id of ['timeline', 'tl-chart', 'peaks', 'events']) assert.doesNotMatch(html, new RegExp(`id="${id}"`));
  assert.doesNotMatch(html, /爆PING 時間軸|爆PING 紀錄|連線事件/);
  assert.ok(html.includes('<noscript>'), 'says it needs JS');
});

test('drops page content is in the HTML', () => {
  const html = pages.find((p) => p.path === '/drops/').html;
  const desc = '瑪奇台服的副本、轉蛋、製作等全服上廣紀錄，由 mogugi 使用者回報。';
  for (const text of [
    '<title>出貨紀錄‧魔古工坊</title>',
    '<em-nav current="drops">',
    `<meta name="description" content="${desc}">`,
    `<meta property="og:description" content="${desc}">`,
    '<meta property="og:title" content="出貨紀錄‧魔古工坊">',
    '<h1>出貨紀錄</h1>',
    '<p class="lead">瑪奇台服的副本、轉蛋、製作等全服上廣，由開啟「貢獻資料」的 mogugi 使用者回報。</p>',
    '<link rel="stylesheet" href="/_shared/drops/drops.css">',
    '<script type="module" src="/_shared/drops/page.js"></script>',
    '<a data-v="feed" href="#feed">近期</a>', '<a data-v="stats" href="#stats">統計</a>',
    '<a data-v="howto" href="#howto">如何貢獻</a>', '<section id="howto-page" class="howto card" hidden>',
    '<div id="contrib" class="contrib"',
    '/_shared/drops/contribute-tab.jpg', '/_shared/drops/contribute-switch.png',
  ]) assert.ok(html.includes(text), `drops: ${text}`);
  assert.ok(!html.includes('公告'), 'drops: says 上廣, never 公告');
  assert.ok(html.includes('<noscript>'), 'says it needs JS');
});

test('drops page JS and CSS never say 公告 and the page script uses the model', () => {
  for (const f of ['page.js', 'model.js', 'drops.css']) {
    const src = readFileSync(join(PUBLIC, '_shared', 'drops', f), 'utf8');
    assert.ok(!src.includes('公告'), `${f}: no 公告`);
  }
  const page = readFileSync(join(PUBLIC, '_shared', 'drops', 'page.js'), 'utf8');
  assert.match(page, /from '\.\/model\.js'/);
});

// A browser that once got an API reply with Cloudflare's 4 h max-age kept showing it; the page
// must always ask the network (the edge cache still answers, so D1 sees no extra reads).
test('drops page fetches bypass the browser HTTP cache', () => {
  const page = readFileSync(join(PUBLIC, '_shared', 'drops', 'page.js'), 'utf8');
  const fetches = page.match(/fetch\([^)]*\)/g) ?? [];
  assert.ok(fetches.length > 0, 'page fetches something');
  for (const f of fetches) assert.match(f, /cache: 'no-cache'/, f);
});

test('drops is listed: in the nav, linked from home, indexable', () => {
  assert.ok(NAV_ITEMS.some((i) => i.id === 'drops' && i.href === '/drops/'), 'nav item');
  assert.ok(pages.find((p) => p.path === '/').html.includes('<a class="card tool" href="/drops/">'), 'home card');
  assert.ok(!pages.find((p) => p.path === '/drops/').html.includes('noindex'), 'no robots meta');
  assert.ok(!existsSync(join(PUBLIC, '_headers')) || !readFileSync(join(PUBLIC, '_headers'), 'utf8').includes('noindex'), 'no noindex header');
});

test('routeProblems rejects a wildcard under /mabilat/', () => {
  const pg = ['/', '/doll/', '/mabilat/', '/mogugi/'];
  const base = [`${HOST}/`, `${HOST}/doll`, `${HOST}/doll/`, `${HOST}/mabilat`, `${HOST}/mabilat/`, `${HOST}/mogugi`, `${HOST}/mogugi/`, `${HOST}/_shared/*`, `${HOST}/api/drops/*`];
  assert.deepEqual(routeProblems(base, pg), []);
  assert.ok(routeProblems([...base, `${HOST}/mabilat/*`], pg).length > 0);
});

test('routeProblems rejects a wildcard under /mogugi/', () => {
  const pagesWithMogugi = ['/', '/doll/', '/mogugi/'];
  const base = [`${HOST}/`, `${HOST}/doll`, `${HOST}/doll/`, `${HOST}/mogugi`, `${HOST}/mogugi/`, `${HOST}/_shared/*`, `${HOST}/api/drops/*`];
  assert.deepEqual(routeProblems(base, pagesWithMogugi), []);
  assert.ok(routeProblems([...base, `${HOST}/mogugi/*`], pagesWithMogugi).length > 0);
});

test('routeProblems accepts exactly the expected route set', () => {
  const ok = [`${HOST}/`, `${HOST}/doll`, `${HOST}/doll/`, `${HOST}/_shared/*`, `${HOST}/api/drops/*`].map((pattern) => ({ pattern, zone_name: 'elden-mogu.com' }));
  assert.deepEqual(routeProblems(ok, ['/', '/doll/']), []);
});

test('routeProblems rejects custom domains, extra paths and missing ones', () => {
  const base = [`${HOST}/`, `${HOST}/doll`, `${HOST}/doll/`, `${HOST}/_shared/*`, `${HOST}/api/drops/*`];
  assert.ok(routeProblems([...base, { pattern: HOST, custom_domain: true }], ['/', '/doll/']).length > 0);
  assert.ok(routeProblems([...base, `${HOST}/health`], ['/', '/doll/']).length > 0);
  assert.ok(routeProblems([...base, `${HOST}/*`], ['/', '/doll/']).length > 0);
  assert.ok(routeProblems(base.filter((r) => r !== `${HOST}/doll`), ['/', '/doll/']).length > 0);
  assert.ok(routeProblems(base.filter((r) => r !== `${HOST}/_shared/*`), ['/', '/doll/']).length > 0);
});

test('/drops/ is owned as a prefix so links with a query (?fbclid=…) reach the Worker', () => {
  const base = [`${HOST}/`, `${HOST}/_shared/*`, `${HOST}/api/drops/*`];
  assert.deepEqual(routeProblems([...base, `${HOST}/drops*`], ['/', '/drops/']), []);
  assert.ok(routeProblems([...base, `${HOST}/drops`, `${HOST}/drops/`], ['/', '/drops/']).length > 0, 'exact routes miss ?query');
  assert.ok(routeProblems([...base, `${HOST}/doll*`], ['/', '/doll/']).length > 0, 'other pages stay exact');
});

test('wrangler routes are exactly the pages plus /_shared/* and /api/drops/*', () => {
  const routes = readRoutes();
  assert.deepEqual(routeProblems(routes, pages.map((p) => p.path)), []);
  assert.ok(routes.some((r) => r.pattern === `${HOST}/api/drops/*`));
});

const CSS = readFileSync(join(PUBLIC, '_shared', 'site.css'), 'utf8');
function rule(selector) {
  const start = CSS.search(new RegExp('(^|\\n)' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{'));
  if (start < 0) return '';
  return CSS.slice(CSS.indexOf('{', start) + 1, CSS.indexOf('}', start));
}

test('main bottom padding includes the iPhone home-indicator inset', () => {
  assert.match(rule('main'), /padding-bottom:\s*calc\(104px \+ env\(safe-area-inset-bottom\)\)/);
});

test('rail and main respect left/right safe-area insets (landscape notch)', () => {
  assert.match(rule('.rail'), /padding-left:\s*calc\(10px \+ env\(safe-area-inset-left\)\)/);
  assert.match(rule('main'), /safe-area-inset-left/);
  assert.match(rule('main'), /safe-area-inset-right/);
});

test('the hidden attribute wins over component display rules', () => {
  assert.match(CSS, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
});

test('dev proxy notes match the /api/mabilat/ path, which needs no --base-path', () => {
  const src = readFileSync(join(ROOT, 'tools', 'dev-server.mjs'), 'utf8');
  assert.match(src, /\/api\/mabilat\/\* to MABILAT_API/);
  assert.doesNotMatch(src, /--base-path/);
});

test('mabilat page has the control card and split sampling notes', () => {
  const html = pages.find((p) => p.path === '/mabilat/').html;
  assert.ok(html.includes('id="control-card"') && html.includes('id="control-tiles"'), 'control card');
  assert.ok(html.indexOf('id="table"') < html.indexOf('id="control-card"'), 'below the table');
  assert.ok(html.includes('<h3>遊戲頻道測量方式</h3>') && html.includes('<h3>對照組測量方式</h3>'), 'two sampling sections');
  assert.ok(!html.includes('取樣方式</h3>'), 'old headings gone');
  for (const ip of ['192.168.0.1', '168.95.98.254', '210.242.214.241', '150.116.62.94', '210.208.88.73', '210.208.88.77', '112.121.93.113', '112.121.93.117', '210.208.87.70', '168.95.1.1', '1.1.1.1']) assert.ok(html.includes(ip), ip);
  assert.ok(html.includes('最小：') && html.includes('p99'), 'min and p99 explained');
  assert.ok(!html.includes('分數用和頻道同一套公式'), 'control has no score any more');
  assert.ok(!html.includes('機房') && !html.includes('防火牆'), 'no DC or firewall wording');
});

const UMAMI_SCRIPT = '<script defer src="https://umami.elden-mogu.com/mw.js" ' +
  'data-website-id="dde7c09f-294c-42ea-9734-59b5b7cd555f" data-domains="mabinogi.elden-mogu.com"></script>';

test('every page loads the Umami tracker once, in <head>, only counting the real host', () => {
  for (const { path, html } of pages) {
    const at = html.indexOf(UMAMI_SCRIPT);
    assert.ok(at > 0 && at < html.indexOf('</head>'), `${path}: Umami script in <head>`);
    assert.equal(html.split('umami.elden-mogu.com/mw.js').length, 2, `${path}: loaded once`);
  }
});

test('every Discord link in the HTML has its own Umami event name', () => {
  const names = [];
  for (const { path, html } of pages) {
    for (const m of html.matchAll(/<a [^>]*href="https:\/\/discord\.gg\/[^"]*"[^>]*>/g)) {
      const ev = / data-umami-event="(discord-[a-z-]+)"/.exec(m[0]);
      assert.ok(ev, `${path}: Discord link without data-umami-event: ${m[0]}`);
      assert.notEqual(ev[1], 'discord-nav', `${path}: discord-nav is reserved for the nav`);
      names.push(ev[1]);
    }
  }
  assert.deepEqual(names.slice().sort(), [
    'discord-doll', 'discord-home', 'discord-mogugi',
    'discord-mogugi-oauth', 'discord-mogugi-report', 'discord-mogugi-steps',
  ]);
});

test('collapsing the rail gives its space to the page', () => {
  assert.match(rule('.mw-nav-ready body'), /grid-template-columns:\s*var\(--rail\) minmax\(0, 1fr\)/);
  assert.match(CSS, /:root \{ --rail: 208px; \}/);
  assert.match(CSS, /:root\.mw-collapsed \{ --rail: 60px; \}/);
  assert.doesNotMatch(CSS, /--rail-space/, 'no separate reserved column');
});
