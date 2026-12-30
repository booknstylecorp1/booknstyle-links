// Tests for the reset email's browser page, book/app.html (?to=reset-password).
// Run from web/links:
//   node --test scripts/reset-page.test.mjs
// No network and no browser: the page's own inline script runs in node:vm
// against a small stand-in for the page and for supabase-js. scripts/ is never
// published.
//
// What it proves (Nov 22 2026, fix/reset-link-direct):
//   - opening the link uses nothing: no Supabase call, the token never sent,
//     so an email scanner that opens links can't use it up;
//   - the token leaves the address bar at once (history.replaceState);
//   - the app's password rules (8 characters, trimmed, typed twice);
//   - saving: verifyOtp {token_hash, type: 'recovery'}, then updateUser, then
//     a local sign-out, then "Password changed";
//   - an expired or used link: "This link has expired" and Send a new link
//     (resetPasswordForEmail with the app's redirect);
//   - a dropped connection, too many tries (429) or a server error (5xx)
//     keeps the form and the token for another try; Supabase's words never
//     show;
//   - the narrow-window rules (200% and 300% zoom) live since Nov 12 are
//     kept;
//   - the page's security policy lets the pinned supabase-js and BookNStyle's
//     Supabase through, and nothing else new;
//   - no long dashes in the page's words.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { problems } from './csp-hashes.mjs';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(SITE_DIR, 'book', 'app.html'), 'utf8');
const SCRIPT = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const IDS = [...HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const INITIALLY_HIDDEN = new Set([...HTML.matchAll(/<[^>]*\bid="([^"]+)"[^>]*\shidden\b[^>]*>/g)].map((m) => m[1]));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

class El {
  constructor(id, tag = 'div') {
    this.id = id;
    this.tagName = tag.toUpperCase();
    this.hidden = INITIALLY_HIDDEN.has(id);
    this._text = '';
    this.value = '';
    this.href = '';
    this.disabled = false;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.focused = false;
    this.firstChild = { nodeValue: '' };
  }
  // Like the DOM: setting the text replaces what was inside.
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); this.children = []; }
  appendChild(c) { this.children.push(c); if (c.tagName === 'SCRIPT') this.onScript?.(c); return c; }
  insertBefore() {}
  replaceChild() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  focus() { this.focused = true; }
  get text() { return this.textContent + this.children.map((c) => c.textContent).join(''); }
}

// A stand-in for supabase-js: records each call; answers from `replies`.
function fakeSupabase(replies = {}) {
  const calls = [];
  // Copied out of the page's realm, so deepEqual compares plain values.
  const record = (entry) => calls.push(JSON.parse(JSON.stringify(entry)));
  const answer = (name, ...args) => {
    record([name, ...args]);
    const r = replies[name];
    return Promise.resolve(typeof r === 'function' ? r(...args) : (r ?? { data: {}, error: null }));
  };
  return {
    calls,
    createClient: (url, key, opts) => {
      record(['createClient', url, opts]);
      return {
        auth: {
          verifyOtp: (a) => answer('verifyOtp', a),
          updateUser: (a) => answer('updateUser', a),
          signOut: (a) => answer('signOut', a),
          resetPasswordForEmail: (e, o) => answer('resetPasswordForEmail', e, o),
        },
      };
    },
  };
}

