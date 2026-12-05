// Tests for billing-signout.mjs. Run from web/links:
//   node --test scripts/billing-signout.test.mjs
// No network: the script runs in a sandbox with a fake browser storage and
// a fake fetch.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { problems, sha256 } from './csp-hashes.mjs';
import {
  BILLING_STORAGE_KEYS, SIGNOUT_MARK, addSignout, addSignoutToSite, signoutProblem, signoutScript, signoutUrls, withSources,
} from './billing-signout.mjs';

const URL_ = 'https://ebrxekhmlxlccuvcwiwb.supabase.co';
const OPTS = { supabaseUrl: URL_, key: 'sb_publishable_testkey' };
const POLICY = "default-src 'none'; script-src 'sha256-aaa='; style-src 'self'; connect-src https://ebrxekhmlxlccuvcwiwb.supabase.co/rest/v1/rpc/; base-uri 'none'; form-action 'none'";
const page = (policy, head = '', body = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${head}<title>t</title></head><body>${body}</body></html>`;
const metaOf = (html) => /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)[1];
const dir = (policy, name) => policy.split(';').map((d) => d.trim()).find((d) => d.split(' ')[0] === name);

test('a page gets the script first, its hash, and the two sign-out addresses, nothing wider', () => {
  const html = page(POLICY, '<script>var later = 1;</script>');
  const out = addSignout(html, OPTS);
  const script = signoutScript(URL_, OPTS.key);
  const policy = metaOf(out);
  assert.equal(dir(policy, 'script-src'), `script-src 'sha256-aaa=' ${sha256(script)}`);
  assert.equal(dir(policy, 'connect-src'), `connect-src ${URL_}/rest/v1/rpc/ ${URL_}/auth/v1/logout ${URL_}/auth/v1/token`);
  assert.equal(dir(policy, 'default-src'), "default-src 'none'");
  // Right after the policy: covered by it, and before every other script.
  assert.ok(out.includes(`content="${policy}"><script>${script}</script><script>var later`));
  // The page's own script hash still has to be fixed by the build as before;
  // the sign-out script's hash is right.
  assert.deepEqual(problems(out).filter((p) => p.includes(sha256(script))), []);
  // Once only.
  assert.equal(addSignout(out, OPTS), out);
});

test('a page with no script-src or connect-src starts from default-src', () => {
  assert.equal(withSources("default-src 'none'", 'script-src', ["'sha256-x='"]), "default-src 'none'; script-src 'sha256-x='");
  assert.equal(withSources("default-src 'self'", 'connect-src', ['https://a.test/x']), "default-src 'self'; connect-src 'self' https://a.test/x");
  assert.equal(withSources("default-src 'none'; script-src 'none'", 'script-src', ["'sha256-x='"]), "default-src 'none'; script-src 'sha256-x='");
  const out = addSignout(page("default-src 'none'"), OPTS);
  assert.deepEqual(problems(out), []);
  assert.match(metaOf(out), new RegExp(`connect-src ${URL_}/auth/v1/logout ${URL_}/auth/v1/token$`));
  // No policy at all: the script, first in <head>.
  const bare = addSignout('<!DOCTYPE html><html><head><title>t</title></head><body></body></html>', OPTS);
  assert.ok(bare.startsWith('<!DOCTYPE html><html><head><script>/* ' + SIGNOUT_MARK));
});

test('every built page outside the billing folders, and only those', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'signout-site-'));
  const files = ['index.html', '404.html', 'book/nia.html', 'book/shop/index.html', 'join/index.html', 'pro/index.html', 'shop-plan/index.html', 'owner/index.html', 'pro-tips/index.html'];
  for (const rel of files) {
    await fs.mkdir(path.dirname(path.join(d, rel)), { recursive: true });
    await fs.writeFile(path.join(d, rel), page("default-src 'none'"));
  }
  await fs.writeFile(path.join(d, 'img.png'), 'png');
  assert.equal(await addSignoutToSite(d, OPTS), 6);
  for (const rel of files) {
    const has = (await fs.readFile(path.join(d, rel), 'utf8')).includes(SIGNOUT_MARK);
    assert.equal(has, !/^(pro|shop-plan|owner)\//.test(rel), rel);
    assert.equal(signoutProblem(rel, await fs.readFile(path.join(d, rel), 'utf8'), true), '', rel);
  }
  assert.equal(await addSignoutToSite(d, OPTS), 0, 'twice changes nothing');
});

test('refuses odd settings instead of writing them into a page', () => {
  assert.throws(() => signoutScript('https://x.test";alert(1)//', 'k'), /bad Supabase address/);
  assert.throws(() => signoutScript(URL_, "k'+alert(1)+'"), /bad key/);
  assert.deepEqual(signoutUrls(URL_), [`${URL_}/auth/v1/logout`, `${URL_}/auth/v1/token`]);
});

// ---- What the script does in a browser ----

function storage(init, { broken = false } = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { if (broken) throw new Error('SecurityError'); return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
    map: m,
  };
}

async function run(init, { refreshOk = true, broken = false } = {}) {
  const ls = storage(init, { broken });
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/auth/v1/token')) {
      return { ok: refreshOk, json: async () => ({ access_token: 'fresh-access', refresh_token: 'new-refresh' }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const now = Date.now();
  vm.runInNewContext(signoutScript(URL_, OPTS.key), { window: { localStorage: ls }, fetch, JSON, Date: { now: () => now } });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  return { ls, calls, now };
}

const session = (access, expiresInS, refresh = 'refresh-1') => JSON.stringify({ access_token: access, refresh_token: refresh, expires_at: Math.floor(Date.now() / 1000) + expiresInS, user: { id: 'u' } });

test('a live sign-in: both keys gone before anything else, then that session is ended on the server', async () => {
  const { ls, calls } = await run({
    'booknstyle-pro-billing': session('pro-access', 3600),
    'booknstyle-shop-billing': session('shop-access', 3600),
    'booknstyle-pro-billing-code-verifier': 'v',
    'booknstyle-client': 'keep me',
    'other': 'keep',
  });
  assert.deepEqual([...ls.map.keys()].sort(), ['booknstyle-client', 'other']);
  const outs = calls.filter((c) => c.url === `${URL_}/auth/v1/logout?scope=local`);
  assert.deepEqual(outs.map((c) => c.opts.headers.Authorization).sort(), ['Bearer pro-access', 'Bearer shop-access']);
  for (const c of outs) {
    assert.equal(c.opts.method, 'POST');
    assert.equal(c.opts.headers.apikey, OPTS.key);
    assert.equal(c.opts.credentials, 'omit');
    assert.equal(c.opts.keepalive, true, 'still sent when the page moves on at once');
  }
  assert.equal(calls.length, 2, 'no refresh needed');
});

test('an expired sign-in is refreshed once so it can be ended', async () => {
  const { ls, calls } = await run({ 'booknstyle-pro-billing': session('old-access', -10, 'refresh-9') });
  assert.equal(ls.map.size, 0);
  assert.equal(calls[0].url, `${URL_}/auth/v1/token?grant_type=refresh_token`);
  assert.deepEqual(JSON.parse(calls[0].opts.body), { refresh_token: 'refresh-9' });
  assert.equal(calls[1].url, `${URL_}/auth/v1/logout?scope=local`);
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer fresh-access');
  assert.ok(calls.every((c) => c.opts.keepalive === true && c.opts.credentials === 'omit'));
});

test('nothing stored, garbage, a failed refresh or blocked storage: no error, nothing kept', async () => {
  assert.equal((await run({})).calls.length, 0);
  const g = await run({ 'booknstyle-pro-billing': 'not json', 'booknstyle-shop-billing': 'null' });
  assert.equal(g.ls.map.size, 0);
  assert.equal(g.calls.length, 0);
  const f = await run({ 'booknstyle-pro-billing': session('a', -10) }, { refreshOk: false });
  assert.equal(f.ls.map.size, 0);
  assert.equal(f.calls.length, 1, 'refresh refused: nothing more to do, and the key is already gone');
  await run({ 'booknstyle-pro-billing': session('a', 3600) }, { broken: true });
  assert.deepEqual(BILLING_STORAGE_KEYS, ['booknstyle-pro-billing', 'booknstyle-shop-billing']);
});

test('the keys are the ones the billing pages really use', async () => {
  const here = path.dirname(new URL(import.meta.url).pathname);
  assert.match(await fs.readFile(path.join(here, '..', 'pro', 'app.js'), 'utf8'), /storageKey: 'booknstyle-pro-billing'/);
  assert.match(await fs.readFile(path.join(here, '..', 'shop-plan', 'app.js'), 'utf8'), /storageKey: 'booknstyle-shop-billing'/);
});
