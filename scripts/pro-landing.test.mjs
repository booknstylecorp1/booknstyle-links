// The page ads for pros land on (/get/pro/) and the way there from /get/.
// Runs each page's own script against a pretend browser.
//   node --test scripts/pro-landing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const get = read('get/index.html');
const page = read('get/pro/index.html');
const script = (html) => html.match(/<script>([\s\S]*?)<\/script>/)[1];

const UA = {
  tiktokIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 musical_ly_40.1.0 BytedanceWebview/d8a21c6',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 385.0.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15',
};
function run(html, search, ua, touch = 0) {
  const els = {};
  const el = (id) => (els[id] ??= { id, className: '', style: {}, insertBefore() {}, setAttribute() {}, addEventListener() {}, play() {}, pause() {} });
  let to = null;
  const win = { addEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {} }) };
  const ctx = {
    window: win, matchMedia: win.matchMedia, setTimeout() {},
    document: { getElementById: el, createElement: () => ({}), addEventListener() {}, documentElement: { className: '' }, readyState: 'loading' },
    navigator: { userAgent: ua, maxTouchPoints: touch },
    location: { search, replace(u) { to = u; } },
    encodeURIComponent, String,
  };
  vm.runInNewContext(script(html), ctx);
  return { to, els };
}

test('/get/: an ad for pros opens /get/pro/ with its whole address kept', () => {
  for (const c of ['tt-pro-ny', 'ig-pro-ny', 'pro', 'fb-pro']) {
    assert.equal(run(get, `?c=${c}&ttclid=x`, UA.tiktokIos, 5).to, `/get/pro/?c=${c}&ttclid=x`);
    assert.equal(run(get, `?c=${c}`, UA.instagramAndroid, 5).to, `/get/pro/?c=${c}`);
  }
});
test('/get/: client ads, the postcards and look-alike words still go straight to the store', () => {
  assert.equal(run(get, '', UA.tiktokIos, 5).to, 'https://apps.apple.com/app/id6813224710');
  assert.equal(run(get, '', UA.instagramAndroid, 5).to, 'https://play.google.com/store/apps/details?id=com.booknstyle.app');
  // On a computer: the page for clients and pros, with the QR code. The ad's name stays on it.
  assert.equal(run(get, '', UA.mac).to, 'https://booknstyle.com/waitlist/?utm_source=get_link');
  assert.equal(run(get, '?c=ig-client-ny', UA.mac).to, 'https://booknstyle.com/waitlist/?utm_source=get_link&utm_campaign=ig-client-ny');
  assert.equal(run(get, '?c=ig-client-ny', UA.mac).els.join.href, 'https://booknstyle.com/waitlist/?utm_source=get_link&utm_campaign=ig-client-ny');
  assert.equal(run(get, '?c=<b>', UA.mac).to, 'https://booknstyle.com/waitlist/?utm_source=get_link');
  assert.equal(run(get, '?c=tt-pro-ny', UA.mac).to, '/get/pro/?c=tt-pro-ny');
  assert.equal(run(get, '', UA.mac, 5).to, 'https://apps.apple.com/app/id6813224710'); // an iPad says Macintosh
  for (const c of ['ig-client-ny', 'promo-ny', 'web-qr']) {
    assert.equal(run(get, `?c=${c}`, UA.tiktokIos, 5).to, `https://apps.apple.com/app/id6813224710?pt=129472783&ct=${c}&mt=8`);
  }
});
test('/get/pro/: the button carries the ad name to the right store', () => {
  assert.equal(run(page, '?c=tt-pro-ny', UA.tiktokIos, 5).els.go.href, 'https://apps.apple.com/app/id6813224710?pt=129472783&ct=tt-pro-ny&mt=8');
  const a = run(page, '?utm=1&c=ig-pro-ny', UA.instagramAndroid, 5).els;
  assert.equal(new URL(a.go.href).searchParams.get('referrer'), 'utm_source=ig&utm_medium=paid&utm_campaign=ig-pro-ny');
  assert.equal(a.under.textContent, 'Opens Google Play.');
  assert.equal(run(page, '?c=ig-pro-ny', UA.mac, 5).els.go.href, 'https://apps.apple.com/app/id6813224710?pt=129472783&ct=ig-pro-ny&mt=8');
  for (const bad of ['', '?c=', '?c=<b>', '?c=A%20B']) assert.equal(run(page, bad, UA.tiktokIos, 5).els.go.href, 'https://apps.apple.com/app/id6813224710');
});
test('/get/pro/: same store links and campaign number as /get/', () => {
  for (const s of ["appStore: 'https://apps.apple.com/app/id6813224710'", "googlePlay: 'https://play.google.com/store/apps/details?id=com.booknstyle.app'", "var APPLE_PT = '129472783'"]) {
    assert.ok(get.includes(s) && page.includes(s), s);
  }
});
test('/get/pro/: one button, no price, no dash, opens in the same window', () => {
  const words = page.replace(/<!--[\s\S]*?-->|<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, '');
  assert.equal((words.match(/class="btn"/g) || []).length, 1);
  assert.doesNotMatch(words, /\$\d|target=|\u2013|\u2014|free trial|verified|vetted/i);
  assert.match(words, /No card needed/);
  assert.match(words, /you're\s+never charged/);
});
test('/get/pro/: who the offer is for and the plan after it are on the first screen, with the Terms', () => {
  const first = page.slice(page.indexOf('<h1>'), page.indexOf('<div class="film"'));
  assert.match(first, /Your first 30&nbsp;days are free\.<\/span> <span>No card needed\./);
  assert.match(first, /For new independent pros in the US, one free month per pro\. Then a Pro plan to keep taking bookings\. Standard card processing applies\. <a href="https:\/\/legal\.booknstyle\.com\/terms\/">Terms&nbsp;apply\.<\/a>/);
});

test('/get/pro/: a host that sends the film whole: fetched once, played from memory; a second failure keeps the still', async () => {
  for (const ok of [true, false]) {
    const heard = {}, fetched = [], made = [];
    const el = (id) => (els[id] ??= { id, className: 'x', style: {}, setAttribute() {}, addEventListener(n, f) { if (id === 'video') heard[n] = f; }, play() { return Promise.resolve(); }, pause() {} });
    const els = {};
    const win = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
    const api = { fetch: (u) => { fetched.push(u); return Promise.resolve({ ok, blob: async () => 'film' }); }, URL: { createObjectURL: (b) => { made.push(b); return 'blob:film'; } } };
    Object.assign(win, api);
    vm.runInNewContext(script(page), {
      window: win, matchMedia: win.matchMedia, setTimeout: (f) => f(), ...api,
      document: { getElementById: el, createElement: () => ({}), addEventListener() {}, documentElement: { className: '' }, readyState: 'complete' },
      navigator: { userAgent: UA.tiktokIos, maxTouchPoints: 5 }, location: { search: '' }, encodeURIComponent, String,
    });
    assert.equal(els.video.src, '/get/pro/chair.mp4');
    assert.deepEqual(fetched, [], 'nothing extra while the film plays');
    heard.error();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(fetched, ['/get/pro/chair.mp4']);
    assert.equal(els.video.src, ok ? 'blob:film' : '/get/pro/chair.mp4');
    if (ok) heard.error();
    assert.equal(fetched.length, 1);
    assert.equal(els.film.className, 'film');
    assert.equal(els.motion.hidden, true);
  }
  assert.match(page, /media-src 'self' blob:; connect-src 'self'/);
});
