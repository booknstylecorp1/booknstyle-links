// Tests for public-pros.mjs. Run from web/links:
//   node --test scripts/public-pros.test.mjs
// No network: the database is a stand-in. scripts/ is never published.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_HANDLES, isDemoHandle, publicPros } from './public-pros.mjs';

// A stand-in for generate.mjs's api(): the profiles list, and either a list
// from get_public_pro_handles or the error api() throws for a status.
function fakeApi(handles, rpc) {
  return async (pathAndQuery) => {
    if (pathAndQuery.startsWith('/rest/v1/profiles?')) return handles.map((handle) => ({ handle }));
    if (pathAndQuery === '/rest/v1/rpc/get_public_pro_handles') {
      if (typeof rpc === 'number') throw new Error(`${pathAndQuery} → ${rpc} {"message":"x"}`);
      return rpc;
    }
    throw new Error(`unexpected call ${pathAndQuery}`);
  };
}

test('the list holds the 15 demo and test pros in the database on Oct 30 2026', () => {
  assert.equal(DEMO_HANDLES.size, 15);
  for (const h of ['amara-okafor', 'marcus-williams', 'sofia-reyes', 'diag-pro', 'ethan-brooks-lmt']) {
    assert.ok(isDemoHandle(h), h);
  }
});

test('test-looking handles are demo; real-looking ones are not', () => {
  for (const h of ['demo', 'demo-pro', 'test', 'test-nails', 'diag', 'diag-2', 'check049-r3', 'check065-a']) {
    assert.ok(isDemoHandle(h), h);
  }
  for (const h of ['demond-cuts', 'testa-hair', 'diagonal-lines', 'checkmate-barber', 'check-in-nails', 'amara', 'sofia-reyes-nails', 'maya']) {
    assert.ok(!isDemoHandle(h), h);
  }
});

test('before 065 (the call answers 404): only the list hides pros', async () => {
  const { shown, hidden } = await publicPros(fakeApi(['maya-lee', 'diag-pro', 'amara-okafor', 'jo-b'], 404));
  assert.deepEqual(shown, ['jo-b', 'maya-lee']);
  assert.deepEqual(hidden, ['amara-okafor', 'diag-pro']);
});

test('after 065: a pro missing from get_public_pro_handles is hidden too', async () => {
  const rpc = [{ handle: 'maya-lee' }, { handle: 'amara-okafor' }];
  const { shown, hidden } = await publicPros(fakeApi(['maya-lee', 'new-demo-pro', 'amara-okafor'], rpc));
  // new-demo-pro: an @booknstyle.com account not in the list. amara-okafor:
  // in the list, so still hidden even if the database said otherwise.
  assert.deepEqual(shown, ['maya-lee']);
  assert.deepEqual(hidden, ['amara-okafor', 'new-demo-pro']);
});

test('a plain list of strings is read the same way', async () => {
  const { shown } = await publicPros(fakeApi(['maya-lee', 'zed'], ['maya-lee']));
  assert.deepEqual(shown, ['maya-lee']);
});

test('any other failure stops the build instead of guessing', async () => {
  await assert.rejects(publicPros(fakeApi(['maya-lee'], 500)), /→ 500/);
  await assert.rejects(publicPros(fakeApi(['maya-lee'], { not: 'a list' })), /did not return a list/);
});

test('every pro lands in exactly one list, sorted, without repeats', async () => {
  const { shown, hidden } = await publicPros(fakeApi(['b', 'a', 'b', 'test-x', '', null], 404));
  assert.deepEqual(shown, ['a', 'b']);
  assert.deepEqual(hidden, ['test-x']);
});
