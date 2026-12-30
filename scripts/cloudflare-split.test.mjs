// Tests for cloudflare-split.mjs and the files in cloudflare/. Run from web/links:
//   node --test scripts/cloudflare-split.test.mjs
// No network, no dependencies. scripts/ is never published.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_LINK_FILES, BILLING_DIRS, CONFIG_DIR, LIMITS_POLICY, checkHeaderPolicy, headerPolicy, headerRules, headersAt, listFiles,
  metaPolicy, covers, pageHeaderRules, parseHeaders, redirectRules, split, PAGES_DEV_HOSTS, ruleRegex,
} from './cloudflare-split.mjs';
import { addSignout, addSignoutToSite, SIGNOUT_MARK } from './billing-signout.mjs';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AASA = '{"applinks":{"details":[{"appIDs":["M364RT3G4J.com.booknstyle.app"],"components":[{"/":"/book/*"}]}]}}\n';
const LINKS = '[{"relation":["delegate_permission/common.handle_all_urls"]}]\n';
const page = (body) => `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>t</title></head><body>${body}</body></html>`;

// A small built site shaped like _site.
async function fakeSite(extra = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-split-site-'));
  const files = {
    'index.html': page('home'),
    '404.html': page('not found'),
    'CNAME': 'app.booknstyle.com\n',
    '.nojekyll': '',
    '.well-known/apple-app-site-association': AASA,
    '.well-known/assetlinks.json': LINKS,
    '.well-known/security.txt': 'Contact: mailto:support@booknstyle.com\n',
    'assets/editorial.css': 'body{}',
    'assets/webfonts/inter-latin.woff2': 'font',
    'img/mark.png': 'png',
    'img/app-store.png': 'png',
    'book/nia-carter.html': page('<a href="/book/leo">Leo</a>'),
    'book/shop-one/index.html': page('shop'),
    'book/shop-one/pro-two.html': page('pro at shop'),
    'og/nia-carter.png': 'png',
    'join/index.html': page('join'),
    'get/index.html': page('get'),
    'payouts/done/index.html': page('done'),
    'pro/index.html': page('<script src="/pro/app.js"></script>'),
    'pro/app.js': "var PAGE_URL = 'https://app.booknstyle.com/pro/';",
    'shop-plan/index.html': page('<script src="/shop-plan/app.js"></script>'),
    'shop-plan/app.js': "var PAGE_URL = 'https://app.booknstyle.com/shop-plan/';",
    'owner/index.html': page('owner'),
    ...extra,
  };
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) continue;
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  return dir;
}
const tmpOut = () => fs.mkdtemp(path.join(os.tmpdir(), 'cf-split-out-'));

// The site as the build makes it for a billing mode: with billing separate
// (BILLING_SEPARATE=on), every page outside the billing folders signs pros
// out of the old address (scripts/billing-signout.mjs). A copy, so the same
// site can also be split inside.
const SIGNOUT = { supabaseUrl: 'https://ebrxekhmlxlccuvcwiwb.supabase.co', key: 'sb_publishable_testkey' };
async function built(site, billing) {
  if (billing !== 'separate') return site;
  const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-split-sep-'));
  await fs.cp(site, copy, { recursive: true });
  await addSignoutToSite(copy, SIGNOUT);
  return copy;
}

test('inside: every file of the site, byte for byte, plus _headers only; billing built beside it', async () => {
  const site = await fakeSite();
  const out = await tmpOut();
  const r = await split(site, out);
  const app = await listFiles(path.join(out, 'app'));
  const want = (await listFiles(site)).filter((f) => f !== 'CNAME' && f !== '.nojekyll');
  assert.deepEqual(app, [...want, '_headers'].sort());
  for (const rel of want) {
    assert.ok((await fs.readFile(path.join(site, rel))).equals(await fs.readFile(path.join(out, 'app', rel))), rel);
  }
  await assert.rejects(fs.stat(path.join(out, 'app', '_redirects')), 'no forwards while the billing pages are inside');
  // billing.booknstyle.com can be set up and checked before the forwards start.
  const bill = await listFiles(path.join(out, 'billing'));
  assert.equal(r.billingFiles, bill.length);
  for (const f of ['pro/index.html', 'pro/app.js', 'shop-plan/index.html', 'owner/index.html', '404.html', '_headers', '_redirects']) assert.ok(bill.includes(f), f);
  for (const f of APP_LINK_FILES) assert.ok(!bill.includes(f), `${f} never on billing`);
  assert.match(await fs.readFile(path.join(out, 'digest.txt'), 'utf8'), /^inside\n[0-9a-f]{64}\n$/);
});

