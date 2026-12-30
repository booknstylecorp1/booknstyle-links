// The host-move check (web booking plan, phase 1 and section 12, "Host move"):
// asks the old host (GitHub Pages) and the new one (Cloudflare Pages, or a
// local `wrangler pages dev` of the same upload) for every address of a built
// site, and fails on any difference that matters.
//
//   node scripts/host-compare.mjs --site <built site dir> \
//     --old https://app.booknstyle.com --new https://booknstyle-links.pages.dev \
//     [--billing=inside|separate] [--billing-new https://booknstyle-billing.pages.dev]
//
// --billing-new: the billing address. With --billing=inside (the pages are
// still on app.booknstyle.com) it checks that address serves the same pages,
// before the forwards are switched on.
//
// <built site dir> is the _site the old host is serving (the github-pages
// artifact of the run that published it), so both hosts are asked about the
// same files. Read only: GET requests, nothing is sent or changed.
//
// What must hold, or it exits 1:
//   - The app-opening files (.well-known/apple-app-site-association and
//     assetlinks.json): 200 on the first try, no redirect, the exact bytes of
//     the built file and of the old host, and a JSON content type.
//   - Every file of the built site: the new host serves its exact bytes at the
//     address people use (book/<handle>.html at /book/<handle>, a folder's
//     index.html at /<folder>/).
//   - Missing addresses (an unknown /book/<handle>, any unknown path) answer
//     404 with the site's 404.html on both hosts, so a pro who joined minutes
//     ago still gets their page from 404.html.
//   - Each status matches the old host's, apart from the known differences
//     below.
//   - Every new-host answer carries the security headers (HSTS, frame-ancestors
//     'none', X-Frame-Options DENY, nosniff), 404s included.
//   - On a *.pages.dev copy every answer says X-Robots-Tag: noindex; on the
//     real address (or a local run) none does.
//   - With --billing=separate: /pro/, /shop-plan/ and /owner/ (and the bare
//     /pro, /shop-plan, /owner) forward to the billing address with the same
//     path and query string, and the billing address serves the same bytes.
//
// Known differences (reported as notes, not failures):
//   - <page>.html (/book/<handle>.html, /404.html): GitHub Pages answers 200,
//     Cloudflare forwards to the address without .html (308), the one every
//     link uses. (/index.html likewise forwards to /.)
//   - A folder without its slash (/join, /get, /pro): both forward to the
//     slash form, GitHub with 301 and Cloudflare with 308.
//   - Old-host bytes that changed since the build (the 15-minute rebuild ran
//     in between): run again with the newest artifact.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_LINK_FILES, BILLING_DIRS, GITHUB_ONLY, LIMITS_POLICY, covers, headerPolicy, listFiles, metaPolicy, scriptRuleProblem, urlPathFor, urlPathsFor } from './cloudflare-split.mjs';

export { urlPathFor };

export const PROBES_404 = ['/book/zz-host-check-no-such-pro', '/zz-host-check-no-such-page', '/book/zz-host-check/zz-no-such-pro', '/@zz-host-check-no-such-pro', '/%40zz-host-check-no-such-pro'];
export const PROBES_REDIRECT = ['/join', '/get'];
export const BILLING_PROBES = [
  '/pro', '/pro/', '/pro/?checkout=success&from=app', '/pro/?link=problem', '/pro/?portal=done',
  '/shop-plan', '/shop-plan/', '/shop-plan/?checkout=success',
  '/owner', '/owner/', '/owner/?t=host-check', '/owner/videos/', '/owner/videos/?t=host-check',
];
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');


export const isBillingPath = (p) => BILLING_DIRS.some((d) => p === `/${d}` || p.startsWith(`/${d}/`) || p.startsWith(`/${d}?`));

export function securityProblems(headers) {
  const h = (n) => headers.get(n) || '';
  const out = [];
  if (!/max-age=\d{6,}/.test(h('strict-transport-security'))) out.push('no HSTS');
  if (!/frame-ancestors\s+'none'/.test(h('content-security-policy'))) out.push("no frame-ancestors 'none'");
  if (h('x-frame-options').toUpperCase() !== 'DENY') out.push('no X-Frame-Options DENY');
  if (h('x-content-type-options').toLowerCase() !== 'nosniff') out.push('no nosniff');
  return out;
}

