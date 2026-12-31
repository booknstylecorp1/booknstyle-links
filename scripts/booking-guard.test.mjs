// Tests for booking-guard.mjs and the banner rules. Run from the links site:
//   node --test scripts/booking-guard.test.mjs
// scripts/ is never published.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bookingProblems, scriptProblems, paymentProblems, pageProblems, bannerProblems, bannerRules, BANNER_WORDS,
} from './booking-guard.mjs';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFile(path.join(SITE_DIR, f), 'utf8');

const UA = {
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  chromeIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.0.0 Mobile/15E148 Safari/604.1',
  instagramIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0.0 (iPhone17,1; iOS 26_1; en_US)',
  tiktokIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_42.0.0 BytedanceWebview/d8a21c6',
  facebookIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/500.0.0.0]',
  ipadDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0 Android',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
};

test('the site follows every booking rule', async () => {
  assert.deepEqual(await bookingProblems(SITE_DIR), []);
});

test('the banner shows per browser (decision 3)', async () => {
  const { bannerKind } = bannerRules(await read('index.html'));
  assert.equal(bannerKind(UA.safariIphone, 5), 'none', 'Safari on iPhone has Apple\'s own banner');
  assert.equal(bannerKind(UA.ipadDesktopMode, 5), 'none', 'Safari on iPad');
  assert.equal(bannerKind(UA.chromeIphone, 5), 'ios-browser');
  assert.equal(bannerKind(UA.instagramIphone, 5), 'ios-in-app');
  assert.equal(bannerKind(UA.tiktokIphone, 5), 'ios-in-app');
  assert.equal(bannerKind(UA.facebookIphone, 5), 'ios-in-app');
  assert.equal(bannerKind(UA.chromeAndroid, 5), 'android-browser');
  assert.equal(bannerKind(UA.instagramAndroid, 5), 'android-in-app');
  assert.equal(bannerKind(UA.macChrome, 0), 'none', 'computers get the store badges');
  assert.equal(bannerKind(UA.windows, 0), 'none');
});

test('"Continue here" hides the banner for 30 days; "Download the app" for the visit', async () => {
  const { bannerHidden, BANNER_HIDE_MS } = bannerRules(await read('index.html'));
  const day = 24 * 3600 * 1000;
  const now = Date.UTC(2026, 11, 4);
  assert.equal(BANNER_HIDE_MS, 30 * day);
  assert.equal(bannerHidden(now, 0, null), false);
  assert.equal(bannerHidden(now, now - day, null), true);
  assert.equal(bannerHidden(now, now - 29 * day, null), true);
  assert.equal(bannerHidden(now, now - 30 * day, null), false);
  assert.equal(bannerHidden(now, 0, '1'), true);
});

test('the banner words are the owner\'s option 1, exactly', async () => {
  const html = await read('index.html');
  assert.deepEqual(bannerProblems(html), []);
  assert.deepEqual(bannerProblems(html.replace(BANNER_WORDS.line, 'Your details saved.')), ['the banner line is not the chosen words']);
  assert.ok(bannerProblems(html.replace('<em>better</em>', 'better')).includes('the banner title is not the chosen words'));
});

test('catches HTML from text, the app\'s payment functions and long dashes', () => {
  assert.deepEqual(scriptProblems('x.js', 'n.textContent = s;'), []);
  assert.deepEqual(scriptProblems('x.js', 'n.innerHTML = s;'), ['x.js uses innerHTML']);
  assert.deepEqual(scriptProblems('x.js', "el.insertAdjacentHTML('beforeend', s)"), ['x.js uses insertAdjacentHTML']);
  assert.deepEqual(scriptProblems('x.js', "fn('stripe-create-payment-intent')"), ['x.js calls stripe-create-payment-intent']);
  assert.deepEqual(scriptProblems('x.js', "fn('confirm-booking')"), ['x.js calls confirm-booking']);
  assert.deepEqual(scriptProblems('x.js', "stripe.confirmPayment({})"), ['x.js calls confirmPayment(']);
  assert.deepEqual(scriptProblems('x.js', "t('Book — now')"), ['x.js has a long dash']);
  assert.deepEqual(scriptProblems('x.js', "a.href = '/pro/';"), ['x.js links to a plan page']);
});

test('catches a card field that could show wallets or more than cards', () => {
  const good = "var S='https://js.stripe.com/v3/'; x({ paymentMethodTypes: ['card'] }); y({ wallets: { applePay: 'never', googlePay: 'never' } }); o.captureMethod = 'automatic';";
  assert.deepEqual(paymentProblems(good), []);
  assert.deepEqual(paymentProblems(good.replace("'automatic'", "'manual'")), ['the card field is not set to take the payment right away']);
  assert.deepEqual(paymentProblems(good.replace("o.captureMethod = 'automatic';", '')), ['the card field is not set to take the payment right away']);
  assert.ok(paymentProblems(good.replace("applePay: 'never'", "applePay: 'auto'")).includes('the card field can show a wallet'));
  assert.ok(paymentProblems(good.replace("['card']", "['card', 'link']")).includes('the card field is not cards only'));
});

test('catches a weaker Content-Security-Policy', async () => {
  const html = await read('index.html');
  assert.deepEqual(pageProblems('index.html', html), []);
  const weak = html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
  assert.ok(pageProblems('index.html', weak).includes("index.html: script-src allows 'unsafe-inline'"));
  const dyn = html.replace("script-src 'self'", "script-src 'self' 'strict-dynamic'");
  assert.ok(pageProblems('index.html', dyn).includes("index.html: script-src allows 'strict-dynamic'"));
  const other = html.replace("script-src 'self'", "script-src 'self' https://cdn.example.com");
  assert.ok(pageProblems('index.html', other).includes('index.html: script-src allows https://cdn.example.com'));
  assert.ok(pageProblems('p.html', '<html><body>x</body></html>').includes('p.html has no Content-Security-Policy'));
  const handler = html.replace('<main>', '<main onclick="x()">');
  assert.ok(pageProblems('index.html', handler).includes('index.html has an inline event handler'));
});
