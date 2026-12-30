// Turns the built site (_site/, the exact files GitHub Pages serves) into
// what Cloudflare Pages gets (web booking plan, phase 1, owner approved
// Dec 4 2026):
//
//   <out>/app/      app.booknstyle.com: every file of _site, byte for byte,
//                   plus _headers (real security headers, the app-opening
//                   files' content type). With --billing=separate the three
//                   billing pages leave it and _redirects forwards their old
//                   addresses to billing.booknstyle.com.
//   <out>/billing/  billing.booknstyle.com, always built: /pro/,
//                   /shop-plan/ and /owner/ with the look they need,
//                   security.txt, a plain 404 page, _headers, _redirects.
//   <out>/digest.txt  one SHA-256 over everything uploaded.
//   <out>/app.digest, <out>/billing.digest  one per Cloudflare project: the
//                   upload job skips a project only when the upload
//                   Cloudflare serves now carries the same one.
//
// WHY the billing pages move: today they share app.booknstyle.com, and so
// one browser storage, with the booking pages. Once clients sign in and pay
// on the booking pages, a script bug there must not be able to read a pro's
// billing session. Their own address keeps them apart (plan, section 7).
//
// WHY --billing=inside exists: the host move and the billing move are two
// steps. First app.booknstyle.com moves as an exact copy (billing pages
// included, no forwards), while billing.booknstyle.com is set up and checked
// beside it with the same pages. Only once it answers do the forwards switch
// on (repository variable CLOUDFLARE_BILLING=separate).
//
// Usage (from web/links):
//   node scripts/cloudflare-split.mjs <site dir> <out dir> [--billing=inside|separate]
// Default --billing=inside. Exits 1, writing nothing usable, if a check fails.
// No dependencies; scripts/ is never published.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoLinksToBilling, BILLING_HOST } from './billing-guard.mjs';
import { SIGNOUT_MARK, signoutProblem } from './billing-signout.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_DIR = path.join(ROOT, 'cloudflare');

// The billing address's pages, by folder.
export const BILLING_DIRS = ['pro', 'shop-plan', 'owner'];
// What those pages load from the site root (their <link> and <img> tags).
export const BILLING_SHARED = ['assets', 'img/mark.png', '.well-known/security.txt'];
// GitHub Pages' own files: meaningless on Cloudflare, left out.
export const GITHUB_ONLY = ['CNAME', '.nojekyll'];
// The app-opening files. Apple and Google read them; they must reach
// Cloudflare byte for byte, and never the billing address.
export const APP_LINK_FILES = ['.well-known/apple-app-site-association', '.well-known/assetlinks.json'];
// Cloudflare's control names, as any segment of a path (file or folder).
export const CONTROL_PATH = /(^|\/)(_worker\.js|_routes\.json|_headers|_redirects)(\/|$)/;

// Cloudflare Pages limits (developers.cloudflare.com/pages/platform/limits/,
// checked Dec 30 2026): free plan 20,000 files, 25 MiB a file; _headers 100
// rules and 2,000 characters a line; _redirects 2,000 static rules.
export const LIMITS = { files: 20000, fileBytes: 25 * 1024 * 1024, headerRules: 100, lineChars: 2000, redirects: 2000 };

export async function listFiles(dir, rel = '') {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT' && rel === '') throw new Error(`${dir} does not exist`);
    throw e;
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(dir, r)));
    else if (e.isFile()) out.push(r);
    else throw new Error(`${r} is not a plain file or folder`);
  }
  return out.sort();
}

const under = (rel, top) => rel === top || rel.startsWith(top + '/');
const isBilling = (rel) => BILLING_DIRS.some((d) => under(rel, d));

async function copy(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to);
}

// Header rules: a line starting at column 0 that isn't a comment is a path.
export function headerRules(text) {
  return text.split('\n').filter((l) => l.trim() && !l.startsWith('#') && !/^\s/.test(l));
}