// Search engines: a *.pages.dev copy says noindex on every answer (the
// pages.dev rules in cloudflare/_headers.app), and the real address never
// does. The billing address is noindex by its own rule and is not checked
// here.
export const isPagesDev = (base) => /\.pages\.dev$/i.test(new URL(base).hostname);
export function robotsProblem(headers, base) {
  const noindex = /noindex/i.test(headers.get('x-robots-tag') || '');
  if (isPagesDev(base)) return noindex ? '' : 'a *.pages.dev copy must say X-Robots-Tag: noindex';
  return noindex ? 'says X-Robots-Tag: noindex on the real address (it would leave search results)' : '';
}

// A page's policy header on the new host: exactly one policy, either the
// page's own <meta> policy with frame-ancestors 'none' (scripts/cloudflare-
// split.mjs sends it as a header) or, where it is not mirrored, only the
// limits. (The /book/ and @name rules also list the one script of the pages
// at old names: a policy that covers the page's own passes, because the
// browser applies the page's own as well.) Anything else (two policies joined, a stale hash list) would block
// the page's scripts or loosen nothing on purpose, so it fails.
export function policyProblem(headers, body) {
  const got = headers.get('content-security-policy') || '';
  const own = headerPolicy(metaPolicy(body.toString('utf8')));
  if (got === LIMITS_POLICY) return { problem: '', mirrored: false };
  if (own && got === own) return { problem: '', mirrored: true };
  if (own && covers(got, own) && !scriptRuleProblem(got)) return { problem: '', mirrored: true };
  return { problem: `the policy header "${got.slice(0, 120)}${got.length > 120 ? '...' : ''}" is neither the page's own policy nor the limits`, mirrored: false };
}

// One GET, never following a redirect. No answer at all (a host that is down,
// a certificate not ready) comes back as status 0, so it is reported, not thrown.
async function get(fetchImpl, base, p, extra = {}) {
  let res;
  try {
    res = await fetchImpl(new URL(p, base).href, { redirect: 'manual', headers: { 'accept-encoding': 'identity', 'user-agent': 'booknstyle-host-check', ...extra } });
  } catch (e) {
    const body = Buffer.alloc(0);
    return { status: 0, headers: new Headers(), body, hash: sha(body), type: '', location: `no answer (${e.cause?.code || e.message})` };
  }
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, body, hash: sha(body), type: (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), location: res.headers.get('location') || '' };
}

// Where a Location header points, as a path plus query (hosts differ).
function locationPath(loc, base) {
  try {
    const u = new URL(loc, base);
    return { host: u.host, pathQuery: u.pathname + u.search };
  } catch {
    return { host: '', pathQuery: loc };
  }
}

