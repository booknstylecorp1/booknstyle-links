// Signs pros and shop owners out of the billing pages' OLD address once those
// pages have their own (web booking plan, section 7; cloudflare/README.md).
//
// WHY: until the move, the Pro plan page (/pro/) and the Shop plan page
// (/shop-plan/) run on app.booknstyle.com, and their Supabase sign-in
// (with its refresh token) is kept in that address's browser storage under
// 'booknstyle-pro-billing' and 'booknstyle-shop-billing'. After the move the
// old paths only forward, so nothing on app.booknstyle.com would ever clear
// those sessions, and a script bug on a future booking page could still read
// them: the very thing the move is for.
//
// WHAT: once the billing pages are separate (CLOUDFLARE_BILLING=separate),
// generate.mjs puts this small script FIRST in the <head> of every page on
// app.booknstyle.com (never on /pro/, /shop-plan/ or /owner/). On load it
// removes both keys (and anything stored under them) before any other script
// on the page runs, then, best effort, ends that session on the server
// (POST /auth/v1/logout, scope local; an expired sign-in is refreshed first
// so it can be ended). The pro's session on billing.booknstyle.com is a
// different one and is untouched; they sign in there once.
// Each call is sent with keepalive, so it still reaches the server when the
// page moves on at once (/get/ forwards to a store or /join/ within
// milliseconds). An expired sign-in needs two calls in a row, and the second
// cannot start once the page has moved on; on such a page that session is
// still gone from the browser (the part that matters) but may not be ended
// on the server. Best effort, by design.
//
// The page's own policy gets this script's hash and the two sign-out
// addresses (exact paths) in connect-src, nothing wider.
// scripts/cloudflare-split.mjs refuses an upload where any app page lacks it
// (billing separate) or carries it (billing inside), or where a billing page
// carries it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from './csp-hashes.mjs';

export const SIGNOUT_MARK = 'booknstyle-billing-signout';
export const BILLING_STORAGE_KEYS = ['booknstyle-pro-billing', 'booknstyle-shop-billing'];
// Folders whose pages never get it: the billing pages themselves.
export const SIGNOUT_SKIP = ['pro', 'shop-plan', 'owner'];

const META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i;
const decode = (v) => v.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export const signoutUrls = (supabaseUrl) => [`${supabaseUrl}/auth/v1/logout`, `${supabaseUrl}/auth/v1/token`];

// The script's text. ES5, no dependencies, never throws.
export function signoutScript(supabaseUrl, key) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(supabaseUrl)) throw new Error('signoutScript: bad Supabase address');
  if (!/^[A-Za-z0-9_.-]+$/.test(key)) throw new Error('signoutScript: bad key');
  return `/* ${SIGNOUT_MARK} */(function () {
  var U = ${JSON.stringify(supabaseUrl)}, K = ${JSON.stringify(key)}, N = ${JSON.stringify(BILLING_STORAGE_KEYS)}, found = [];
  try {
    var s = window.localStorage;
    for (var i = s.length - 1; i >= 0; i--) {
      var k = s.key(i);
      for (var j = 0; j < N.length; j++) {
        if (k === N[j] || (k && k.indexOf(N[j] + '-') === 0)) {
          var v = s.getItem(k);
          s.removeItem(k);
          if (k === N[j] && v) found.push(v);
        }
      }
    }
  } catch (e) { return; }
  function end(t) {
    return fetch(U + '/auth/v1/logout?scope=local', { method: 'POST', credentials: 'omit', keepalive: true, headers: { apikey: K, Authorization: 'Bearer ' + t } });
  }
  for (var f = 0; f < found.length; f++) {
    try {
      var x = JSON.parse(found[f]);
      if (x && x.currentSession) x = x.currentSession;
      if (!x || typeof x !== 'object') continue;
      var p = null;
      if (x.access_token && x.expires_at * 1000 > Date.now() + 60000) p = end(x.access_token);
      else if (x.refresh_token) {
        p = fetch(U + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', credentials: 'omit', keepalive: true, headers: { apikey: K, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: x.refresh_token }) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (t) { if (t && t.access_token) return end(t.access_token); });
      }
      if (p && p.then) p.then(null, function () {});
    } catch (e) {}
  }
})();`;
}

function directives(policy) {
  return policy.split(';').map((d) => d.trim()).filter(Boolean);
}

// The policy with `add` sources in directive `name`. With no such directive,
// it starts from default-src's sources (what the page had for it), minus 'none'.
export function withSources(policy, name, add) {
  const parts = directives(policy);
  const i = parts.findIndex((d) => d.split(/\s+/)[0].toLowerCase() === name);
  if (i === -1) {
    const def = parts.find((d) => d.split(/\s+/)[0].toLowerCase() === 'default-src');
    const base = def ? def.split(/\s+/).slice(1).filter((v) => v !== "'none'") : [];
    parts.push([name, ...base, ...add.filter((a) => !base.includes(a))].join(' '));
    return parts.join('; ');
  }
  const [n, ...vals] = parts[i].split(/\s+/);
  const keep = vals.filter((v) => v !== "'none'");
  parts[i] = [n, ...keep, ...add.filter((a) => !keep.includes(a))].join(' ');
  return parts.join('; ');
}

// One page with the script first in its <head> and its policy widened only
// by the script's hash and the two sign-out addresses. Unchanged if it
// already has it. A page with no policy gets the script with nothing else.
export function addSignout(html, { supabaseUrl, key }) {
  if (html.includes(SIGNOUT_MARK)) return html;
  const script = signoutScript(supabaseUrl, key);
  const tag = `<script>${script}</script>`;
  const meta = META.exec(html);
  if (!meta) {
    const head = /<head\b[^>]*>/i.exec(html);
    if (!head) throw new Error('addSignout: a page with no <head>');
    const at = head.index + head[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  let policy = decode(meta[1]);
  policy = withSources(policy, 'script-src', [sha256(script)]);
  policy = withSources(policy, 'connect-src', signoutUrls(supabaseUrl));
  const newMeta = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  // Right after the policy, so it is covered by it and runs before every
  // other script on the page.
  return html.slice(0, meta.index) + newMeta + tag + html.slice(meta.index + meta[0].length);
}

const skipped = (rel) => SIGNOUT_SKIP.some((d) => rel === d || rel.startsWith(d + '/'));

// Every built page outside the billing folders. Run by generate.mjs after
// every page is built, so pro pages, shop pages and forwards all get it.
export async function addSignoutToSite(dir, opts, rel = '') {
  let count = 0;
  for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (skipped(r)) continue;
    if (e.isDirectory()) count += await addSignoutToSite(dir, opts, r);
    else if (e.isFile() && r.endsWith('.html')) {
      const f = path.join(dir, r);
      const html = await fs.readFile(f, 'utf8');
      const next = addSignout(html, opts);
      if (next !== html) { await fs.writeFile(f, next); count++; }
    }
  }
  return count;
}

// For the split: what is wrong with one built page, given whether the
// billing pages are separate. '' when nothing is.
export function signoutProblem(rel, html, separate) {
  const has = html.includes(SIGNOUT_MARK);
  if (skipped(rel)) return has ? 'a billing page must never sign itself out' : '';
  if (!separate) return has ? 'signs pros out of the billing pages while they are still on this address (billing inside)' : '';
  if (!has) return 'billing separate, but this page does not sign pros out of the old billing address';
  const first = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!first || !first[1].includes(SIGNOUT_MARK)) return 'the billing sign-out must be the first script on the page';
  return '';
}
