import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAV_ITEMS, navModel, readCollapsed, DISCORD_URL, THEME_LABEL, COLLAPSE_KEY, itemsHtml, discordItem, BRAND_LOGO } from '../public/_shared/nav.js';
import { fakeStorage, throwingStorage } from './helpers.mjs';

test('navModel marks only the current item', () => {
  const m = navModel('doll');
  assert.deepEqual(m.filter((i) => i.current).map((i) => i.id), ['doll']);
  assert.equal(m.length, 6);
});

test('navModel with unknown id marks nothing', () => {
  assert.equal(navModel('nope').some((i) => i.current), false);
});

test('navModel normalises flags to booleans', () => {
  const home = navModel('home').find((i) => i.id === 'home');
  assert.equal(home.external, false);
  assert.equal(home.dev, false);
});

test('links: mogugi to its release page, mabilat to existing page', () => {
  const by = Object.fromEntries(NAV_ITEMS.map((i) => [i.id, i]));
  assert.deepEqual(NAV_ITEMS.map((i) => i.id), ['home', 'mogugi', 'mabilat', 'drops', 'gpupu', 'doll']);
  assert.equal(by.home.href, '/');
  assert.equal(by.mogugi.href, '/mogugi/');
  assert.ok(!by.mogugi.external);
  assert.equal(by.mabilat.href, '/mabilat/');
  assert.equal(by.drops.href, '/drops/');
  assert.equal(by.drops.name, '出貨紀錄');
  assert.ok(!by.drops.dev);
  assert.equal(by.gpupu.href, '/gpupu/');
  assert.equal(by.gpupu.dev, true);
  assert.equal(by.gpupu.name, '配裝模擬');
  assert.equal(by.doll.href, '/doll/');
  assert.equal(by.doll.dev, true);
  assert.equal(by.doll.name, '人偶計算機');
});

test('readCollapsed', () => {
  assert.equal(COLLAPSE_KEY, 'mw-nav-collapsed');
  assert.equal(readCollapsed(fakeStorage({ 'mw-nav-collapsed': '1' })), true);
  assert.equal(readCollapsed(fakeStorage({ 'mw-nav-collapsed': '0' })), false);
  assert.equal(readCollapsed(fakeStorage({})), false);
  assert.equal(readCollapsed(throwingStorage()), false);
});

test('constants', () => {
  assert.equal(DISCORD_URL, 'https://discord.gg/KRDQBUgaAN');
  assert.deepEqual(THEME_LABEL, { auto: '主題：自動', light: '主題：淺色', dark: '主題：深色' });
});

test('every nav link has an accessible name even when labels are hidden', () => {
  const html = itemsHtml(navModel('home')) + discordItem();
  const links = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
  assert.equal(links.length, 7);
  for (const a of links) assert.match(a, /aria-label="[^"]+"/, a);
  assert.match(html, /aria-label="mogugi"/);
  assert.ok(!html.includes('外部連結'));
});

test('brand logo is the 蘑菇雞 image', () => {
  assert.match(BRAND_LOGO, /<img src="\/_shared\/img\/mogu-chicken-64\.png" alt="" width="34" height="34">/);
});

test('nav Discord link is tracked as discord-nav with the page it was clicked on', () => {
  const a = discordItem('mogugi');
  assert.match(a, /^<a [^>]*href="https:\/\/discord\.gg\/KRDQBUgaAN"/);
  assert.match(a, / data-umami-event="discord-nav"/);
  assert.match(a, / data-umami-event-page="mogugi"/);
  assert.match(discordItem(), / data-umami-event-page="unknown"/);
});