function openPage({ search, ua = IPHONE, replies, supabaseLoads = true } = {}) {
  const els = new Map(IDS.map((id) => [id, new El(id)]));
  const head = new El('head');
  const sb = fakeSupabase(replies);
  const history = [];
  const win = {};
  head.onScript = (s) => {
    // The page asked for supabase-js: "load" it (or fail).
    queueMicrotask(() => {
      if (supabaseLoads) { win.supabase = sb; s.onload?.(); } else s.onerror?.(new Error('blocked'));
    });
  };
  const document = {
    title: 'Open BookNStyle',
    head,
    getElementById: (id) => els.get(id) || null,
    createElement: (tag) => new El('', tag),
  };
  const location = { search, pathname: '/book/app' };
  Object.assign(win, {
    document,
    location,
    navigator: { userAgent: ua, maxTouchPoints: ua === MAC ? 0 : 5 },
    history: { replaceState: (_s, _t, url) => { history.push(url); location.search = url.slice(url.indexOf('?')); } },
    URLSearchParams,
    Promise,
    String,
    Error,
    queueMicrotask,
  });
  win.window = win;
  vm.runInNewContext(SCRIPT, win);
  return {
    $: (id) => els.get(id),
    sb,
    history,
    document,
    headScripts: () => head.children.filter((c) => c.tagName === 'SCRIPT'),
    submit: async (formId) => {
      for (const fn of els.get(formId).listeners.submit || []) fn({ preventDefault() {} });
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const RESET = '?to=reset-password&token_hash=pkce_abc123&type=recovery';
const callNames = (sb) => sb.calls.map((c) => c[0]);

test('opening the link uses nothing: no Supabase call, no library load, token gone from the address bar', () => {
  const p = openPage({ search: RESET });
  assert.deepEqual(p.sb.calls, [], 'no Supabase call on load');
  assert.equal(p.headScripts().length, 0, 'supabase-js is not even loaded until needed');
  assert.deepEqual(p.history, ['/book/app?to=reset-password'], 'token cleared from the address bar');
  assert.equal(p.$('reset').hidden, false, 'the form shows');
  assert.equal(p.$('renew').hidden, true);
  assert.equal(p.$('title').text, 'Choose a new password');
  assert.equal(p.document.title, 'Choose a new password · BookNStyle');
  assert.equal(p.$('stores').hidden, true);
  assert.equal(p.$('qr').hidden, true);
});

test('Open BookNStyle carries the token to the app on iPhone and Android; hidden on a computer', () => {
  const ios = openPage({ search: RESET });
  assert.equal(ios.$('open').hidden, false);
  assert.equal(ios.$('open').href, 'booknstyle://reset-password?token_hash=pkce_abc123&type=recovery');
  assert.equal(ios.$('reset-or').hidden, false);

  const android = openPage({ search: RESET, ua: ANDROID });
  assert.equal(android.$('open').href, 'intent://reset-password?token_hash=pkce_abc123&type=recovery#Intent;scheme=booknstyle;package=com.booknstyle.app;end');

  const mac = openPage({ search: RESET, ua: MAC });
  assert.equal(mac.$('open').hidden, true, 'a computer has no app to open');
  assert.equal(mac.$('reset-or').hidden, true, 'no "or set it here" with nothing above it');
  assert.equal(mac.$('reset').hidden, false);
  assert.match(mac.$('sub').textContent, /on your phone/);
});

test('the app password rules: 8 characters, trimmed, typed the same twice; nothing sent until they pass', async () => {
  const p = openPage({ search: RESET });
  p.$('reset-password').value = 'short';
  p.$('reset-confirm').value = 'short';
  await p.submit('reset-form');
  assert.equal(p.$('reset-error').hidden, false);
  assert.equal(p.$('reset-error').textContent, 'Use at least 8 characters.');

  p.$('reset-password').value = '   abcdefg   '; // 7 once trimmed
  p.$('reset-confirm').value = 'abcdefg';
  await p.submit('reset-form');
  assert.equal(p.$('reset-error').textContent, 'Use at least 8 characters.');

  p.$('reset-password').value = 'abcdefgh';
  p.$('reset-confirm').value = 'abcdefgX';
  await p.submit('reset-form');
  assert.equal(p.$('reset-error').textContent, 'Type the same new password in both boxes.');
  assert.deepEqual(p.sb.calls, [], 'nothing sent');
});

test('saving: verifyOtp with the token, then updateUser, then a local sign-out, then "Password changed"', async () => {
  const p = openPage({ search: RESET });
  p.$('reset-password').value = ' NewPass123 ';
  p.$('reset-confirm').value = 'NewPass123';
  await p.submit('reset-form');
  assert.deepEqual(callNames(p.sb), ['createClient', 'verifyOtp', 'updateUser', 'signOut']);
  const [, url, opts] = p.sb.calls[0];
  assert.equal(url, 'https://ebrxekhmlxlccuvcwiwb.supabase.co');
  assert.deepEqual(opts.auth, { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
  assert.deepEqual(p.sb.calls[1][1], { token_hash: 'pkce_abc123', type: 'recovery' });
  assert.deepEqual(p.sb.calls[2][1], { password: 'NewPass123' }, 'trimmed, like the app');
  assert.deepEqual(p.sb.calls[3][1], { scope: 'local' }, 'only this page signs out');
  assert.equal(p.$('title').text, 'Password changed');
  assert.match(p.$('sub').textContent, /log in with your new password/);
  assert.equal(p.$('reset').hidden, true);
  assert.equal(p.$('open').href, 'booknstyle://', 'the spent token is no longer in the app button');
  assert.equal(p.$('title').focused, true, 'screen readers hear the new heading');
});

test('an expired or used link: "This link has expired", then Send a new link with the app redirect', async () => {
  const p = openPage({
    search: RESET,
    replies: { verifyOtp: { data: {}, error: { name: 'AuthApiError', status: 403, code: 'otp_expired', message: 'Email link is invalid or has expired' } } },
  });
  p.$('reset-password').value = 'NewPass123';
  p.$('reset-confirm').value = 'NewPass123';
  await p.submit('reset-form');
  assert.deepEqual(callNames(p.sb), ['createClient', 'verifyOtp']);
  assert.equal(p.$('title').text, 'This link has expired');
  assert.match(p.$('sub').textContent, /Forgot password\?/);
  assert.doesNotMatch(p.$('sub').textContent, /invalid or has expired/, "never Supabase's words");
  assert.equal(p.$('reset').hidden, true);
  assert.equal(p.$('renew').hidden, false);
  assert.equal(p.$('open').href, 'booknstyle://');

  await p.submit('renew-form');
  assert.equal(p.$('renew-error').textContent, 'Enter the email you signed up with.');

  p.$('renew-email').value = '  client@example.com ';
  await p.submit('renew-form');
  const last = p.sb.calls.at(-1);
  assert.deepEqual(last, ['resetPasswordForEmail', 'client@example.com', { redirectTo: 'booknstyle://reset-password' }]);
  assert.equal(p.$('title').text, 'Check your email');
  assert.match(p.$('sub').textContent, /client@example\.com/);
  assert.equal(p.$('renew').hidden, true);
});

test('Send a new link: Supabase refusals in our words', async () => {
  const p = openPage({
    search: '?to=reset-password',
    replies: { resetPasswordForEmail: { error: { status: 429, message: 'For security purposes, you can only request this after 42 seconds.' } } },
  });
  p.$('renew-email').value = 'client@example.com';
  await p.submit('renew-form');
  assert.equal(p.$('renew-error').textContent, 'An email went to this address less than a minute ago. You can ask for a new link in 42 seconds.');
  assert.equal(p.$('renew-send').disabled, false, 'can try again');
  assert.equal(p.$('renew-send').textContent, 'Send a new link');
});

test('a dropped connection keeps the form (it is not an expired link), and the retry uses the token', async () => {
  let first = true;
  const p = openPage({
    search: RESET,
    replies: {
      verifyOtp: () => {
        if (first) { first = false; return { error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' } }; }
        return { error: null };
      },
    },
  });
  p.$('reset-password').value = 'NewPass123';
  p.$('reset-confirm').value = 'NewPass123';
  await p.submit('reset-form');
  assert.equal(p.$('reset').hidden, false);
  assert.equal(p.$('reset-error').textContent, "Couldn't reach BookNStyle. Check your connection and try again.");
  assert.equal(p.$('reset-save').disabled, false);
  await p.submit('reset-form');
  assert.equal(p.$('title').text, 'Password changed');
});

for (const [label, error, message] of [
  ['too many tries (429)', { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'Too many tries right now. Wait a few minutes, then try again.'],
  ['a server error (500)', { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'Database error' }, "BookNStyle couldn't save it just now. Please try again in a moment."],
  ['a gateway error (502, as supabase-js reports it)', { name: 'AuthRetryableFetchError', status: 502, message: '{}' }, "BookNStyle couldn't save it just now. Please try again in a moment."],
  ['a gateway error (503, as supabase-js reports it)', { name: 'AuthRetryableFetchError', status: 503, message: '{}' }, "BookNStyle couldn't save it just now. Please try again in a moment."],
  ['a gateway error (504, as supabase-js reports it)', { name: 'AuthRetryableFetchError', status: 504, message: '{}' }, "BookNStyle couldn't save it just now. Please try again in a moment."],
]) {
  test(`${label} from verifyOtp: "try again", the form stays, and the retry uses the token`, async () => {
    let first = true;
    const p = openPage({
      search: RESET,
      replies: {
        verifyOtp: () => {
          if (first) { first = false; return { error }; }
          return { error: null };
        },
      },
    });
    p.$('reset-password').value = 'NewPass123';
    p.$('reset-confirm').value = 'NewPass123';
    await p.submit('reset-form');
    assert.equal(p.$('reset').hidden, false, 'the form stays');
    assert.equal(p.$('renew').hidden, true, 'not called expired');
    assert.equal(p.$('title').text, 'Choose a new password');
    assert.equal(p.$('reset-error').textContent, message);
    assert.equal(p.$('reset-save').disabled, false);
    assert.equal(p.$('open').href, 'booknstyle://reset-password?token_hash=pkce_abc123&type=recovery', 'the app button still carries the unused token');
    await p.submit('reset-form');
    assert.deepEqual(callNames(p.sb).filter((c) => c === 'verifyOtp').length, 2, 'the retry tries the token again');
    assert.equal(p.$('title').text, 'Password changed');
  });
}

test('a 4xx refusal other than 429 (for example 403 otp_expired or 400) means the link is used or expired', async () => {
  for (const status of [400, 403, 422]) {
    const p = openPage({
      search: RESET,
      replies: { verifyOtp: { error: { name: 'AuthApiError', status, message: 'Token has expired or is invalid' } } },
    });
    p.$('reset-password').value = 'NewPass123';
    p.$('reset-confirm').value = 'NewPass123';
    await p.submit('reset-form');
    assert.equal(p.$('title').text, 'This link has expired', `status ${status}`);
  }
});

test('the narrow-window rules live since Nov 12 (200% and 300% zoom) are kept, and nothing wider changes', () => {
  const style = HTML.match(/<style>([\s\S]*?)<\/style>/)[1];
  const narrow = style.match(/@media \(max-width: 239px\) \{([\s\S]*?)\n  \}/);
  const tiny = style.match(/@media \(max-width: 159px\) \{([\s\S]*?)\n  \}/);
  assert.ok(narrow && tiny, 'both media rules present');
  // The live page's rules (booknstyle-links ae62c94), line for line.
  for (const line of [
    '.top { padding-left: 8px; padding-right: 8px; }',
    'main { padding-left: 12px; padding-right: 12px; }',
    '.card { padding-left: 12px; padding-right: 12px; }',
    '.eyebrow { max-width: 100%; gap: 8px; letter-spacing: .16em; text-wrap: balance; }',
    '.eyebrow::before, .eyebrow::after { flex: 0 1 14px; min-width: 0; }',
    'h1 { font-size: 13vw; }',
    '.card .btn { max-width: 100%; padding: 6px 12px; font-size: 15px; }',
    '.card .btn svg { display: none; }',
    '.stores > * { max-width: 100%; }',
    '.stores img { max-width: 100%; }',
    '.stores .apple img { height: auto; width: min(156px, calc((100vw - 50px) * .784)); }',
    '.stores .google img { height: auto; width: min(199px, calc(100vw - 50px)); margin: max(-12px, calc((100vw - 50px) * -.06)) 0; }',
  ]) assert.ok(narrow[1].includes(line), `239px rule kept: ${line}`);
  for (const line of [
    '.brand span { font-size: 11px; letter-spacing: .3em; margin-right: -.3em; }',
    'main { padding-left: 6px; padding-right: 6px; }',
    '.card { padding-left: 8px; padding-right: 8px; border-radius: 22px; }',
    '.eyebrow { font-size: 11px; letter-spacing: .12em; }',
    '.eyebrow::before, .eyebrow::after { display: none; }',
    '.card .btn { padding: 6px 8px; font-size: 14px; }',
    '.stores .apple img { width: min(156px, calc((100vw - 30px) * .784)); }',
    '.stores .google img { width: min(199px, calc(100vw - 30px)); margin: max(-12px, calc((100vw - 30px) * -.06)) 0; }',
  ]) assert.ok(tiny[1].includes(line), `159px rule kept: ${line}`);
  // Every other media rule on the page is for narrow windows only.
  for (const m of style.matchAll(/@media\s*\(([^)]*)\)/g)) assert.match(m[1], /^max-width: (239|159)px$/);
});

test('supabase-js blocked or offline: a clear message, and the form stays', async () => {
  const p = openPage({ search: RESET, supabaseLoads: false });
  p.$('reset-password').value = 'NewPass123';
  p.$('reset-confirm').value = 'NewPass123';
  await p.submit('reset-form');
  assert.equal(p.$('reset-error').textContent, "Couldn't reach BookNStyle. Check your connection and try again.");
  assert.equal(p.$('reset').hidden, false);
  const s = p.headScripts()[0];
  assert.equal(s.src, '/assets/vendor/supabase-2.105.3.js');
  const file = fs.readFileSync(path.join(SITE_DIR, s.src));
  assert.equal(s.integrity, 'sha384-' + crypto.createHash('sha384').update(file).digest('base64'), 'the file on this site is the pinned one');
  assert.equal(s.integrity, 'sha384-wUhGjm8yom7j8IkWM5ZzIdOO/62dez3WNulthrcTYBqGaTi9lWhKKCnVtcxT2CEI');
});

test('a refused new password: the app message, then a retry only updates (the token is used once)', async () => {
  let n = 0;
  const p = openPage({
    search: RESET,
    replies: {
      updateUser: () => (++n === 1
        ? { error: { status: 422, code: 'weak_password', message: 'Password is known to be weak and easy to guess.' } }
        : { error: null }),
    },
  });
  p.$('reset-password').value = 'password1';
  p.$('reset-confirm').value = 'password1';
  await p.submit('reset-form');
  assert.equal(p.$('reset-error').textContent, 'Choose a stronger password and try again.');
  p.$('reset-password').value = 'NewPass456';
  p.$('reset-confirm').value = 'NewPass456';
  await p.submit('reset-form');
  assert.equal(callNames(p.sb).filter((c) => c === 'verifyOtp').length, 1, 'the token is used once');
  assert.equal(p.$('title').text, 'Password changed');
});

test('the password the account already has: "Password saved", not an error (Nov 24 2026)', async () => {
  for (const ua of [IPHONE, MAC]) {
    const p = openPage({
      search: RESET,
      ua,
      replies: { updateUser: { error: { status: 422, code: 'same_password', message: 'New password should be different from the old password.' } } },
    });
    p.$('reset-password').value = 'OldPass123';
    p.$('reset-confirm').value = 'OldPass123';
    await p.submit('reset-form');
    assert.equal(p.$('reset-error').hidden, true, 'no error');
    assert.equal(p.$('title').text, 'Password saved');
    assert.match(p.$('sub').textContent, /already your password/);
    assert.ok(callNames(p.sb).includes('signOut'), 'the page sign-in still ends');
  }
});

test('the eye in each box shows and hides both boxes; no autocorrect, no spell check (Nov 24 2026)', () => {
  // Each box has its own eye (the app's Ionicons eye-outline / eye-off-outline);
  // either one shows or hides both boxes together, and its label says what a
  // tap will do.
  for (const eye of ['reset-show', 'reset-show-confirm']) {
    const p = openPage({ search: RESET });
    const click = (id) => { for (const fn of p.$(id).listeners.click || []) fn({}); };
    click(eye);
    assert.equal(p.$('reset-password').type, 'text');
    assert.equal(p.$('reset-confirm').type, 'text');
    for (const id of ['reset-show', 'reset-show-confirm']) {
      assert.equal(p.$(id).getAttribute('aria-label'), 'Hide password');
      assert.equal(p.$(id).getAttribute('data-showing'), 'true');
    }
    click(eye === 'reset-show' ? 'reset-show-confirm' : 'reset-show');
    assert.equal(p.$('reset-password').type, 'password');
    assert.equal(p.$('reset-confirm').type, 'password');
    for (const id of ['reset-show', 'reset-show-confirm']) {
      assert.equal(p.$(id).getAttribute('aria-label'), 'Show password');
      assert.equal(p.$(id).getAttribute('data-showing'), 'false');
    }
  }
  for (const id of ['reset-password', 'reset-confirm']) {
    const tag = HTML.match(new RegExp(`<input id="${id}"[^>]*>`))[0];
    assert.match(tag, /autocorrect="off"/);
    assert.match(tag, /spellcheck="false"/);
    assert.match(tag, /autocapitalize="none"/);
  }
  // The eye sits inside each box, right after it, and starts as "Show password".
  for (const [input, eye] of [['reset-password', 'reset-show'], ['reset-confirm', 'reset-show-confirm']]) {
    assert.match(HTML, new RegExp(`<div class="pw-wrap">\\s*<input id="${input}"[^>]*>\\s*<button class="eye-toggle" type="button" id="${eye}" aria-label="Show password" data-showing="false"><svg class="eye-on" [^>]*aria-hidden="true"[^>]*>[\\s\\S]*?</svg><svg class="eye-off" [^>]*aria-hidden="true"[^>]*>[\\s\\S]*?</svg></button>\\s*</div>`));
  }
  // No text "Show password" button any more.
  assert.doesNotMatch(HTML, /class="show-toggle"/);
});

test('Send a new link within a minute: the seconds left, as in the app', async () => {
  for (const [msg, want] of [
    ['For security purposes, you can only request this after 1 second.', 'in a second'],
    ['For security purposes, you can only request this later.', 'in 60 seconds'],
  ]) {
    const p = openPage({ search: '?to=reset-password', replies: { resetPasswordForEmail: { error: { status: 429, message: msg } } } });
    p.$('renew-email').value = 'client@example.com';
    await p.submit('renew-form');
    assert.equal(p.$('renew-error').textContent, `An email went to this address less than a minute ago. You can ask for a new link ${want}.`);
  }
});

test('reloaded with no token: "Get a new link", nothing sent', () => {
  const p = openPage({ search: '?to=reset-password', ua: MAC });
  assert.equal(p.$('title').text, 'Get a new link');
  assert.equal(p.$('reset').hidden, true);
  assert.equal(p.$('renew').hidden, false);
  assert.equal(p.$('renew-or').hidden, true, 'no "or" on a computer');
  assert.deepEqual(p.sb.calls, []);
});

test('without ?to=reset-password the page is the plain Open BookNStyle page', () => {
  const p = openPage({ search: '' });
  assert.equal(p.$('reset').hidden, true);
  assert.equal(p.$('renew').hidden, true);
  assert.deepEqual(p.history, []);
  assert.equal(p.headScripts().length, 0);
});

test('a booking a pro made (?offer=): an iPhone gets the App Store on the gold button, never a dead address (Dec 30 2026)', () => {
  const token = 'a'.repeat(32);
  const ios = openPage({ search: '?offer=' + token });
  assert.equal(ios.$('open').href, 'https://apps.apple.com/app/id6813224710');
  assert.equal(ios.$('note').text, 'Already have the app? Open your booking');
  assert.equal(ios.$('note').children[0].href, 'booknstyle://offer/' + token);
  assert.equal(ios.$('stores').hidden, true, 'no second App Store button');
  const android = openPage({ search: '?offer=' + token, ua: ANDROID });
  assert.equal(android.$('open').href, 'intent://offer/' + token + '#Intent;scheme=booknstyle;package=com.booknstyle.app;end');
  assert.equal(android.$('stores').hidden, false);
  const mac = openPage({ search: '?offer=' + token, ua: MAC });
  assert.equal(mac.$('open').hidden, true);
  assert.equal(openPage({ search: '?offer=short' }).$('open').hidden, true);
  // A booking text (?b=) and the emails' Open BookNStyle button.
  for (const search of ['', '?b=abcdefghijklmnopqrstuv', '?return=auth-callback']) {
    const plain = openPage({ search });
    assert.equal(plain.$('open').href, 'https://apps.apple.com/app/id6813224710');
    assert.equal(plain.$('note').text, 'Already have the app? Open BookNStyle');
    assert.match(openPage({ search, ua: ANDROID }).$('open').href, /^intent:/);
    assert.equal(openPage({ search, ua: MAC }).$('open').hidden, true);
  }
  const join = openPage({ search: '?join=' + 'b'.repeat(64) });
  assert.equal(join.$('open').href, 'https://apps.apple.com/app/id6813224710');
  assert.equal(join.$('note').children[0].href, 'booknstyle://shop/join/' + 'b'.repeat(64));
});

test('security policy: the inline script is listed, plus only the pinned supabase-js and BookNStyle Supabase', () => {
  assert.deepEqual(problems(HTML), []);
  const policy = HTML.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  const dir = Object.fromEntries(policy.split(';').map((p) => p.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dir['default-src'], ["'none'"]);
  assert.deepEqual(dir['connect-src'], ['https://ebrxekhmlxlccuvcwiwb.supabase.co']);
  const external = dir['script-src'].filter((v) => !v.startsWith("'sha256-"));
  assert.deepEqual(external, ["'self'"]);
  assert.ok(!dir['script-src'].includes("'unsafe-inline'"));
  assert.deepEqual(dir['form-action'], ["'none'"]);
});

test('no long dashes in what the page says, and the public key only', () => {
  const visible = HTML.replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(visible, /[–—]/);
  assert.doesNotMatch(HTML, /service_role|sb_secret_/i);
});