// The header policy must only add limits. A script, style or connection
// rule here would sit on top of each page's hash list and could block it.
export function checkHeaderPolicy(text, name) {
  const lines = text.split('\n');
  for (const l of lines) {
    if (l.length > LIMITS.lineChars) throw new Error(`${name}: a line is longer than ${LIMITS.lineChars} characters`);
  }
  if (headerRules(text).length > LIMITS.headerRules) throw new Error(`${name}: more than ${LIMITS.headerRules} rules`);
  const csp = lines.filter((l) => /^\s+Content-Security-Policy:/i.test(l));
  if (!csp.length) throw new Error(`${name}: no Content-Security-Policy header`);
  for (const l of csp) {
    const value = l.split(':').slice(1).join(':');
    const directives = value.split(';').map((d) => d.trim().split(/\s+/)[0].toLowerCase()).filter(Boolean);
    const allowed = new Set(['frame-ancestors', 'base-uri', 'object-src', 'upgrade-insecure-requests']);
    const bad = directives.filter((d) => !allowed.has(d));
    if (bad.length) throw new Error(`${name}: the header policy may only add limits, not ${bad.join(', ')}`);
    if (!/frame-ancestors\s+'none'/.test(value)) throw new Error(`${name}: the header policy must say frame-ancestors 'none'`);
  }
  if (!/^\s+Strict-Transport-Security:\s*max-age=\d{6,}/im.test(text)) throw new Error(`${name}: no Strict-Transport-Security header`);
  if (/unsafe-inline|unsafe-eval|strict-dynamic/i.test(text)) throw new Error(`${name}: must not loosen any page's script rules`);
}

export function redirectRules(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/));
}

// ---- Each page's own Content-Security-Policy, also sent as a header ----
//
// GitHub Pages could not send headers, so every page carries its policy in a
// <meta> tag with the hashes of its own scripts (scripts/csp-hashes.mjs).
// Cloudflare can, so the split also sends that exact policy as a header, with
// frame-ancestors 'none' added (a <meta> tag cannot carry it). Nothing is
// typed by hand: the header is read from the built page itself, so a new
// script hash (or the booking pages' Stripe and Turnstile hosts) follows on
// the next build with no change here.
//
// How Cloudflare applies _headers (its asset worker, the same code wrangler
// pages dev runs): every rule whose path matches is applied in file order; a
// "! Name" line removes what earlier rules set; a name set again is appended
// with a comma (which, for this header, would mean two policies). So each
// generated rule first removes the /* line's policy, and every page ends up
// with exactly one policy: its own plus the limits. headersAt() below does
// the same, and the split checks every page with it before anything uploads.

// The /* line's policy: what a page gets when its own is not mirrored.
export const LIMITS_POLICY = "frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
const META_CSP = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i;
const ENTITIES = { '&#39;': "'", '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>' };