export async function compare({ site, oldBase, newBase, billing = 'inside', billingNew = '', fetchImpl = fetch, log = () => {} }) {
  const failures = [];
  const notes = [];
  const fail = (m) => { failures.push(m); log(`FAIL ${m}`); };
  const note = (m) => { notes.push(m); log(`note ${m}`); };
  const separate = billing === 'separate';
  if (separate && !billingNew) throw new Error('--billing=separate needs --billing-new <billing address>');

  const files = (await listFiles(site)).filter((f) => !GITHUB_ONLY.includes(f));
  const notFound = await fs.readFile(path.join(site, '404.html'));
  let checked = 0;

  const checkHeaders = (r, p) => {
    const s = securityProblems(r.headers);
    if (s.length) fail(`${p}: ${s.join(', ')}`);
  };
  // The new host's own answers (not the billing address's).
  const checkNew = (r, p) => {
    checkHeaders(r, p);
    const robots = robotsProblem(r.headers, newBase);
    if (robots) fail(`${p}: ${robots}`);
  };
  let mirrored = 0;
  const checkPolicy = (r, p) => {
    const { problem, mirrored: m } = policyProblem(r.headers, r.body);
    if (problem) fail(`${p}: ${problem}`);
    if (m) mirrored++;
  };

  // 1. The app-opening files: strict.
  for (const rel of APP_LINK_FILES) {
    const p = '/' + rel;
    const want = await fs.readFile(path.join(site, rel));
    const [a, b] = [await get(fetchImpl, oldBase, p), await get(fetchImpl, newBase, p)];
    checked++;
    if (b.status !== 200) fail(`${p}: new host answered ${b.status}${b.location ? ' to ' + b.location : ''}, must be 200 with no redirect`);
    if (a.status !== 200) fail(`${p}: old host answered ${a.status}`);
    if (!b.body.equals(want)) fail(`${p}: new host's bytes differ from the built file`);
    if (!a.body.equals(b.body)) fail(`${p}: the two hosts' bytes differ`);
    if (b.type !== 'application/json') fail(`${p}: new host's content type is ${b.type || 'missing'}, must be application/json`);
    checkNew(b, p);
  }

  // 2. Every built file at its address.
  for (const rel of files) {
    // 404.html is checked in section 3, at the addresses it is served for.
    if (APP_LINK_FILES.includes(rel) || rel === '404.html') continue;
    const p = urlPathFor(rel);
    const want = await fs.readFile(path.join(site, rel));
    if (separate && isBillingPath(p)) continue; // section 4
    const [a, b] = [await get(fetchImpl, oldBase, p), await get(fetchImpl, newBase, p)];
    checked++;
    if (b.status !== 200) fail(`${p}: new host answered ${b.status}${b.location ? ' to ' + b.location : ''}`);
    else if (!b.body.equals(want)) fail(`${p}: new host's bytes differ from the built file ${rel}`);
    if (a.status !== b.status) fail(`${p}: old host ${a.status}, new host ${b.status}`);
    else if (a.status === 200 && !a.body.equals(want)) note(`${p}: the old host has changed since this build (rebuilt in between?)`);
    if (b.type && a.type && a.type !== b.type) fail(`${p}: content type ${a.type} on the old host, ${b.type} on the new`);
    checkNew(b, p);
    if (b.status === 200 && rel.endsWith('.html')) checkPolicy(b, p);
    // /%40<handle> is /@<handle> written another way (some apps do that).
    for (const x of urlPathsFor(rel).slice(1)) {
      const [ax, bx] = [await get(fetchImpl, oldBase, x), await get(fetchImpl, newBase, x)];
      if (bx.status !== 200 || !bx.body.equals(want)) fail(`${x}: new host answered ${bx.status}, must be the page at ${p}`);
      if (ax.status !== bx.status) fail(`${x}: old host ${ax.status}, new host ${bx.status}`);
      checkNew(bx, x);
      if (bx.status === 200) checkPolicy(bx, x);
    }
    // iPhones ask for a film in pieces (Range). GitHub Pages answers with a
    // piece (206); Cloudflare Pages has answered with the whole file (200),
    // which Safari won't play from a plain address. A page with a film must
    // then fetch it whole itself (get/pro/index.html does).
    if (/\.(mp4|m4v|mov)$/i.test(rel)) {
      const part = await get(fetchImpl, newBase, p, { range: 'bytes=0-1' });
      if (part.status !== 206) note(`${p}: the new host sends films whole (${part.status}), so an iPhone plays it only through the page's own fallback: look at it on a real iPhone`);
    }
    if (rel.endsWith('.html') && !rel.endsWith('index.html')) {
      const ph = '/' + rel;
      const [ah, bh] = [await get(fetchImpl, oldBase, ph), await get(fetchImpl, newBase, ph)];
      if (ah.status === 200 && [301, 308].includes(bh.status) && urlPathsFor(rel).includes(locationPath(bh.location, newBase).pathQuery)) {
        note(`${ph}: GitHub 200, Cloudflare ${bh.status} to ${p} (known; links use ${p})`);
      } else if (!(ah.status === bh.status && ah.hash === bh.hash)) {
        fail(`${ph}: old host ${ah.status}, new host ${bh.status}${bh.location ? ' to ' + bh.location : ''}`);
      }
    }
  }

  // 3. Missing addresses: 404 with the site's 404.html on both hosts.
  for (const p of PROBES_404) {
    const [a, b] = [await get(fetchImpl, oldBase, p), await get(fetchImpl, newBase, p)];
    checked++;
    if (b.status !== 404) fail(`${p}: new host answered ${b.status}, must be 404`);
    if (a.status !== 404) fail(`${p}: old host answered ${a.status}`);
    if (!b.body.equals(notFound)) fail(`${p}: new host's 404 page isn't the site's 404.html`);
    if (!a.body.equals(notFound)) note(`${p}: the old host's 404.html has changed since this build`);
    checkNew(b, p);
    checkPolicy(b, p);
  }
  for (const p of PROBES_REDIRECT) {
    if (!files.includes(p.slice(1) + '/index.html')) continue;
    const [a, b] = [await get(fetchImpl, oldBase, p), await get(fetchImpl, newBase, p)];
    checked++;
    const at = locationPath(a.location, oldBase).pathQuery;
    const bt = locationPath(b.location, newBase).pathQuery;
    if (![301, 302, 307, 308].includes(b.status) || bt !== p + '/') fail(`${p}: new host answered ${b.status} to ${b.location || 'nowhere'}, must forward to ${p}/`);
    else if (a.status !== b.status || at !== bt) note(`${p}: old host ${a.status} to ${at}, new host ${b.status} to ${bt} (known)`);
  }

  // 4. The billing pages.
  for (const p of BILLING_PROBES) {
    const dir = p.split(/[/?]/)[1];
    if (!files.some((f) => f.startsWith(dir + '/'))) continue;
    const a = await get(fetchImpl, oldBase, p);
    const b = await get(fetchImpl, newBase, p);
    checked++;
    if (!separate) {
      const at = locationPath(a.location, oldBase).pathQuery;
      const bt = locationPath(b.location, newBase).pathQuery;
      if ([301, 308].includes(a.status) && [301, 308].includes(b.status) && at === bt) note(`${p}: old host ${a.status}, new host ${b.status}, both to ${bt} (known)`);
      else if (a.status !== b.status) fail(`${p}: old host ${a.status}, new host ${b.status}`);
      else if (a.status === 200 && a.hash !== b.hash) fail(`${p}: the two hosts' pages differ`);
      // The billing address set up beside it, before the forwards start.
      if (billingNew && p.includes('/') && p.split('?')[0].endsWith('/')) {
        const c = await get(fetchImpl, billingNew, p);
        if (c.status !== 200) fail(`${p} on the billing address: ${c.status}`);
        else if (a.status === 200 && a.hash !== c.hash) fail(`${p}: the billing address serves different bytes from the old host`);
        checkHeaders(c, `billing ${p}`);
        if (c.status === 200) checkPolicy(c, `billing ${p}`);
      }
      continue;
    }
    const want = p.startsWith(`/${dir}/`) ? p : p.replace(`/${dir}`, `/${dir}/`);
    const loc = locationPath(b.location, newBase);
    const billingHost = new URL(billingNew).host;
    const forwardsRight = b.status === 302 && loc.pathQuery === want && (loc.host === 'billing.booknstyle.com' || loc.host === billingHost);
    if (!forwardsRight) {
      fail(`${p}: must forward (302) to the billing address at ${want}; got ${b.status} ${b.location || ''}`);
      continue;
    }
    const c = await get(fetchImpl, billingNew, want);
    const aFinal = a.status === 301 ? await get(fetchImpl, oldBase, locationPath(a.location, oldBase).pathQuery) : a;
    if (c.status !== 200) fail(`${want} on the billing address: ${c.status}`);
    else if (aFinal.status === 200 && aFinal.hash !== c.hash) fail(`${want}: the billing address serves different bytes from the old host`);
    checkHeaders(c, `billing ${want}`);
    if (c.status === 200) checkPolicy(c, `billing ${want}`);
  }
  if (billingNew) {
    for (const rel of APP_LINK_FILES) {
      const c = await get(fetchImpl, billingNew, '/' + rel);
      if (c.status === 200) fail(`/${rel} must not be on the billing address (the app would open billing links)`);
    }
    const c = await get(fetchImpl, billingNew, '/zz-host-check-no-such-page');
    if (c.status !== 404) fail(`billing address: an unknown address answered ${c.status}, must be 404`);
    checkHeaders(c, 'billing 404');
  }

  if (mirrored) note(`${mirrored} page answers carried the page's own policy as a header`);
  return { checked, failures, notes, mirrored };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) throw new Error(`unexpected ${a}`);
    out[m[1]] = m[2] !== undefined ? m[2] : argv[++i];
  }
  for (const k of ['site', 'old', 'new']) if (!out[k]) throw new Error(`--${k} is needed`);
  return out;
}

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`${e.message}\nusage: node scripts/host-compare.mjs --site <dir> --old <url> --new <url> [--billing=inside|separate --billing-new <url>]`);
    return 2;
  }
  const r = await compare({
    site: path.resolve(args.site), oldBase: args.old, newBase: args.new,
    billing: args.billing || 'inside', billingNew: args['billing-new'] || '',
    log: (m) => console.log(m),
  });
  console.log(`\n${r.checked} addresses checked, ${r.failures.length} problem(s), ${r.notes.length} note(s).`);
  console.log(r.failures.length ? 'NOT READY: fix the problems above before the DNS switch.' : 'READY: the new host serves the same site.');
  return r.failures.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv);
}
