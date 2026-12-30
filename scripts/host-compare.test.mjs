// Tests for host-compare.mjs with two pretend hosts (no network). Run from web/links:
//   node --test scripts/host-compare.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compare, isBillingPath, policyProblem, securityProblems, urlPathFor } from './host-compare.mjs';
import { headerPolicy } from './cloudflare-split.mjs';

const AASA = '{"applinks":{"details":[{"appIDs":["M364RT3G4J.com.booknstyle.app"],"components":[{"/":"/book/*"}]}]}}\n';
const LINKS = '[{"relation":["delegate_permission/common.handle_all_urls"]}]\n';
const FILES = {
  'index.html': '<!doctype html>home',
  '404.html': '<!doctype html>not found',
  'CNAME': 'app.booknstyle.com\n',
  '.well-known/apple-app-site-association': AASA,
  '.well-known/assetlinks.json': LINKS,
  'book/nia-carter.html': '<!doctype html>nia',
  'book/shop-one/index.html': '<!doctype html>shop',
  'book/shop-one/pro-two.html': '<!doctype html>pro two',
  'join/index.html': '<!doctype html>join',
  'pro/index.html': '<!doctype html>pro plan',
  'pro/app.js': 'var x;',
  'owner/index.html': '<!doctype html>owner',
  'owner/videos/index.html': '<!doctype html>videos',
  '@nia-carter.html': '<!doctype html>nia',
  'get/pro/film.mp4': 'film',
};

async function site() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'host-compare-'));
  for (const [rel, text] of Object.entries(FILES)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  return dir;
}

const SEC = {
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
};
const typeOf = (p) => p.includes('apple-app-site') ? 'application/octet-stream' : p.endsWith('.json') ? 'application/json; charset=utf-8' : p.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8';

// A host that behaves like GitHub Pages (kind 'github') or Cloudflare Pages
// (kind 'cloudflare', optionally with the billing pages moved).
function host(kind, files, { separate = false, tweak = () => null, noCode = false } = {}) {
  const serve = (p) => {
    const t = tweak(p);
    if (t) return t;
    const u = new URL(p, 'https://h.test');
    let pathName = decodeURIComponent(u.pathname);
    const cf = kind === 'cloudflare';
    const sec = cf ? SEC : {};
    if (cf && separate && /^\/(pro|shop-plan|owner)(\/|$)/.test(pathName)) {
      const d = pathName.split('/')[1];
      const rest = pathName.slice(d.length + 2);
      return { status: 302, headers: { location: `https://billing.booknstyle.com/${d}/${rest}${u.search}`, ...sec } };
    }
    if (cf && /^\/%40/.test(u.pathname) && noCode) pathName = '/none';
    const candidates = [];
    if (pathName.endsWith('/')) candidates.push(pathName.slice(1) + 'index.html');
    else {
      candidates.push(pathName.slice(1));
      candidates.push(pathName.slice(1) + '.html');
      if (files[pathName.slice(1) + '/index.html'] !== undefined && files[pathName.slice(1) + '.html'] === undefined) {
        return { status: cf ? 308 : 301, headers: { location: pathName + '/', ...sec } };
      }
    }
    if (cf && pathName.endsWith('.html') && files[pathName.slice(1)] !== undefined) {
      return { status: 308, headers: { location: pathName.slice(0, -5), ...sec } };
    }
    for (const c of candidates) {
      if (files[c] !== undefined) {
        const type = cf && c.startsWith('.well-known/apple') ? 'application/json' : typeOf(c);
        return { status: 200, body: files[c], headers: { 'content-type': type, ...sec } };
      }
    }
    return { status: 404, body: files['404.html'], headers: { 'content-type': 'text/html; charset=utf-8', ...sec } };
  };
  return serve;
}

function fetchFor(hosts) {
  return async (url) => {
    const u = new URL(url);
    const serve = hosts[u.origin];
    if (!serve) throw new Error(`no host ${u.origin}`);
    const r = serve(u.pathname + u.search);
    return new Response(r.body ?? '', { status: r.status, headers: r.headers });
  };
}