export function metaPolicy(html) {
  const m = META_CSP.exec(html);
  if (!m) return null;
  const v = m[1].replace(/&#39;|&quot;|&amp;|&lt;|&gt;/g, (e) => ENTITIES[e]).trim();
  return v || null;
}

const directives = (policy) => policy.split(';').map((d) => d.trim()).filter(Boolean);
const nameOf = (d) => d.split(/\s+/)[0].toLowerCase();

// The header for a page whose <meta> policy is `meta`: that policy, plus
// base-uri 'none' and object-src 'none' when it sets neither, plus
// frame-ancestors 'none'. Only ever tighter than the page's own policy.
// null (the page keeps only the limits) for a page with no policy, or one a
// header would change: sandbox and report-uri/report-to do nothing in a
// <meta> tag but would act in a header.
export function headerPolicy(meta) {
  if (!meta) return null;
  const parts = directives(meta);
  const names = parts.map(nameOf);
  if (names.some((n) => ['sandbox', 'report-uri', 'report-to'].includes(n))) return null;
  if (/[\r\n,]/.test(meta)) return null;
  const out = parts.filter((d) => nameOf(d) !== 'frame-ancestors');
  if (!names.includes('base-uri')) out.push("base-uri 'none'");
  if (!names.includes('object-src')) out.push("object-src 'none'");
  out.push("frame-ancestors 'none'");
  return out.join('; ');
}

// The plan's rule for script rules, on any policy we send as a header.
export function scriptRuleProblem(policy) {
  const parts = directives(policy);
  const script = parts.find((d) => nameOf(d) === 'script-src') || parts.find((d) => nameOf(d) === 'default-src') || '';
  const bad = script.split(/\s+/).slice(1).filter((v) => /^'(unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic)'$/i.test(v));
  return bad.length ? `script rules must not allow ${bad.join(', ')}` : '';
}

// The address people use for a built file.
export function urlPathFor(rel) {
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  if (rel.endsWith('.html')) return '/' + rel.slice(0, -'.html'.length);
  return '/' + rel;
}

// A path we can write as an exact rule (no splat, no placeholder, nothing a
// rule line would read differently).
const PLAIN_PATH = /^\/[A-Za-z0-9._~@%/-]*$/;

// The addresses of a built page. An @name page (@<handle>.html, scripts/
// short-links.mjs) answers at /@<handle> and at /%40<handle>, the same
// address with the @ written as a code; Cloudflare matches header rules on
// the address as it was sent, so both need their rules.
export const isNamePage = (rel) => /^@[^/]+\.html$/.test(rel);
export function urlPathsFor(rel) {
  const at = urlPathFor(rel);
  return isNamePage(rel) ? [at, at.replace('/@', '/%40')] : [at];
}
// Pages made for pros and shops: /book/ and the @name addresses.
const isProPage = (rel) => rel.startsWith('book/') || isNamePage(rel);
export const PRO_PATHS = ['/book/*', '/@*', '/%40*'];

// True when sending `header` with a page whose own policy is `own` blocks
// nothing the page's policy allows. The browser applies both, so the page
// ends up with exactly its own policy plus the limits. Compares the written
// sources one by one: anything it can't match counts as not covered.
const LIMIT_NAMES = ['base-uri', 'object-src', 'frame-ancestors'];
const NO_DEFAULT = ['form-action', 'base-uri', 'frame-ancestors', 'upgrade-insecure-requests'];
export function covers(header, own) {
  if (!header || !own) return false;
  const read = (policy) => new Map(directives(policy).map((d) => [nameOf(d), d.split(/\s+/).slice(1).filter((v) => v !== "'none'")]));
  const h = read(header);
  const o = read(own);
  if (!h.has('default-src') || !o.has('default-src')) return header === own;
  if (!h.has('frame-ancestors')) return false;
  for (const name of new Set([...h.keys(), ...o.keys()])) {
    const want = o.get(name) ?? (NO_DEFAULT.includes(name) ? null : o.get('default-src'));
    const got = h.get(name) ?? (NO_DEFAULT.includes(name) ? null : h.get('default-src'));
    if (got === null) continue; // the header says nothing: nothing blocked
    if (want === null) {
      if (LIMIT_NAMES.includes(name)) continue; // the limits we add on purpose
      return false;
    }
    if (want.some((v) => !got.includes(v))) return false;
  }
  return true;
}

// `policy` with the script sources of `other` added to its own.
function withScriptsOf(policy, other) {
  const src = (p) => (directives(p).find((d) => nameOf(d) === 'script-src') || 'script-src').split(/\s+/).slice(1).filter((v) => v !== "'none'");
  const all = [...new Set([...src(policy), ...src(other)])];
  return directives(policy).map((d) => (nameOf(d) === 'script-src' ? ['script-src', ...all].join(' ') : d)).join('; ');
}

// The rules to add for the pages in `dir`, given how many rules the fixed
// file already has. /book/* and the @name addresses carry the policy of
// 404.html, which is what an unknown one (a pro who joined minutes ago) is
// served. An old name's page (generate.mjs redirectPage, marked data-to) is
// one line of script, the same on every such page: that script's hash is
// added to those rules, so however many pros change their name, no rule is
// needed for each (each page's own <meta> still allows only its own script).
// Any other page there whose policy differs (the reset page) gets its own
// exact rule after them. Every other page gets an exact rule. If these rules
// would not fit Cloudflare's limits, the /book/ and @name pages keep only the
// limits (their <meta> policy still applies, as today), and the result says so.
export function pageHeaderRules(pages, fixedRules) {
  // pages: [{ rel, meta, moved }]
  const rules = [];
  const mirrored = new Set();
  const notes = [];
  const pol = new Map(pages.map((p) => [p.rel, headerPolicy(p.meta)]));
  for (const p of pages) {
    const h = pol.get(p.rel);
    if (h && scriptRuleProblem(h)) throw new Error(`${p.rel}: ${scriptRuleProblem(h)}`);
  }
  const top = pages.filter((p) => p.rel !== '404.html' && !isProPage(p.rel));
  for (const p of top) {
    const h = pol.get(p.rel);
    const at = urlPathFor(p.rel);
    if (!h || !PLAIN_PATH.test(at)) continue;
    rules.push([at, h]);
    mirrored.add(p.rel);
  }
  const book = pages.filter((p) => isProPage(p.rel));
  const nf = pages.find((p) => p.rel === '404.html');
  let bookDefault = nf ? pol.get('404.html') : null;
  let unknown = LIMITS_POLICY;
  if (book.length && bookDefault) {
    const moved = [...new Set(book.filter((p) => p.moved).map((p) => pol.get(p.rel)))];
    if (moved.length === 1 && moved[0]) {
      const wider = withScriptsOf(bookDefault, moved[0]);
      if (covers(wider, moved[0]) && covers(wider, bookDefault) && !scriptRuleProblem(wider)) bookDefault = wider;
    }
    const group = PRO_PATHS.map((at) => [at, bookDefault]);
    const groupMirrored = [];
    let fits = true;
    for (const p of book) {
      const h = pol.get(p.rel) || LIMITS_POLICY;
      if (h === bookDefault || ((p.moved || h === pol.get('404.html')) && covers(bookDefault, h))) {
        groupMirrored.push(p.rel);
        continue;
      }
      const at = urlPathsFor(p.rel);
      if (!at.every((x) => PLAIN_PATH.test(x))) { fits = false; break; }
      for (const x of at) group.push([x, h]);
      if (h !== LIMITS_POLICY) groupMirrored.push(p.rel);
    }
    const total = fixedRules + rules.length + group.length;
    const longest = Math.max(...group.map(([, h]) => `  Content-Security-Policy: ${h}`.length));
    if (fits && total <= LIMITS.headerRules && longest <= LIMITS.lineChars) {
      rules.push(...group);
      unknown = bookDefault;
      for (const r of groupMirrored) mirrored.add(r);
    } else {
      notes.push(`the /book/ and @name pages keep only the limits header (their own policies would need ${group.length} rules)`);
    }
  }
  // Exact rules for pages outside /book/ never exceed the limits in practice
  // (a handful of folders), but check anyway.
  const tooLong = rules.find(([, h]) => `  Content-Security-Policy: ${h}`.length > LIMITS.lineChars);
  if (tooLong) throw new Error(`${tooLong[0]}: its policy is longer than ${LIMITS.lineChars} characters`);
  if (fixedRules + rules.length > LIMITS.headerRules) throw new Error(`more than ${LIMITS.headerRules} header rules`);
  return { rules, mirrored, notes, unknown };
}

export function renderPageRules(rules) {
  if (!rules.length) return '';
  const lines = [
    '',
    '# Generated by scripts/cloudflare-split.mjs from the built pages: each',
    "# page's own Content-Security-Policy (its <meta> tag), sent as a header",
    "# too, with frame-ancestors 'none'. The \"!\" line drops the /* policy, so",
    '# each page gets exactly one policy.',
  ];
  for (const [at, h] of rules) lines.push(at, '  ! Content-Security-Policy', `  Content-Security-Policy: ${h}`);
  return lines.join('\n') + '\n';
}

// _headers as Cloudflare reads it: rules in file order, each { path, set, unset }.
export function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      if (rules.some((r) => r.path === line.trim())) throw new Error(`_headers: ${line.trim()} has two rules (Cloudflare would keep one)`);
      cur = { path: line.trim(), set: [], unset: [] };
      rules.push(cur);
      continue;
    }
    if (!cur) throw new Error('_headers: a header line before any path');
    const t = line.trim();
    if (t.startsWith('!')) { cur.unset.push(t.slice(1).trim()); continue; }
    const i = t.indexOf(':');
    if (i < 1) throw new Error(`_headers: not a header line: ${t}`);
    const name = t.slice(0, i).trim();
    if (cur.set.some(([n]) => n.toLowerCase() === name.toLowerCase())) throw new Error(`_headers: ${cur.path} sets ${name} twice`);
    cur.set.push([name, t.slice(i + 1).trim()]);
  }
  return rules;
}