test('separate: billing pages move, old paths forward, app-opening files stay on app only', async () => {
  const site = await built(await fakeSite(), 'separate');
  const out = await tmpOut();
  await split(site, out, { billing: 'separate' });
  const app = await listFiles(path.join(out, 'app'));
  const bill = await listFiles(path.join(out, 'billing'));
  for (const d of BILLING_DIRS) {
    assert.ok(!app.some((f) => f.startsWith(d + '/')), `${d}/ left app.booknstyle.com`);
    assert.ok(bill.some((f) => f.startsWith(d + '/')), `${d}/ is on billing`);
  }
  for (const f of APP_LINK_FILES) {
    assert.ok(app.includes(f), f);
    assert.ok(!bill.includes(f), `${f} never on billing`);
  }
  assert.deepEqual(bill.sort(), [
    '.well-known/security.txt', '404.html', '_headers', '_redirects', 'assets/editorial.css', 'assets/webfonts/inter-latin.woff2',
    'img/mark.png', 'owner/index.html', 'pro/app.js', 'pro/index.html', 'shop-plan/app.js', 'shop-plan/index.html',
  ].sort());
  const redirects = redirectRules(await fs.readFile(path.join(out, 'app', '_redirects'), 'utf8'));
  for (const d of BILLING_DIRS) {
    assert.deepEqual(redirects.find((r) => r[0] === `/${d}`), [`/${d}`, `https://billing.booknstyle.com/${d}/`, '302']);
    assert.deepEqual(redirects.find((r) => r[0] === `/${d}/*`), [`/${d}/*`, `https://billing.booknstyle.com/${d}/:splat`, '302']);
  }
  // Nothing on app.booknstyle.com but these forwards.
  assert.equal(redirects.length, 6);
  // The billing 404 page has no script and no link to a plan.
  const nf = await fs.readFile(path.join(out, 'billing', '404.html'), 'utf8');
  assert.doesNotMatch(nf, /<script/i);
  assert.doesNotMatch(nf.replace(/<!--[\s\S]*?-->/g, ''), /\/pro\/|\/shop-plan\//);
  assert.match(await fs.readFile(path.join(out, 'digest.txt'), 'utf8'), /^separate\n/);
});

test('the digest changes with any byte and only then', async () => {
  const site = await fakeSite();
  const [o1, o2, o3] = [await tmpOut(), await tmpOut(), await tmpOut()];
  const a = await split(site, o1);
  const b = await split(site, o2);
  assert.equal(a.digest, b.digest);
  await fs.writeFile(path.join(site, 'book/nia-carter.html'), page('changed'));
  const c = await split(site, o3);
  assert.notEqual(a.digest, c.digest);
  const d = await split(await built(site, 'separate'), o3, { billing: 'separate' });
  assert.notEqual(c.digest, d.digest);
});

test('refuses a site that would break app links or run code on Cloudflare', async () => {
  const cases = [
    [{ '.well-known/apple-app-site-association': null }, /apple-app-site-association/],
    [{ '.well-known/assetlinks.json': null }, /assetlinks/],
    [{ '404.html': null }, /404\.html/],
    [{ '_headers': '/*\n  X: y\n' }, /control file/],
    [{ 'book/_redirects': '/a /b 301\n' }, /control file/],
    [{ '_worker.js': 'export default {}' }, /control file/],
    // The folder form: Cloudflare runs _worker.js/index.js as server code too.
    [{ '_worker.js/index.js': 'export default {}' }, /control file \(_worker\.js\/index\.js\)/],
    [{ 'book/_worker.js/index.js': 'export default {}' }, /control file/],
    [{ '_routes.json': '{}' }, /control file/],
    [{ 'join/_routes.json/x': '{}' }, /control file/],
    [{ 'assets/_headers/x.txt': 'x' }, /control file/],
    [{ 'functions/api.js': 'x' }, /functions/],
    [{ 'book/x.html': page('<a href="https://billing.booknstyle.com/pro/">plan</a>') }, /billing page/],
    [{ 'join/index.html': page('<a href="/shop-plan/">plan</a>') }, /billing page/],
  ];
  for (const [extra, re] of cases) {
    const site = await fakeSite(extra);
    for (const billing of ['inside', 'separate']) {
      await assert.rejects(split(await built(site, billing), await tmpOut(), { billing }), re, `${JSON.stringify(Object.keys(extra))} ${billing}`);
    }
  }
  const noOwner = await fakeSite({ 'owner/index.html': null });
  for (const billing of ['inside', 'separate']) await assert.rejects(split(await built(noOwner, billing), await tmpOut(), { billing }), /owner\/ page/);
  await assert.rejects(split(await fakeSite(), await tmpOut(), { billing: 'elsewhere' }), /inside or separate/);
});

test('the header policy only ever adds limits', () => {
  const ok = `/*\n  Strict-Transport-Security: max-age=31536000\n  Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'\n`;
  checkHeaderPolicy(ok, 't');
  assert.throws(() => checkHeaderPolicy(ok.replace("base-uri 'none'", "script-src 'self'"), 't'), /only add limits/);
  assert.throws(() => checkHeaderPolicy(ok.replace("base-uri 'none'", "default-src 'self'"), 't'), /only add limits/);
  assert.throws(() => checkHeaderPolicy(ok.replace("frame-ancestors 'none'", "frame-ancestors 'self'"), 't'), /frame-ancestors 'none'/);
  assert.throws(() => checkHeaderPolicy(ok.replace(/ {2}Strict.*\n/, ''), 't'), /Strict-Transport-Security/);
  assert.throws(() => checkHeaderPolicy(ok.replace('max-age=31536000', 'max-age=600'), 't'), /Strict-Transport-Security/);
  assert.throws(() => checkHeaderPolicy(`/*\n  Strict-Transport-Security: max-age=31536000\n`, 't'), /no Content-Security-Policy/);
  assert.throws(() => checkHeaderPolicy(ok + `  X-Thing: ${'a'.repeat(2001)}\n`, 't'), /longer than/);
  assert.throws(() => checkHeaderPolicy(ok + Array.from({ length: 100 }, (_, i) => `/p${i}\n  X: y\n`).join(''), 't'), /more than 100 rules/);
});

test('the real cloudflare/ files', async () => {
  const app = await fs.readFile(path.join(CONFIG_DIR, '_headers.app'), 'utf8');
  const bill = await fs.readFile(path.join(CONFIG_DIR, '_headers.billing'), 'utf8');
  checkHeaderPolicy(app, '_headers.app');
  checkHeaderPolicy(bill, '_headers.billing');
  // Real security headers on every address.
  for (const text of [app, bill]) {
    assert.match(text, /^\/\*\n(?: {2}.+\n)*? {2}X-Frame-Options: DENY$/m);
    assert.match(text, /^ {2}X-Content-Type-Options: nosniff$/m);
    assert.match(text, /^ {2}Referrer-Policy: strict-origin-when-cross-origin$/m);
    assert.match(text, /^ {2}Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; object-src 'none'$/m);
    assert.match(text, /^ {2}Strict-Transport-Security: max-age=31536000$/m);
    // No preload, no subdomains: booknstyle.com's other addresses decide for themselves.
    assert.doesNotMatch(text, /preload|includeSubDomains/i);
  }
  // The app-opening files are JSON on app.booknstyle.com.
  assert.match(app, /^\/\.well-known\/apple-app-site-association\n {2}Content-Type: application\/json$/m);
  assert.match(app, /^\/\.well-known\/assetlinks\.json\n {2}Content-Type: application\/json$/m);
  assert.doesNotMatch(bill, /apple-app-site-association|assetlinks/);
  // The billing address is never in a search engine.
  assert.match(bill, /^ {2}X-Robots-Tag: noindex$/m);
  assert.ok(headerRules(app).length <= 100);
  // Forwards: query strings ride along (Cloudflare keeps them), 302 only.
  const fwd = redirectRules(await fs.readFile(path.join(CONFIG_DIR, '_redirects.app'), 'utf8'));
  assert.ok(fwd.every((r) => r[2] === '302' && r[1].startsWith('https://billing.booknstyle.com/')));
  // Exact paths before splats (Cloudflare's advice).
  const firstSplat = fwd.findIndex((r) => r[0].includes('*'));
  assert.ok(fwd.slice(firstSplat).every((r) => r[0].includes('*')));
  const billFwd = redirectRules(await fs.readFile(path.join(CONFIG_DIR, '_redirects.billing'), 'utf8'));
  assert.deepEqual(billFwd.map((r) => r[1]), ['https://booknstyle.com/', 'https://booknstyle.com/']);
  // wrangler at one exact version.
  const pkg = JSON.parse(await fs.readFile(path.join(CONFIG_DIR, 'package.json'), 'utf8'));
  assert.match(pkg.dependencies.wrangler, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(await fs.readFile(path.join(CONFIG_DIR, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/wrangler'].version, pkg.dependencies.wrangler);
  assert.ok(lock.packages['node_modules/@cloudflare/workerd-linux-64'], 'the lock has the Linux build the upload job needs');
});

test('the real site source splits cleanly both ways', async () => {
  // The source folder stands in for _site (generate.mjs copies it the same
  // way, leaving out what it never publishes).
  const site = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-split-real-'));
  const skip = new Set(['_site', '_cf', 'node_modules', 'scripts', '.github', 'package.json', 'package-lock.json', '.gitignore', '.git', 'fonts', 'README.md', 'cloudflare']);
  async function copyDir(from, to) {
    await fs.mkdir(to, { recursive: true });
    for (const e of await fs.readdir(from, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      if (e.isDirectory()) await copyDir(path.join(from, e.name), path.join(to, e.name));
      else await fs.copyFile(path.join(from, e.name), path.join(to, e.name));
    }
  }
  await copyDir(SITE_DIR, site);
  const gen = await fs.readFile(path.join(SITE_DIR, 'scripts', 'generate.mjs'), 'utf8');
  const notPublished = /const NOT_PUBLISHED = new Set\(\[([^\]]*)\]\)/.exec(gen)[1];
  for (const name of skip) assert.ok(notPublished.includes(`'${name}'`), `generate.mjs leaves ${name} out`);
  const [o1, o2] = [await tmpOut(), await tmpOut()];
  await split(site, o1);
  await split(await built(site, 'separate'), o2, { billing: 'separate' });
  const control = new Set(['_headers', '_redirects']);
  const inside = (await listFiles(path.join(o1, 'app'))).filter((f) => !control.has(f));
  const sepApp = (await listFiles(path.join(o2, 'app'))).filter((f) => !control.has(f));
  const sepBill = (await listFiles(path.join(o2, 'billing'))).filter((f) => !control.has(f) && f !== '404.html');
  assert.ok(inside.length > 10);
  // Every file is still published somewhere, and the billing pages are real.
  assert.deepEqual([...new Set([...sepApp, ...sepBill])].sort(), inside);
  for (const f of ['pro/index.html', 'pro/app.js', 'shop-plan/index.html', 'shop-plan/app.js', 'owner/index.html']) assert.ok(sepBill.includes(f), f);
  // Every page folder of the source goes where it belongs: the owner's video
  // review with the billing pages, everything clients and pros open from a
  // link, an ad or an email on app.booknstyle.com.
  assert.ok(sepBill.includes('owner/videos/index.html') && !sepApp.includes('owner/videos/index.html'));
  for (const f of ['get/index.html', 'get/pro/index.html', 'get/pro/chair.mp4', 'join/index.html', 'sign/index.html', 'sign/sign.js', 'restore/index.html',
    'payouts/done/index.html', 'payouts/again/index.html', 'book/app.html', 'assets/signature.js']) assert.ok(sepApp.includes(f), f);
  // What each page loads from its own address is really there, on both.
  for (const [root, list] of [[path.join(o2, 'app'), sepApp], [path.join(o2, 'billing'), sepBill]]) {
    for (const rel of list.filter((f) => f.endsWith('.html'))) {
      const html = (await fs.readFile(path.join(root, rel), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
      for (const m of html.matchAll(/<(?:script|link|img|source|video)\b[^>]*?\s(?:src|href|poster)="(\/[^"/][^"?#]*)/g)) {
        if (/rel="canonical"/.test(m[0])) continue;
        assert.ok(list.includes(m[1].slice(1)), `${rel} loads ${m[1]}, which is not on its address`);
      }
    }
  }
  // A sign-in link comes back to the address the page is on.
  for (const d of ['pro', 'shop-plan']) {
    const line = /var PAGE_URL = (.*);/.exec(await fs.readFile(path.join(site, d, 'app.js'), 'utf8'))[1];
    const url = (hostname) => new Function('location', `return ${line}`)({ hostname });
    assert.equal(url('billing.booknstyle.com'), `https://billing.booknstyle.com/${d}/`);
    for (const h of ['app.booknstyle.com', 'booknstyle-billing.pages.dev', 'billing.booknstyle.com.evil.test']) assert.equal(url(h), `https://app.booknstyle.com/${d}/`);
  }
});

// ---- Each page's own policy as a header ----

const withPolicy = (policy, body = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>t</title></head><body>${body}</body></html>`;
const TEMPLATE = "default-src 'none'; script-src 'sha256-AAA=' 'sha256-BBB='; style-src 'self'; img-src 'self' https://ebrxekhmlxlccuvcwiwb.supabase.co; connect-src https://ebrxekhmlxlccuvcwiwb.supabase.co; base-uri 'none'; form-action 'none'";
const RESET = "default-src 'none'; script-src 'sha256-RRR='; style-src 'self'; connect-src https://ebrxekhmlxlccuvcwiwb.supabase.co; base-uri 'none'; form-action 'none'";
const OLD_HANDLE = (h) => `default-src 'none'; script-src 'sha256-${h}='; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'`;
const JOIN = "default-src 'none'; script-src 'sha256-JJJ='; style-src 'self'; img-src 'self'";

test('headerPolicy: the page policy, only tighter, with frame-ancestors none', () => {
  assert.equal(headerPolicy(TEMPLATE), `${TEMPLATE}; object-src 'none'; frame-ancestors 'none'`);
  assert.equal(headerPolicy("default-src 'self'"), "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
  // A page's own frame-ancestors (ignored in <meta>) never loosens the header.
  assert.equal(headerPolicy("default-src 'none'; frame-ancestors *; base-uri 'none'; object-src 'none'"), "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
  // Not mirrored: nothing to mirror, or a directive that acts only in a header.
  assert.equal(headerPolicy(null), null);
  assert.equal(headerPolicy("default-src 'none'; sandbox"), null);
  assert.equal(headerPolicy("default-src 'none'; report-uri https://x.test/r"), null);
  assert.equal(metaPolicy(withPolicy('default-src &#39;none&#39;')), "default-src 'none'");
  assert.equal(metaPolicy('<html><head></head></html>'), null);
});

test('headersAt follows Cloudflare: file order, "!" removes, a second value is appended', () => {
  const rules = parseHeaders("/*\n  Content-Security-Policy: a\n  X-Frame-Options: DENY\n/book/*\n  Content-Security-Policy: b\n/book/x\n  ! Content-Security-Policy\n  Content-Security-Policy: c\n");
  assert.equal(headersAt(rules, '/').get('content-security-policy'), 'a');
  // Without "!" Cloudflare joins them: two policies, the reason every generated rule removes first.
  assert.equal(headersAt(rules, '/book/y').get('content-security-policy'), 'a, b');
  assert.equal(headersAt(rules, '/book/x').get('content-security-policy'), 'c');
  assert.equal(headersAt(rules, '/book/x').get('x-frame-options'), 'DENY');
  assert.throws(() => parseHeaders('/a\n  X: 1\n/a\n  Y: 2\n'), /two rules/);
  assert.throws(() => parseHeaders('/a\n  X: 1\n  x: 2\n'), /twice/);
});

async function policySite(extra = {}) {
  return fakeSite({
    'index.html': withPolicy(TEMPLATE, 'home'),
    '404.html': withPolicy(TEMPLATE, 'not found'),
    'book/nia-carter.html': withPolicy(TEMPLATE, 'nia'),
    'book/shop-one/index.html': withPolicy(TEMPLATE, 'shop'),
    'book/shop-one/pro-two.html': withPolicy(TEMPLATE, 'pro two'),
    'book/app.html': withPolicy(RESET, 'reset'),
    'book/old-name.html': withPolicy(OLD_HANDLE('OLD1'), 'moved'),
    'book/plain.html': '<!DOCTYPE html><html><head><title>p</title></head><body>no policy</body></html>',
    'join/index.html': withPolicy(JOIN, 'join'),
    ...extra,
  });
}

test("every page gets exactly its own policy as a header, unknown /book/ addresses get 404.html's", async () => {
  const source = await policySite();
  for (const billing of ['inside', 'separate']) {
    const site = await built(source, billing);
    const out = await tmpOut();
    const r = await split(site, out, { billing });
    const text = await fs.readFile(path.join(out, 'app', '_headers'), 'utf8');
    const rules = parseHeaders(text);
    const csp = (p) => headersAt(rules, p).get('content-security-policy');
    // Inside, the source policies; separate, the same pages plus the sign-out
    // script's hash and its two addresses (read back from the built page).
    const sep = billing === 'separate';
    const own = async (rel, src) => (sep ? headerPolicy(metaPolicy(await fs.readFile(path.join(site, rel), 'utf8'))) : headerPolicy(src));
    if (sep) assert.notEqual(await own('index.html'), headerPolicy(TEMPLATE));
    assert.equal(csp('/'), await own('index.html', TEMPLATE));
    assert.equal(csp('/book/nia-carter'), await own('book/nia-carter.html', TEMPLATE));
    assert.equal(csp('/book/shop-one/'), await own('book/shop-one/index.html', TEMPLATE));
    assert.equal(csp('/book/shop-one/pro-two'), await own('book/shop-one/pro-two.html', TEMPLATE));
    // A pro who joined minutes ago: 404.html at their address, its own policy.
    assert.equal(csp('/book/just-joined'), await own('404.html', TEMPLATE));
    assert.equal(csp('/book/app'), await own('book/app.html', RESET));
    assert.equal(csp('/book/old-name'), await own('book/old-name.html', OLD_HANDLE('OLD1')));
    assert.equal(csp('/book/plain'), LIMITS_POLICY);
    assert.equal(csp('/join/'), await own('join/index.html', JOIN));
    assert.equal(csp('/zz-unknown'), LIMITS_POLICY);
    assert.equal(csp('/.well-known/assetlinks.json'), LIMITS_POLICY);
    assert.equal(headersAt(rules, '/.well-known/apple-app-site-association').get('content-type'), 'application/json');
    // The fixed part is first and unchanged; the rest is generated.
    const fixed = await fs.readFile(path.join(CONFIG_DIR, '_headers.app'), 'utf8');
    assert.ok(text.startsWith(fixed.replace(/\n*$/, '\n')));
    assert.ok(rules.length <= 100);
    for (const rule of rules.slice(parseHeaders(fixed).length)) assert.deepEqual(rule.unset, ['Content-Security-Policy']);
    assert.deepEqual(r.appCsp.notes, []);
    // Only pages whose bytes went up unchanged: the header comes from the page.
    assert.ok((await fs.readFile(path.join(out, 'app', 'book/app.html'))).equals(await fs.readFile(path.join(site, 'book/app.html'))));
    // The billing address: its three pages mirrored, its own 404 page and the rest only the limits.
    const brules = parseHeaders(await fs.readFile(path.join(out, 'billing', '_headers'), 'utf8'));
    assert.equal(headersAt(brules, '/pro/').get('content-security-policy'), headerPolicy("default-src 'none'"));
    assert.equal(headersAt(brules, '/zz-unknown').get('content-security-policy'), LIMITS_POLICY);
    if (billing === 'separate') assert.equal(csp('/pro/'), LIMITS_POLICY, 'the forward itself');
    else assert.equal(csp('/pro/'), headerPolicy("default-src 'none'"));
  }
});

test('too many /book/ exceptions: those pages keep only the limits, never a wrong policy', async () => {
  const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`book/old-${i}.html`, withPolicy(OLD_HANDLE(`H${i}`), 'moved')]));
  const site = await policySite(many);
  const out = await tmpOut();
  const r = await split(site, out);
  assert.match(r.appCsp.notes.join(' '), /keep only the limits/);
  const rules = parseHeaders(await fs.readFile(path.join(out, 'app', '_headers'), 'utf8'));
  assert.ok(rules.length <= 100);
  for (const p of ['/book/nia-carter', '/book/old-7', '/book/app', '/book/just-joined']) {
    assert.equal(headersAt(rules, p).get('content-security-policy'), LIMITS_POLICY, p);
  }
  assert.equal(headersAt(rules, '/').get('content-security-policy'), headerPolicy(TEMPLATE));
});

// ---- @name links and pages at old names (Dec 30 2026) ----

const MOVED = OLD_HANDLE('MOVED');
// The booking page's real policy allows its own <style>.
const BOOK = TEMPLATE.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
const bookPages = Object.fromEntries(['index.html', '404.html', 'book/nia-carter.html', 'book/shop-one/index.html', 'book/shop-one/pro-two.html'].map((f) => [f, withPolicy(BOOK, f)]));
const movedPage = (to) => withPolicy(MOVED, 'moved').replace('<html>', `<html data-to="/@${to}">`);

test('@name pages get their own policy at /@name and /%40name; an unknown name gets that of 404.html', async () => {
  const source = await policySite({
    ...bookPages,
    '@nia-carter.html': withPolicy(BOOK, 'nia'),
    'book/was-nia.html': movedPage('nia-carter'),
    '@was-nia.html': movedPage('nia-carter'),
    '@odd.html': withPolicy(OLD_HANDLE('ODD'), 'odd'),
  });
  for (const billing of ['inside', 'separate']) {
    const site = await built(source, billing);
    const out = await tmpOut();
    const r = await split(site, out, { billing });
    assert.deepEqual(r.appCsp.notes, []);
    const rules = parseHeaders(await fs.readFile(path.join(out, 'app', '_headers'), 'utf8'));
    const csp = (p) => headersAt(rules, p).get('content-security-policy');
    const own = async (rel) => headerPolicy(metaPolicy(await fs.readFile(path.join(site, rel), 'utf8')));
    for (const [p, rel] of [['/@nia-carter', '@nia-carter.html'], ['/%40nia-carter', '@nia-carter.html'], ['/@was-nia', '@was-nia.html'],
      ['/%40was-nia', '@was-nia.html'], ['/book/was-nia', 'book/was-nia.html'], ['/@just-joined', '404.html'], ['/%40just-joined', '404.html'], ['/book/just-joined', '404.html']]) {
      assert.ok(covers(csp(p), await own(rel)), `${billing} ${p}: ${csp(p)}`);
      assert.match(csp(p), /frame-ancestors 'none'/);
      assert.match(csp(p), /form-action 'none'/);
    }
    // One extra script hash only, and never the odd page's.
    assert.ok(csp('/@nia-carter').includes("'sha256-MOVED='"));
    assert.ok(!csp('/@nia-carter').includes('ODD'));
    for (const p of ['/@odd', '/%40odd']) assert.equal(csp(p), await own('@odd.html'));
    assert.ok(!rules.some((x) => x.path.includes('was-nia')), 'an old name needs no rule of its own');
  }
});

test('hundreds of old names still fit, with every page on its full policy', async () => {
  const many = {};
  for (let i = 0; i < 300; i++) { many[`book/old-${i}.html`] = movedPage(`new-${i}`); many[`@old-${i}.html`] = movedPage(`new-${i}`); }
  const out = await tmpOut();
  const r = await split(await policySite({ ...bookPages, ...many }), out);
  assert.deepEqual(r.appCsp.notes, []);
  const rules = parseHeaders(await fs.readFile(path.join(out, 'app', '_headers'), 'utf8'));
  assert.ok(rules.length < 40, String(rules.length));
  assert.ok(covers(headersAt(rules, '/@old-7').get('content-security-policy'), headerPolicy(MOVED)));
});

test('covers: only a header that blocks nothing the page allows', () => {
  const own = headerPolicy(TEMPLATE);
  assert.ok(covers(own, own));
  assert.ok(covers(own.replace("'sha256-AAA='", "'sha256-AAA=' 'sha256-NEW='"), own));
  assert.ok(!covers(own.replace("'sha256-AAA='", "'sha256-NEW='"), own), 'a stale hash');
  assert.ok(!covers(own.replace(/connect-src [^;]*; /, ''), own), 'a call the page makes');
  assert.ok(!covers(own.replace(/style-src [^;]*; /, ''), own));
  assert.ok(!covers(own, headerPolicy(TEMPLATE.replace("; form-action 'none'", ''))), 'a form the page may send');
  assert.ok(!covers(own.replace("; frame-ancestors 'none'", ''), own));
  assert.ok(!covers(`${own}, ${own}`, own.replace("frame-ancestors 'none'", "frame-ancestors 'none'; worker-src blob:")));
});

test("refuses a page whose script rules aren't strict", async () => {
  for (const bad of ["default-src 'none'; script-src 'unsafe-inline'", "script-src 'sha256-A=' 'strict-dynamic'", "default-src 'self' 'unsafe-eval'"]) {
    const site = await policySite({ 'book/nia-carter.html': withPolicy(bad) });
    await assert.rejects(split(site, await tmpOut()), /script rules must not allow/, bad);
  }
  assert.throws(() => pageHeaderRules([{ rel: 'join/index.html', meta: `default-src 'none'; img-src ${'https://a.test '.repeat(200)}` }], 4), /longer than 2000/);
});

// ---- Fixes after review (Dec 4 2026) ----

test('the billing sign-out matches the billing mode, on every app page, never on a billing page', async () => {
  const site = await policySite();
  // Separate without it (the build did not sign pros out): refused.
  await assert.rejects(split(site, await tmpOut(), { billing: 'separate' }), /does not sign pros out of the old billing address/);
  // Inside with it (it would sign pros out of /pro/ on this address): refused.
  const signed = await built(site, 'separate');
  await assert.rejects(split(signed, await tmpOut(), { billing: 'inside' }), /signs pros out of the billing pages while they are still on this address/);
  // Separate with it: fine, and every app page carries it as its first script.
  const out = await tmpOut();
  await split(signed, out, { billing: 'separate' });
  for (const rel of (await listFiles(path.join(out, 'app'))).filter((f) => f.endsWith('.html'))) {
    const html = await fs.readFile(path.join(out, 'app', rel), 'utf8');
    assert.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(html)[1], new RegExp(SIGNOUT_MARK), rel);
  }
  for (const rel of (await listFiles(path.join(out, 'billing'))).filter((f) => f.endsWith('.html'))) {
    assert.doesNotMatch(await fs.readFile(path.join(out, 'billing', rel), 'utf8'), new RegExp(SIGNOUT_MARK), rel);
  }
  // A billing page that signs itself out: refused both ways.
  const bad = await built(site, 'separate');
  await fs.writeFile(path.join(bad, 'pro/index.html'), addSignout(await fs.readFile(path.join(bad, 'pro/index.html'), 'utf8'), SIGNOUT));
  await assert.rejects(split(bad, await tmpOut(), { billing: 'separate' }), /must never sign itself out/);
  // One app page missed (a page added after the sign-out pass): refused.
  const missed = await built(site, 'separate');
  await fs.writeFile(path.join(missed, 'book/late.html'), withPolicy(TEMPLATE, 'late'));
  await assert.rejects(split(missed, await tmpOut(), { billing: 'separate' }), /book\/late\.html: billing separate, but this page does not sign/);
  // Not the first script: refused.
  const late = await built(site, 'separate');
  const nia = await fs.readFile(path.join(late, 'book/nia-carter.html'), 'utf8');
  await fs.writeFile(path.join(late, 'book/nia-carter.html'), nia.replace('<head>', '<head><script src="/x.js"></script>'));
  await assert.rejects(split(late, await tmpOut(), { billing: 'separate' }), /must be the first script/);
});

test('one digest per project: inside, separate, inside again', async () => {
  const site = await fakeSite();
  const runs = [];
  for (const billing of ['inside', 'separate', 'inside']) {
    const out = await tmpOut();
    const r = await split(await built(site, billing), out, { billing });
    assert.equal((await fs.readFile(path.join(out, 'app.digest'), 'utf8')).trim(), r.appDigest);
    assert.equal((await fs.readFile(path.join(out, 'billing.digest'), 'utf8')).trim(), r.billingDigest);
    runs.push(r);
  }
  assert.notEqual(runs[0].appDigest, runs[1].appDigest, 'separate is a different app upload');
  assert.equal(runs[0].appDigest, runs[2].appDigest, 'inside again is the same files as the first inside upload');
  // The billing address is the same files every time, so it uploads once.
  assert.equal(runs[0].billingDigest, runs[1].billingDigest);
  assert.equal(runs[1].billingDigest, runs[2].billingDigest);
});

test('the *.pages.dev copies say noindex; app.booknstyle.com never does', async () => {
  // Host rules, matched the way Cloudflare matches them.
  assert.ok(ruleRegex('https://:project.pages.dev/*').test('https://booknstyle-links.pages.dev/book/x'));
  assert.ok(!ruleRegex('https://:project.pages.dev/*').test('https://a1b2.booknstyle-links.pages.dev/'));
  assert.ok(ruleRegex('https://:version.:project.pages.dev/*').test('https://a1b2.booknstyle-links.pages.dev/'));
  assert.ok(!ruleRegex('https://:project.pages.dev/*').test('https://app.booknstyle.com/'));
  for (const billing of ['inside', 'separate']) {
    const out = await tmpOut();
    await split(await built(await policySite(), billing), out, { billing });
    const rules = parseHeaders(await fs.readFile(path.join(out, 'app', '_headers'), 'utf8'));
    for (const p of ['/', '/book/nia-carter', '/book/just-joined', '/.well-known/assetlinks.json', '/pro/']) {
      assert.equal(headersAt(rules, p).get('x-robots-tag'), null, `${p} on app.booknstyle.com`);
      for (const host of PAGES_DEV_HOSTS) {
        assert.equal(headersAt(rules, p, host).get('x-robots-tag'), 'noindex', `${p} on ${host}`);
        assert.equal(headersAt(rules, p, host).get('content-security-policy'), headersAt(rules, p).get('content-security-policy'));
      }
    }
  }
  // A noindex rule that would reach the real address is refused.
  const cfg = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-split-cfg-'));
  await fs.cp(CONFIG_DIR, cfg, { recursive: true, filter: (f) => !f.includes('node_modules') });
  const app = await fs.readFile(path.join(cfg, '_headers.app'), 'utf8');
  await fs.writeFile(path.join(cfg, '_headers.app'), app.replace('https://:project.pages.dev/*', 'https://:project.booknstyle.com/*'));
  await assert.rejects(split(await fakeSite(), await tmpOut(), { configDir: cfg }), /noindex on app\.booknstyle\.com/);
  await fs.writeFile(path.join(cfg, '_headers.app'), app.replace(/\nhttps:\/\/:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex\n/, '\n'));
  await assert.rejects(split(await fakeSite(), await tmpOut(), { configDir: cfg }), /on booknstyle-links\.pages\.dev would not say noindex/);
});
