// Tests for cloudflare-live.mjs (does a project need this upload?). Run from
// web/links:  node --test scripts/cloudflare-live.test.mjs
// No network: Cloudflare is a fake that remembers what each project serves.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MARK, check, decide, liveDigest, uploadMessage } from './cloudflare-live.mjs';
import { split } from './cloudflare-split.mjs';
import { addSignoutToSite } from './billing-signout.mjs';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const D = (c) => c.repeat(64);
const answer = (message, status = 'success') => ({
  success: true,
  result: { name: 'p', canonical_deployment: message === null ? null : { latest_stage: { status }, deployment_trigger: { metadata: { commit_message: message } } } },
});

test('reads the digest of the upload served now', () => {
  assert.equal(liveDigest(answer(`Invite pages (inside) ${MARK}${D('a')}`)), D('a'));
  assert.equal(liveDigest(answer('Invite pages')), '');
  assert.equal(liveDigest(answer(`${MARK}${D('a')}0`)), '', 'not a longer string');
  assert.equal(liveDigest(answer(null)), '');
  assert.equal(uploadMessage('Billing pages', D('b')), `Billing pages ${MARK}${D('b')}`);
  assert.throws(() => uploadMessage('x', 'nope'));
});

test('uploads unless the upload served now has the same files', () => {
  assert.equal(decide(answer(`x ${MARK}${D('a')}`), D('a')).action, 'same');
  assert.equal(decide(answer(`x ${MARK}${D('a')}`), D('b')).action, 'upload');
  assert.equal(decide(answer(null), D('a')).action, 'upload', 'a new project');
  assert.equal(decide(answer(`x ${MARK}${D('a')}`, 'failure'), D('a')).action, 'upload');
  assert.equal(decide({ success: false, errors: [{ code: 8000007 }] }, D('a')).action, 'upload', 'no such project');
  assert.equal(decide(null, D('a')).action, 'upload', 'no answer');
  assert.equal(decide(answer(`x ${MARK}${D('a')}`), '').action, 'upload', 'no digest');
});

test('asks with the token in a header only, and never fails the job', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, opts });
    return new Response(JSON.stringify(answer(`x ${MARK}${D('c')}`)), { status: 200 });
  };
  assert.equal((await check('booknstyle-links', D('c'), { token: 'tok-secret', account: ACCOUNT, fetchImpl })).action, 'same');
  assert.equal(seen[0].url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/pages/projects/booknstyle-links`);
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer tok-secret');
  assert.ok(!seen[0].url.includes('tok-secret'));
  assert.equal((await check('booknstyle-links', D('c'), { token: '', account: ACCOUNT, fetchImpl })).action, 'upload');
  assert.equal((await check('booknstyle-links', D('c'), { token: 't', account: 'not-an-id', fetchImpl })).action, 'upload');
  const down = async () => { throw new Error('ENOTFOUND'); };
  assert.equal((await check('booknstyle-links', D('c'), { token: 't', account: ACCOUNT, fetchImpl: down })).action, 'upload');
  const err = async () => new Response('{"success":false}', { status: 403 });
  assert.equal((await check('booknstyle-links', D('c'), { token: 't', account: ACCOUNT, fetchImpl: err })).action, 'upload');
  await assert.rejects(check('../x', D('c'), { token: 't', account: ACCOUNT, fetchImpl }), /bad project/);
});

// The upload job, step by step, against a fake Cloudflare.
async function job(cf, site, billing) {
  let s = site;
  if (billing === 'separate') {
    s = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-live-sep-'));
    await fs.cp(site, s, { recursive: true });
    await addSignoutToSite(s, { supabaseUrl: 'https://ebrxekhmlxlccuvcwiwb.supabase.co', key: 'sb_publishable_testkey' });
  }
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-live-out-'));
  await split(s, out, { billing });
  const fetchImpl = async (url) => {
    const p = url.split('/').pop();
    return new Response(JSON.stringify(answer(cf[p] ?? null)), { status: 200 });
  };
  const did = [];
  for (const [project, file, label] of [['booknstyle-billing', 'billing.digest', 'Billing pages'], ['booknstyle-links', 'app.digest', `Invite pages (${billing})`]]) {
    const digest = (await fs.readFile(path.join(out, file), 'utf8')).trim();
    if ((await check(project, digest, { token: 't', account: ACCOUNT, fetchImpl })).action === 'upload') {
      cf[project] = uploadMessage(label, digest);
      did.push(project);
    }
  }
  return did;
}

async function fakeSite() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-live-site-'));
  const page = (b) => `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>t</title></head><body>${b}</body></html>`;
  const files = {
    'index.html': page('home'), '404.html': page('nf'),
    '.well-known/apple-app-site-association': '{}\n', '.well-known/assetlinks.json': '[]\n',
    'book/nia.html': page('nia'), 'img/mark.png': 'png',
    'pro/index.html': page('pro'), 'shop-plan/index.html': page('shop'), 'owner/index.html': page('owner'),
  };
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  return dir;
}

test('going back from the billing move uploads again, with the same site bytes', async () => {
  const site = await fakeSite();
  const cf = {};
  assert.deepEqual(await job(cf, site, 'inside'), ['booknstyle-billing', 'booknstyle-links'], 'first run');
  assert.deepEqual(await job(cf, site, 'inside'), [], 'nothing changed');
  assert.deepEqual(await job(cf, site, 'separate'), ['booknstyle-links'], 'the forwards switch on');
  assert.deepEqual(await job(cf, site, 'separate'), []);
  // The rollback: same bytes as the first inside upload, and it still goes out.
  assert.deepEqual(await job(cf, site, 'inside'), ['booknstyle-links'], 'the forwards switch off');
  assert.match(cf['booknstyle-links'], /^Invite pages \(inside\) /);
  // An upload rolled back or deleted in the dashboard is put right on the next run.
  cf['booknstyle-links'] = `Invite pages (separate) ${MARK}${D('9')}`;
  assert.deepEqual(await job(cf, site, 'inside'), ['booknstyle-links']);
  delete cf['booknstyle-billing'];
  assert.deepEqual(await job(cf, site, 'inside'), ['booknstyle-billing']);
});