// A rule's pattern, as Cloudflare's asset worker builds it (workers-shared
// rules-engine, generateRuleRegExp, read in wrangler 4.165.0): "*" matches
// anything, ":name" one host label (in the host of an https:// rule) or one
// path segment. An https:// rule is tested against "https://<host><path>",
// any other rule against the path alone.
const ESCAPE = /[-/\\^$*+?.()|[\]{}]/g;
export function ruleRegex(rule) {
  let r = rule.split('*').map((x) => x.replace(ESCAPE, '\\$&')).join('.*');
  r = r.replace(/(?<=^https:\\\/\\\/[^/]*?):([A-Za-z]\w*)(?=\\)/g, '[^/.]+');
  r = r.replace(/:([A-Za-z]\w*)/g, '[^/]+');
  return new RegExp('^' + r + '$');
}

// The custom address, and the two *.pages.dev forms Cloudflare also serves
// every upload at (the project's own address and each upload's preview).
export const APP_HOST = 'app.booknstyle.com';
export const PAGES_DEV_HOSTS = ['booknstyle-links.pages.dev', '0a1b2c3d.booknstyle-links.pages.dev'];

// The headers Cloudflare adds for a request (its attachCustomHeaders), on the
// custom address unless `host` says otherwise.
export function headersAt(rules, urlPath, host = APP_HOST) {
  const h = new Headers();
  const seen = new Set();
  for (const r of rules) {
    if (/^http:/.test(r.path)) throw new Error(`_headers: ${r.path}: Cloudflare only reads https:// rules`);
    const test = r.path.startsWith('https://') ? `https://${host}${urlPath}` : urlPath;
    if (!ruleRegex(r.path).test(test)) continue;
    for (const n of r.unset) h.delete(n);
    for (const [n, v] of r.set) {
      if (seen.has(n.toLowerCase())) h.append(n, v);
      else { h.set(n, v); seen.add(n.toLowerCase()); }
    }
  }
  return h;
}

