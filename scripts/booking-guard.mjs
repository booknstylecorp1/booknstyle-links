// Rules for booking right on the web (web plan, phase 3). Run from the links site:
//   node --test scripts/booking-guard.test.mjs
// (also run by the workflow, so a page that breaks one is never published).
// scripts/ is never published.
//
// bookingProblems(siteDir) reads the booking files and returns a list of
// plain sentences, one for each rule broken; an empty list means all is well.

import fs from 'node:fs/promises';
import path from 'node:path';

export const BOOKING_FILES = [
  'assets/booking/booking.js',
  'assets/booking/pictures.js',
  'assets/booking/profile.js',
  'assets/booking/visit.js',
  'assets/booking/offer.js',
  'assets/booking/visit-config.js',
  'assets/booking/pay-return.js',
];
export const PAGES = ['index.html', '404.html', 'visit/index.html', 'pay-return/index.html'];

// The banner words the owner chose (option 1, Dec 4 2026; line and button Dec 30 2026), exactly.
export const BANNER_WORDS = {
  title: 'BookNStyle is even <em>better</em> in the app.',
  line: 'Message your pro, get reminders and rebook in a tap.',
  get: 'Download the app',
  stay: 'Continue here',
};

const LONG_DASHES = /[‒–—―⸺⸻]/;

export function cspOf(html) {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
  if (!m) return null;
  const out = {};
  for (const part of m[1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out[name] = values;
  }
  return out;
}

// The banner rules block of index.html, as a function to call.
export function bannerRules(html) {
  const start = html.indexOf('var IN_APP =');
  const end = html.indexOf('// ---- end of the banner rules');
  if (start < 0 || end < start) return null;
  const body = html.slice(start, end);
  return new Function(`${body}\nreturn { bannerKind, bannerHidden, BANNER_HIDE_MS };`)();
}

export function scriptProblems(name, js) {
  const problems = [];
  // Text only: nothing from the server or a visitor ever becomes HTML.
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    if (js.includes(bad)) problems.push(`${name} uses ${bad}`);
  }
  // The web never makes or confirms a payment itself: only the web server
  // functions do (web-booking-pay), so the app's payment functions stay app only.
  for (const bad of ['stripe-create-payment-intent', 'confirm-booking', 'confirmPayment(', 'confirmCardPayment(']) {
    if (js.includes(bad)) problems.push(`${name} calls ${bad}`);
  }
  if (LONG_DASHES.test(js)) problems.push(`${name} has a long dash`);
  // Never a link to the plan pages (Google Play rules; billing-guard checks HTML).
  if (/['"`](?:https:\/\/app\.booknstyle\.com)?(?:\.{0,2}\/)+(pro|shop-plan)(?:\/|['"`?#])/i.test(js)) problems.push(`${name} links to a plan page`);
  return problems;
}

export function paymentProblems(js) {
  const problems = [];
  if (!/paymentMethodTypes:\s*\['card'\]/.test(js)) problems.push('the card field is not cards only');
  if (!/applePay:\s*'never'/.test(js) || !/googlePay:\s*'never'/.test(js)) problems.push('the card field can show a wallet');
  if (/paymentMethodTypes:\s*\[[^\]]*(link|us_bank_account|cashapp|affirm|klarna)/.test(js)) problems.push('the card field allows more than cards');
  // The same value the server gives the payment; the money is never only held here.
  if (!/captureMethod = 'automatic'/.test(js) || /captureMethod\s*[:=]\s*['"]manual/.test(js)) problems.push('the card field is not set to take the payment right away');
  if (!/'https:\/\/js\.stripe\.com\/v3\/'/.test(js)) problems.push('Stripe.js is not loaded from js.stripe.com');
  return problems;
}

export function pageProblems(name, html) {
  const problems = [];
  const csp = cspOf(html);
  if (!csp) return [`${name} has no Content-Security-Policy`];
  const scripts = csp['script-src'] || [];
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'strict-dynamic'", '*', 'https:', 'data:', 'blob:']) {
    if (scripts.includes(bad)) problems.push(`${name}: script-src allows ${bad}`);
  }
  const allowed = new Set(["'self'", 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://challenges.cloudflare.com']);
  for (const s of scripts) {
    if (!allowed.has(s) && !/^'sha256-[A-Za-z0-9+/=]+'$/.test(s)) problems.push(`${name}: script-src allows ${s}`);
  }
  if ((csp['default-src'] || []).join(' ') !== "'none'") problems.push(`${name}: default-src is not 'none'`);
  const frames = csp['frame-src'] || [];
  for (const s of frames) {
    if (!/^https:\/\/(js\.stripe\.com|\*\.js\.stripe\.com|hooks\.stripe\.com|challenges\.cloudflare\.com)$/.test(s)) problems.push(`${name}: frame-src allows ${s}`);
  }
  // Inline scripts are allowed only by their hash (scripts/csp-hashes.mjs).
  if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, ''))) problems.push(`${name} has an inline event handler`);
  // Visible text and the scripts' words (HTML comments are never shown).
  const text = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  if (LONG_DASHES.test(text)) problems.push(`${name} has a long dash`);
  return problems;
}

export function bannerProblems(html) {
  const problems = [];
  if (!html.includes(`>${BANNER_WORDS.title}</h2>`)) problems.push('the banner title is not the chosen words');
  if (!html.includes(`>${BANNER_WORDS.line}</p>`)) problems.push('the banner line is not the chosen words');
  if (!html.includes(`>${BANNER_WORDS.get}</a>`)) problems.push('the banner button is not "Download the app"');
  if (!html.includes(`>${BANNER_WORDS.stay}</button>`)) problems.push('the banner close is not "Continue here"');
  if (!/prefers-reduced-motion: reduce\)\s*\{[^@]*\.bn/.test(html)) problems.push('the banner ignores Reduce Motion');
  if (!bannerRules(html)) problems.push('the banner rules block is missing');
  return problems;
}

export async function bookingProblems(siteDir) {
  const problems = [];
  const read = (f) => fs.readFile(path.join(siteDir, f), 'utf8');
  for (const f of BOOKING_FILES) problems.push(...scriptProblems(f, await read(f)));
  problems.push(...paymentProblems(await read('assets/booking/booking.js')));
  for (const f of PAGES) problems.push(...pageProblems(f, await read(f)));
  const index = await read('index.html');
  problems.push(...bannerProblems(index));
  if (index !== await read('404.html')) problems.push('404.html is not the same as index.html');
  return problems;
}