const OLD = 'https://old.test';
const NEW = 'https://new.test';
const BILL = 'https://bill.test';
const billingFiles = Object.fromEntries(Object.entries(FILES).filter(([k]) => /^(pro|shop-plan|owner)\//.test(k)));

test('address of each built file', () => {
  assert.equal(urlPathFor('index.html'), '/');
  assert.equal(urlPathFor('join/index.html'), '/join/');
  assert.equal(urlPathFor('book/nia-carter.html'), '/book/nia-carter');
  assert.equal(urlPathFor('book/shop-one/pro-two.html'), '/book/shop-one/pro-two');
  assert.equal(urlPathFor('.well-known/assetlinks.json'), '/.well-known/assetlinks.json');
  assert.equal(urlPathFor('og/nia-carter.png'), '/og/nia-carter.png');
  assert.ok(isBillingPath('/pro/?checkout=success'));
  assert.ok(isBillingPath('/owner'));
  assert.ok(!isBillingPath('/profile'));
  assert.ok(!isBillingPath('/book/pro'));
});

test('security headers are required', () => {
  assert.deepEqual(securityProblems(new Headers(SEC)), []);
  assert.equal(securityProblems(new Headers({})).length, 4);
  assert.deepEqual(securityProblems(new Headers({ ...SEC, 'x-frame-options': 'SAMEORIGIN' })), ['no X-Frame-Options DENY']);
});

test('the same site on both hosts passes, billing inside', async () => {
  const dir = await site();
  const r = await compare({ site: dir, oldBase: OLD, newBase: NEW, fetchImpl: fetchFor({ [OLD]: host('github', FILES), [NEW]: host('cloudflare', FILES) }) });
  assert.deepEqual(r.failures, []);
  assert.ok(r.checked >= 12);
  assert.ok(r.notes.some((n) => n.includes('/book/nia-carter.html')), 'the .html forward is a known note');
  assert.ok(r.notes.some((n) => n.startsWith('/get/pro/film.mp4: the new host sends films whole')), 'a film sent whole is named');
  // The @ written as %40 must answer with the same page.
  const r2 = await compare({ site: dir, oldBase: OLD, newBase: NEW, fetchImpl: fetchFor({ [OLD]: host('github', FILES), [NEW]: host('cloudflare', FILES, { noCode: true }) }) });
  assert.ok(r2.failures.some((f) => f.startsWith('/%40nia-carter:')));
});

test('billing inside, with the billing address set up beside it', async () => {
  const dir = await site();
  const hosts = { [OLD]: host('github', FILES), [NEW]: host('cloudflare', FILES), [BILL]: host('cloudflare', billingFiles) };
  const r = await compare({ site: dir, oldBase: OLD, newBase: NEW, billingNew: BILL, fetchImpl: fetchFor(hosts) });
  assert.deepEqual(r.failures, []);
  const stale = { ...hosts, [BILL]: host('cloudflare', { ...billingFiles, 'owner/index.html': 'stale' }) };
  const r2 = await compare({ site: dir, oldBase: OLD, newBase: NEW, billingNew: BILL, fetchImpl: fetchFor(stale) });
  assert.ok(r2.failures.some((f) => f.includes('/owner/')));
});

test('billing separate: forwards with the query string and the same bytes', async () => {
  const dir = await site();
  const hosts = { [OLD]: host('github', FILES), [NEW]: host('cloudflare', FILES, { separate: true }), [BILL]: host('cloudflare', billingFiles) };
  const r = await compare({ site: dir, oldBase: OLD, newBase: NEW, billing: 'separate', billingNew: BILL, fetchImpl: fetchFor(hosts) });
  assert.deepEqual(r.failures, []);
  await assert.rejects(compare({ site: dir, oldBase: OLD, newBase: NEW, billing: 'separate', fetchImpl: fetchFor(hosts) }), /billing-new/);
});

test('catches what would break links', async () => {
  const dir = await site();
  const run = async (tweak, opts = {}) => {
    const hosts = {
      [OLD]: host('github', FILES),
      [NEW]: host('cloudflare', FILES, { tweak, separate: !!opts.separate }),
      [BILL]: host('cloudflare', opts.billFiles ?? billingFiles, { tweak: opts.billTweak ?? (() => null) }),
    };
    return (await compare({ site: dir, oldBase: OLD, newBase: NEW, billing: opts.separate ? 'separate' : 'inside', billingNew: BILL, fetchImpl: fetchFor(hosts) })).failures;
  };
  const aasa = '/.well-known/apple-app-site-association';
  // The app-opening file forwarded, changed, or the wrong type.
  assert.ok((await run((p) => p === aasa ? { status: 301, headers: { location: '/x', ...SEC } } : null)).some((f) => f.includes('no redirect')));
  assert.ok((await run((p) => p === aasa ? { status: 200, body: AASA + ' ', headers: { 'content-type': 'application/json', ...SEC } } : null)).some((f) => f.includes('differ')));
  assert.ok((await run((p) => p === aasa ? { status: 200, body: AASA, headers: { 'content-type': 'application/octet-stream', ...SEC } } : null)).some((f) => f.includes('application/json')));
  // A missing pro's address must stay 404 with 404.html, not a home page.
  assert.ok((await run((p) => p.startsWith('/book/zz') ? { status: 200, body: FILES['index.html'], headers: SEC } : null)).some((f) => f.includes('must be 404')));
  // A page served with different bytes.
  assert.ok((await run((p) => p === '/book/nia-carter' ? { status: 200, body: 'other', headers: { 'content-type': 'text/html', ...SEC } } : null)).some((f) => f.includes('/book/nia-carter')));
  // A team pro's shop link gone.
  assert.ok((await run((p) => p === '/book/shop-one/pro-two' ? { status: 404, body: FILES['404.html'], headers: SEC } : null)).length > 0);
  // Missing security headers.
  assert.ok((await run((p) => p === '/join/' ? { status: 200, body: FILES['join/index.html'], headers: { 'content-type': 'text/html' } } : null)).some((f) => f.includes('no HSTS')));
  // A forward that drops the query string.
  assert.ok((await run((p) => p.startsWith('/pro/?') ? { status: 302, headers: { location: 'https://billing.booknstyle.com/pro/', ...SEC } } : null, { separate: true })).some((f) => f.includes('must forward')));
  // A 301 forward (browsers would keep it).
  assert.ok((await run((p) => p === '/owner/' ? { status: 301, headers: { location: 'https://billing.booknstyle.com/owner/', ...SEC } } : null, { separate: true })).some((f) => f.includes('must forward')));
  // The app-opening file on the billing address.
  assert.ok((await run(() => null, { separate: true, billFiles: { ...billingFiles, '.well-known/apple-app-site-association': AASA } })).some((f) => f.includes('must not be on the billing address')));
  // A host that doesn't answer at all is reported, not a crash.
  const down = { [OLD]: host('github', FILES), [NEW]: () => { throw new Error('down'); } };
  const r = await compare({ site: dir, oldBase: OLD, newBase: NEW, fetchImpl: async (url) => {
    if (url.startsWith(NEW)) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    return fetchFor(down)(url);
  } });
  assert.ok(r.failures.some((f) => f.includes('answered 0') && f.includes('ECONNREFUSED')));
  // The billing address serving something else.
  assert.ok((await run(() => null, { separate: true, billFiles: { ...billingFiles, 'pro/index.html': 'old copy' } })).some((f) => f.includes('different bytes')));
});

test("a page's policy header: its own or the limits, nothing else", async () => {
  const own = "default-src 'none'; script-src 'sha256-AAA='";
  const body = Buffer.from(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${own}">`);
  const h = (v) => new Headers({ 'content-security-policy': v });
  assert.deepEqual(policyProblem(h(SEC['content-security-policy']), body), { problem: '', mirrored: false });
  assert.deepEqual(policyProblem(h(headerPolicy(own)), body), { problem: '', mirrored: true });
  // A stale hash list, or two policies joined, would block the page's scripts.
  assert.ok(policyProblem(h(headerPolicy("default-src 'none'; script-src 'sha256-OLD='")), body).problem);
  assert.ok(policyProblem(h(`${SEC['content-security-policy']}, ${headerPolicy(own)}`), body).problem);
  // End to end: a new host that sends a stale policy for one page fails.
  const files = { ...FILES, 'join/index.html': body.toString() };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'host-compare-csp-'));
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  const good = (p) => p === '/join/' ? { status: 200, body: files['join/index.html'], headers: { 'content-type': 'text/html', ...SEC, 'content-security-policy': headerPolicy(own) } } : null;
  const stale = (p) => p === '/join/' ? { status: 200, body: files['join/index.html'], headers: { 'content-type': 'text/html', ...SEC, 'content-security-policy': headerPolicy("default-src 'none'") } } : null;
  const ok = await compare({ site: dir, oldBase: OLD, newBase: NEW, fetchImpl: fetchFor({ [OLD]: host('github', files), [NEW]: host('cloudflare', files, { tweak: good }) }) });
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.mirrored, 1);
  const bad = await compare({ site: dir, oldBase: OLD, newBase: NEW, fetchImpl: fetchFor({ [OLD]: host('github', files), [NEW]: host('cloudflare', files, { tweak: stale }) }) });
  assert.ok(bad.failures.some((f) => f.startsWith('/join/:') && f.includes('policy header')));
});

test('search engines: noindex on a *.pages.dev copy, never on the real address', async () => {
  const dir = await site();
  const DEV = 'https://booknstyle-links.pages.dev';
  const noindex = (inner) => (p) => {
    const r = inner(p);
    return { ...r, headers: { ...r.headers, 'x-robots-tag': 'noindex' } };
  };
  const run = async (newBase, serve) => (await compare({ site: dir, oldBase: OLD, newBase, fetchImpl: fetchFor({ [OLD]: host('github', FILES), [newBase]: serve }) })).failures;
  assert.deepEqual(await run(DEV, noindex(host('cloudflare', FILES))), []);
  assert.ok((await run(DEV, host('cloudflare', FILES))).some((f) => f.includes('must say X-Robots-Tag: noindex')));
  assert.ok((await run(NEW, noindex(host('cloudflare', FILES)))).some((f) => f.includes('noindex on the real address')));
  assert.deepEqual(await run(NEW, host('cloudflare', FILES)), []);
});