// Builds the final _headers for one upload folder and checks, page by page,
// what Cloudflare will send: exactly one policy, the page's own (or the
// limits where it is not mirrored), frame-ancestors 'none' everywhere.
async function writeHeaders(dir, fixedText, name, opts = {}) {
  checkHeaderPolicy(fixedText, name);
  const fixed = parseHeaders(fixedText);
  const files = await listFiles(dir);
  const pages = [];
  for (const rel of files.filter((f) => f.endsWith('.html'))) {
    const html = await fs.readFile(path.join(dir, rel), 'utf8');
    pages.push({ rel, meta: metaPolicy(html), moved: /<html\b[^>]*\sdata-to="/i.test(html) });
  }
  const { rules, mirrored, notes, unknown } = pageHeaderRules(pages, fixed.length);
  const text = fixedText.replace(/\n*$/, '\n') + renderPageRules(rules);
  const all = parseHeaders(text);
  const at = (p) => headersAt(all, p).get('content-security-policy') || '';
  for (const p of pages) {
    if (p.rel === '404.html') continue;
    const want = mirrored.has(p.rel) ? headerPolicy(p.meta) : LIMITS_POLICY;
    for (const x of urlPathsFor(p.rel)) {
      const got = at(x);
      if (got !== want && !(mirrored.has(p.rel) && got === unknown && covers(got, want))) throw new Error(`${name}: ${x} would get the policy "${got}", not "${want}"`);
    }
  }
  // An unknown address gets 404.html: under /book/ with its own policy.
  const nf = pages.find((p) => p.rel === '404.html');
  if (nf) {
    for (const probe of ['/zz-no-such-page', '/book/zz-no-such-pro', '/book/zz-shop/zz-no-such-pro', '/@zz-no-such-pro', '/%40zz-no-such-pro']) {
      const got = at(probe);
      const want = probe === '/zz-no-such-page' ? LIMITS_POLICY : unknown;
      if (want !== LIMITS_POLICY && !covers(want, headerPolicy(nf.meta))) throw new Error(`${name}: the policy for unknown names would block 404.html`);
      if (got !== want) throw new Error(`${name}: an unknown address ${probe} would get the policy "${got}", not "${want}"`);
    }
  }
  // Other files (pictures, scripts, the app-opening files): one policy, with
  // frame-ancestors 'none' (a browser applies a policy only to pages, so a
  // file under /book/ getting the /book/ policy changes nothing).
  for (const rel of files.filter((f) => !f.endsWith('.html'))) {
    const got = at(urlPathFor(rel));
    if (got.includes(',') || !/frame-ancestors 'none'/.test(got)) throw new Error(`${name}: ${rel} would get the policy "${got}"`);
  }
  // The *.pages.dev copies (project address and previews): every file says
  // noindex there, with the same policy as on the custom address; on the
  // custom address nothing does (only the billing address is noindex
  // everywhere, by its own /* rule).
  if (opts.pagesDevNoindex) {
    for (const rel of files) {
      const p = urlPathFor(rel);
      const own = headersAt(all, p);
      if (/noindex/i.test(own.get('x-robots-tag') || '')) throw new Error(`${name}: ${p} would say noindex on ${APP_HOST}`);
      for (const host of PAGES_DEV_HOSTS) {
        const dev = headersAt(all, p, host);
        if (!/noindex/i.test(dev.get('x-robots-tag') || '')) throw new Error(`${name}: ${p} on ${host} would not say noindex`);
        if ((dev.get('content-security-policy') || '') !== (own.get('content-security-policy') || '')) throw new Error(`${name}: ${p} on ${host} would get a different policy`);
      }
    }
  }
  await fs.writeFile(path.join(dir, '_headers'), text);
  return { mirrored: mirrored.size, pages: pages.length, notes };
}

async function digestOf(dirs) {
  const h = crypto.createHash('sha256');
  for (const [label, dir] of dirs) {
    for (const rel of await listFiles(dir)) {
      const bytes = await fs.readFile(path.join(dir, rel));
      h.update(`${label}/${rel}\0${crypto.createHash('sha256').update(bytes).digest('hex')}\n`);
    }
  }
  return h.digest('hex');
}

async function sameBytes(a, b) {
  const [x, y] = await Promise.all([fs.readFile(a), fs.readFile(b)]);
  return x.equals(y);
}

export async function split(siteDir, outDir, { billing = 'inside', configDir = CONFIG_DIR } = {}) {
  if (!['inside', 'separate'].includes(billing)) throw new Error(`--billing must be inside or separate, not ${billing}`);
  const files = await listFiles(siteDir);
  for (const f of ['index.html', '404.html', ...APP_LINK_FILES]) {
    if (!files.includes(f)) throw new Error(`the built site has no ${f}`);
  }
  // A control file or folder anywhere in the path: Cloudflare runs a
  // _worker.js FILE or FOLDER (_worker.js/index.js) as server code in front
  // of every page, /owner/ and /pro/ included, and reads _routes.json,
  // _headers and _redirects as settings. Only cloudflare/ may add the last two.
  const control = files.find((f) => CONTROL_PATH.test(f));
  if (control) {
    throw new Error(`the built site has a Cloudflare control file (${control}); only cloudflare/ may add one`);
  }
  if (files.some((f) => f === 'functions' || f.startsWith('functions/'))) {
    throw new Error('a functions/ folder would run as server code on Cloudflare');
  }

  await fs.rm(outDir, { recursive: true, force: true });
  const appDir = path.join(outDir, 'app');
  const billDir = path.join(outDir, 'billing');
  const separate = billing === 'separate';

  for (const rel of files) {
    if (GITHUB_ONLY.includes(rel)) continue;
    if (separate && isBilling(rel)) continue;
    await copy(path.join(siteDir, rel), path.join(appDir, rel));
  }

  // No page on app.booknstyle.com leads to a billing page, on either address
  // (the Google Play rule; scripts/billing-guard.mjs), checked before the
  // control files are added (_redirects names the billing paths on purpose).
  // With the billing pages inside, the guard's own rule (each may link to
  // itself) applies as on GitHub Pages.
  await assertNoLinksToBilling(appDir);

  // The sign-out from the old billing address (scripts/billing-signout.mjs):
  // on every app page, first, once the billing pages are separate; on none
  // while they are inside (it would sign pros out of /pro/ there).
  const signout = [];
  for (const rel of (await listFiles(appDir)).filter((f) => f.endsWith('.html'))) {
    const problem = signoutProblem(rel, await fs.readFile(path.join(appDir, rel), 'utf8'), separate);
    if (problem) signout.push(`${rel}: ${problem}`);
  }
  if (signout.length) throw new Error(`billing sign-out (CLOUDFLARE_BILLING and the build's BILLING_SEPARATE must agree):\n  ${signout.slice(0, 10).join('\n  ')}`);

  const appHeaders = await fs.readFile(path.join(configDir, '_headers.app'), 'utf8');
  const appCsp = await writeHeaders(appDir, appHeaders, '_headers.app', { pagesDevNoindex: true });

  if (separate) {
    const appRedirects = await fs.readFile(path.join(configDir, '_redirects.app'), 'utf8');
    const rules = redirectRules(appRedirects);
    for (const d of BILLING_DIRS) {
      for (const from of [`/${d}`, `/${d}/*`]) {
        const r = rules.find((x) => x[0] === from);
        if (!r || !r[1].startsWith(`https://${BILLING_HOST}/${d}/`)) throw new Error(`_redirects.app must forward ${from} to ${BILLING_HOST}`);
      }
    }
    await fs.writeFile(path.join(appDir, '_redirects'), appRedirects);
  }

  for (const d of BILLING_DIRS) {
    if (!files.some((f) => under(f, d))) throw new Error(`the built site has no ${d}/ page`);
  }
  for (const rel of files) {
    if (isBilling(rel) || BILLING_SHARED.some((s) => under(rel, s))) {
      await copy(path.join(siteDir, rel), path.join(billDir, rel));
    }
  }
  await copy(path.join(configDir, '_redirects.billing'), path.join(billDir, '_redirects'));
  await copy(path.join(configDir, 'billing-404.html'), path.join(billDir, '404.html'));
  const billHeaders = await fs.readFile(path.join(configDir, '_headers.billing'), 'utf8');
  const billCsp = await writeHeaders(billDir, billHeaders, '_headers.billing');
  for (const rel of (await listFiles(billDir)).filter((f) => f.endsWith('.html'))) {
    if ((await fs.readFile(path.join(billDir, rel), 'utf8')).includes(SIGNOUT_MARK)) throw new Error(`${BILLING_HOST}: ${rel} must never sign itself out`);
  }

  // Checks on what will be uploaded.
  // 1. Nothing lost or changed: every file of the site is on
  //    app.booknstyle.com, except the billing pages once they have moved,
  //    which are on billing.booknstyle.com (and always are).
  const appFiles = await listFiles(appDir);
  const billFiles = await listFiles(billDir);
  for (const rel of files) {
    if (GITHUB_ONLY.includes(rel)) continue;
    const inApp = appFiles.includes(rel);
    const inBill = billFiles.includes(rel);
    const wantApp = !(separate && isBilling(rel));
    if (inApp !== wantApp || (isBilling(rel) && !inBill)) throw new Error(`${rel} is not where it belongs in the upload`);
    // (The billing address's own 404.html is not the site's.)
    const billCopy = inBill && (isBilling(rel) || BILLING_SHARED.some((x) => under(rel, x)));
    for (const [has, dir] of [[inApp, appDir], [billCopy, billDir]]) {
      if (has && !(await sameBytes(path.join(siteDir, rel), path.join(dir, rel)))) throw new Error(`${rel} changed on the way`);
    }
  }
  // 2. The app-opening files are on app.booknstyle.com only.
  for (const f of APP_LINK_FILES) {
    if (!appFiles.includes(f)) throw new Error(`${f} is missing from app.booknstyle.com`);
    if (billFiles.includes(f)) throw new Error(`${f} must never be on ${BILLING_HOST} (the app would open billing links)`);
  }
  // 3. Cloudflare's limits.
  for (const [label, list, dir] of [['app', appFiles, appDir], ['billing', billFiles, billDir]]) {
    if (list.length > LIMITS.files) throw new Error(`${label}: ${list.length} files, over Cloudflare's ${LIMITS.files}`);
    for (const rel of list) {
      const { size } = await fs.stat(path.join(dir, rel));
      if (size > LIMITS.fileBytes) throw new Error(`${label}: ${rel} is over 25 MiB`);
    }
  }

  // One digest per Cloudflare project. The upload job puts it in that
  // upload's message and skips a project only when the upload Cloudflare is
  // serving NOW carries the same one (scripts/cloudflare-live.mjs).
  const appDigest = await digestOf([[`app ${billing}`, appDir]]);
  const billingDigest = await digestOf([['billing', billDir]]);
  const digest = await digestOf([['app', appDir], ['billing', billDir]]);
  await fs.writeFile(path.join(outDir, 'digest.txt'), `${billing}\n${digest}\n`);
  await fs.writeFile(path.join(outDir, 'app.digest'), `${appDigest}\n`);
  await fs.writeFile(path.join(outDir, 'billing.digest'), `${billingDigest}\n`);
  return { billing, appFiles: appFiles.length, billingFiles: billFiles.length, digest, appDigest, billingDigest, appCsp, billCsp };
}

async function main(argv) {
  const args = argv.slice(2);
  const flag = args.find((a) => a.startsWith('--billing='));
  const pos = args.filter((a) => !a.startsWith('--'));
  if (pos.length !== 2 || args.some((a) => a.startsWith('--') && a !== flag)) {
    console.error('usage: node scripts/cloudflare-split.mjs <site dir> <out dir> [--billing=inside|separate]');
    return 2;
  }
  try {
    const r = await split(path.resolve(pos[0]), path.resolve(pos[1]), { billing: flag ? flag.split('=')[1] : 'inside' });
    console.log(`Cloudflare upload ready (billing ${r.billing}): app ${r.appFiles} files, billing ${r.billingFiles} files, digest ${r.digest}`);
    console.log(`Page policies sent as headers: app ${r.appCsp.mirrored} of ${r.appCsp.pages} pages, billing ${r.billCsp.mirrored} of ${r.billCsp.pages} (404 pages and unknown addresses as listed in cloudflare/README.md)`);
    for (const n of [...r.appCsp.notes, ...r.billCsp.notes]) console.log(`note: ${n}`);
    return 0;
  } catch (e) {
    console.error(`cloudflare-split: ${e.message}`);
    await fs.rm(path.resolve(pos[1]), { recursive: true, force: true });
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv);
}
