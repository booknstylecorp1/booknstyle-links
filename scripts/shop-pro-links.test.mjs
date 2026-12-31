// node --test scripts/shop-pro-links.test.mjs   (from web/links; also run by the workflow)
//
// A team pro's own link at the shop (migration 153): /book/<shop>/<pro>.
// The preview builder (shop-pages.mjs proLinkView and proLinkText) shows only
// that pro's services at the shop, at their own price (all-in only where
// the shop's state asks for it, owner Dec 12 2026), never the
// shop's range and never anything from the pro's own page; it builds nothing
// for a pro who isn't on the bookable team, a paused shop, or a demo handle;
// and the booking page (index.html, the same as 404.html) reads the address,
// shows About the shop and each About me as text only, and links each team
// pro to their shop link. No network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { proLinkText, proLinkView, shopView, teamProHandles, PRO_LINK_WORDS } from './shop-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LONG_DASH = /[\u2013\u2014]/;

const PAGE = {
  shop: {
    id: 's1', handle: 'fade-house', name: 'Fade House', shop_type: 'barbershop', city: 'Albany', state: 'NY',
    address: '10 Lark St', postal_code: '12210', time_zone: 'America/New_York', license_number: null,
    license_state: null, taking_bookings: true, logo_path: null, cover_path: null, about: '  Since 2009.  ',
  },
  hours: [], closures: [], policy: { cancellation_policy: null },
  menu: [
    { shop_service_id: 'm1', name: 'Cut', duration_minutes: 45, min_price_cents: 4500, max_price_cents: 7000, pro_count: 2 },
    { shop_service_id: 'm2', name: 'Shave', duration_minutes: 30, min_price_cents: 3000, max_price_cents: 3000, pro_count: 1 },
  ],
  team: [
    { pro_id: 'p1', name: 'Maya Brooks', handle: 'maya', about: 'Fades and tapers.', avatar_url: null, licenses: [],
      offerings: [{ service_id: 'v1', shop_service_id: 'm1', price_cents: 7000 }] },
    { pro_id: 'p2', name: 'Kai Lee', handle: 'kai-lee', about: null, licenses: [],
      offerings: [{ service_id: 'v2', shop_service_id: 'm1', price_cents: 4500 }, { service_id: 'v3', shop_service_id: 'm2', price_cents: 3000 }] },
    { pro_id: 'p3', name: 'Demo', handle: 'demo-pro', licenses: [], offerings: [] },
  ],
};

test('a team pro\'s link: only their services at the shop, at their own price (New York: no fee added)', () => {
  const view = proLinkView(PAGE, 'maya');
  assert.equal(view.shopHandle, 'fade-house');
  assert.equal(view.handle, 'maya');
  assert.deepEqual(view.services, [{ name: 'Cut', cost: '$70.00' }], 'their price, not the shop range, and not Shave');
  assert.equal(view.feeNote, '', 'no fee line in New York');
  assert.equal(view.about, 'Fades and tapers.');
  assert.equal(view.worksAt, 'Works at Fade House');
  const { title, description } = proLinkText(view);
  assert.equal(title, 'Book with Maya Brooks at Fade House on BookNStyle');
  assert.equal(description, 'Works at Fade House. Barbershop · Albany, NY. Cut $70.00. Reminders before every appointment, and your first reschedule is free.');
  const kai = proLinkView(PAGE, 'kai-lee');
  assert.deepEqual(kai.services.map((s) => s.cost), ['$45.00', '$30.00']);
  for (const s of [title, description]) assert.ok(!LONG_DASH.test(s) && !/clients pay the fee/i.test(s), s);
});

test('a team pro\'s link in an all-in state, in New Jersey, or with no state: their price plus the fee, said once', () => {
  for (const state of ['CA', 'NJ', null]) {
    const view = proLinkView({ ...PAGE, shop: { ...PAGE.shop, state } }, 'maya');
    assert.deepEqual(view.services, [{ name: 'Cut', cost: '$71.99' }], String(state));
    assert.equal(view.feeNote, 'Prices include the $1.99 booking fee.', String(state));
    assert.match(proLinkText(view).description, /Cut \$71\.99\. Prices include the \$1\.99 booking fee\. /, String(state));
  }
  // Illinois: from Jan 1 2027 (New York's date).
  const il = { ...PAGE, shop: { ...PAGE.shop, state: 'IL' } };
  assert.equal(proLinkView(il, 'maya', new Date('2027-01-01T04:59:00Z')).services[0].cost, '$70.00', 'Illinois before its law');
  assert.equal(proLinkView(il, 'maya', new Date('2027-01-01T05:00:00Z')).services[0].cost, '$71.99', 'Illinois once its law starts');
});

test('no page for a pro off the team, a paused shop, a bad or demo handle', () => {
  assert.equal(proLinkView(PAGE, 'nobody'), null, 'not on the bookable team');
  assert.equal(proLinkView({ ...PAGE, shop: { ...PAGE.shop, taking_bookings: false } }, 'maya'), null, 'a paused shop');
  assert.equal(proLinkView(PAGE, 'Not A Handle'), null);
  assert.deepEqual(teamProHandles(PAGE), ['maya', 'kai-lee'], 'demo handles get no page');
  const withIndex = { ...PAGE, team: [...PAGE.team, { ...PAGE.team[0], pro_id: 'p-index', handle: 'index' }] };
  assert.deepEqual(teamProHandles(withIndex), ['maya', 'kai-lee'], 'a pro named "index" never overwrites the shop folder\'s index.html');
  assert.equal(shopView(PAGE).about, 'Since 2009.', 'About the shop, trimmed');
});

test('the booking page: the address, the About texts as text, team names to their shop link', () => {
  const page = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(page, readFileSync(path.join(ROOT, '404.html'), 'utf8'), '404.html is the same page');
  assert.ok(page.includes("location.pathname.match(/^\\/book\\/([^/]+)\\/([^/]+)\\/?$/i)"), 'reads /book/<shop>/<pro>');
  assert.ok(page.includes("firstRead('resolve_handle', { p_handle: proHandle })"), 'an old pro handle is asked once');
  assert.ok(page.includes("n.setAttribute('href', '/book/' + current + '/' + p.handle)"), 'each team pro links to their shop link');
  assert.ok(page.includes("$('shop-about').textContent = about;") && !/about[^;\n]*innerHTML/i.test(page), 'About is text, never HTML');
  for (const [k, v] of Object.entries(PRO_LINK_WORDS)) assert.ok(page.includes(`${k}: ${JSON.stringify(v).replace(/^"|"$/g, (q) => (v.includes("'") ? q : "'"))}`), `the page word ${k}`);
  assert.ok(page.includes(">About the shop</h2>"), 'the section title');
});
