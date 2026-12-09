// The @name link /@<handle> (owner, Dec 8 2026): the booking page reads it with the
// same pattern as scripts/short-links.mjs, the generator writes @<handle>.html,
// and the "Open in the app" link is built as text on a phone that came by /@.
//   node --test scripts/short-links.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHORT_PATH, canonicalPath, shortPagePath, shortPathHandle } from './short-links.mjs';

const ROOT = new URL('../', import.meta.url);
const page = readFileSync(new URL('index.html', ROOT), 'utf8');
const notFound = readFileSync(new URL('404.html', ROOT), 'utf8');
const generate = readFileSync(new URL('scripts/generate.mjs', ROOT), 'utf8');

test('the page and the helper read /@ addresses with the same pattern', () => {
  assert.ok(page.includes(`var SHORT_PATH = ${SHORT_PATH.toString()};`), 'index.html carries SHORT_PATH as written in short-links.mjs');
  assert.equal(page, notFound, 'index.html and 404.html stay identical');
});

test('accepts /@ addresses of a real handle', () => {
  for (const [p, h] of [['/@amara-styles', 'amara-styles'], ['/%40amara-styles', 'amara-styles'], ['/@Amara-Styles/', 'amara-styles']]) {
    assert.equal(shortPathHandle(p), h, p);
  }
});

test('rejects what is not a handle', () => {
  for (const p of ['/@a', '/@bad_name', '/@x/y', '/book/amara', '/@', '/@-amara', '/@%E0%A4%A']) {
    assert.equal(shortPathHandle(p), null, p);
  }
});

test('the generator writes @<handle>.html beside every /book/ page', () => {
  assert.equal(shortPagePath('amara-styles'), '@amara-styles.html');
  assert.equal(shortPagePath('Bad_Name'), null);
  assert.equal(shortPagePath('../etc'), null);
  for (const call of ['writeShort(handle, proPage(', 'writeShort(handle, shopPage(', 'writeShort(handle, notFoundPage(',
    'writeShort(oldHandle, notFoundPage(', 'writeShort(oldHandle, redirectPage(card))']) {
    assert.ok(generate.includes(call), call);
  }
  assert.ok(generate.includes("fs.writeFile(path.join(OUT, '.nojekyll'), '')"), 'the built site keeps .nojekyll');
});

test('Open in the app: text only, the right address per phone, only by /@', () => {
  const fn = page.slice(page.indexOf('var FRIEND_CODE ='), page.indexOf('function atNameLine('));
  assert.ok(fn.includes("if (!viaShort || !(isIOS || isAndroid) || !HANDLE_PATTERN.test(handle)) return;"));
  assert.ok(fn.includes("'booknstyle://book/' + handle + q"));
  assert.ok(fn.includes("'intent://book/' + handle + q + '#Intent;scheme=booknstyle;package=com.booknstyle.app;S.browser_fallback_url='"));
  assert.ok(fn.includes("encodeURIComponent('https://app.booknstyle.com/book/' + handle + q)"), 'the fallback keeps the friend code');
  assert.ok(fn.includes("a.textContent = isAndroid ? 'Open in the app' : 'Have the app? Open it';"));
  assert.ok(!/innerHTML/.test(fn), 'never as HTML');
  assert.ok(!/[\u2013\u2014]/.test(fn), 'no long dashes');
});

test('the @name address is canonical; the app banner keeps the /book/ address every app opens', () => {
  assert.equal(canonicalPath('akeemkelley'), '/@akeemkelley');
  const tags = (fn) => generate.slice(generate.indexOf(`function ${fn}(`), generate.indexOf('`;\n}', generate.indexOf(`function ${fn}(`)));
  for (const fn of ['proTags', 'shopTags']) {
    const t = tags(fn);
    assert.ok(t.includes('const url = `${SITE}${canonicalPath('), fn);
    assert.ok(t.includes('<link rel="canonical" href="${url}">') && t.includes('<meta property="og:url" content="${url}">'), fn);
    assert.ok(t.includes('app-argument=${appUrl}') && t.includes('const appUrl = `${SITE}/book/'), fn);
  }
  assert.ok(generate.includes('function redirectPage(card, target = canonicalPath(card.handle))'), 'old names go on to /@<current>');
});

test('the @name shows under the name on a pro\'s and a shop\'s page, as text', () => {
  assert.ok(page.includes('<h1 id="pro-name"></h1>\n          <p class="at-name" id="pro-at" hidden></p>'));
  assert.ok(page.includes('<h1 id="shop-name"></h1>\n          <p class="at-name" id="shop-at" hidden></p>'));
  assert.ok(page.includes("atNameLine('pro-at', current);"));
  assert.ok(page.includes("atNameLine('shop-at', pro ? proCurrent : current);"));
  const fn = page.slice(page.indexOf('function atNameLine('), page.indexOf('function showPro('));
  assert.ok(fn.includes("if (!HANDLE_PATTERN.test(handle || '')) return;"));
  assert.ok(!/innerHTML/.test(fn), 'never as HTML');
  assert.ok(!/[\u2013\u2014]/.test(fn), 'no long dashes');
});

test('a friend code on an @name address goes along into the app, checked first', () => {
  const src = page.slice(page.indexOf('var FRIEND_CODE ='), page.indexOf('function openInApp('));
  const ctx = { location: { search: '' }, URLSearchParams };
  const friendQuery = new Function('location', 'URLSearchParams', `${src}; return friendQuery;`)(ctx.location, URLSearchParams);
  for (const [search, want] of [['?f=bns-7k2q9', '?f=BNS-7K2Q9'], ['?f=BNS7K2Q9&x=1', '?f=BNS-7K2Q9'], ['', ''], ['?f=evil%22%3E', ''], ['?f=BNS-7K2Q9%23x', '']]) {
    ctx.location.search = search;
    assert.equal(friendQuery(), want, search);
  }
  assert.ok(page.includes("(viaShort ? '/@' : '/book/') + current + location.search + location.hash"), 'an old name keeps ?f= in the address bar');
  assert.ok(page.includes("history.replaceState(null, '', want + location.search + location.hash)"));
});
