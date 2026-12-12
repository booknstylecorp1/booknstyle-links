// node --test scripts/shop-pages.test.mjs   (from web/links; also run by the workflow)
//
// A shop's link preview (shop-pages.mjs): prices and ranges, all-in (the fee
// said once) only where the shop's state law asks for it (owner, Dec 12 2026), the words, which shops get a page, and the "Works at" line.
// No network: the API is a stand-in.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_FEE_CENTS, listShops, newYorkDate, pictureUrl, rangeText, SEARCH_LIMIT, shopAllIn, shopText, shopTypeLabel, shopView, STATE_CODES, worksAtLine,
} from './shop-pages.mjs';

const LONG_DASH = /[\u2013\u2014]/;

const PAGE = {
  shop: {
    id: 's1', handle: 'fade-house', name: 'Fade House', shop_type: 'barbershop', city: 'Los Angeles', state: 'CA',
    address: '10 Lark St', postal_code: '90012', time_zone: 'America/Los_Angeles', license_number: 'BE-123',
    license_state: 'CA', taking_bookings: true, logo_path: 'shops/s1/logo.png', cover_path: null,
  },
  hours: [], closures: [], policy: { cancellation_policy: null },
  menu: [
    { shop_service_id: 'm1', name: 'Cut', duration_minutes: 45, min_price_cents: 4500, max_price_cents: 7000, pro_count: 2 },
    { shop_service_id: 'm2', name: 'Shave', duration_minutes: 30, min_price_cents: 3000, max_price_cents: 3000, pro_count: 1 },
    { shop_service_id: 'm3', name: 'Beard trim', duration_minutes: 20, min_price_cents: 2500, max_price_cents: 2600, pro_count: 2 },
    { shop_service_id: 'm4', name: 'Kids cut', duration_minutes: 30, min_price_cents: 2000, max_price_cents: 2000, pro_count: 1 },
  ],
  team: [
    { pro_id: 'p1', name: 'Ana Rivera', handle: 'ana-rivera', licenses: [] },
    { pro_id: 'p2', name: 'Kai Lee', handle: 'kai-lee', licenses: [
      { category: 'massage', state: 'CA', credential_type: 'camtc', credential_number: '12345' },
      { category: 'massage', state: 'NV', credential_type: 'state_license', credential_number: 'NV-9' },
    ] },
  ],
};

test('the booking fee is the app\'s $1.99', () => {
  assert.equal(BOOKING_FEE_CENTS, 199);
});

test('all-in prices: one figure when the ends match, else the range, never "from"', () => {
  assert.equal(rangeText(4500, 7000), '$46.99 to $71.99');
  assert.equal(rangeText(7000, 4500), '$46.99 to $71.99', 'either order');
  assert.equal(rangeText(3000, 3000), '$31.99');
  assert.equal(rangeText(5050, 5050), '$52.49', 'cents kept');
  assert.equal(rangeText(5001, 5001), '$52.00', 'the app\'s format');
  assert.equal(rangeText(4500, 999801), '$46.99 to $10,000.00', 'thousands');
  assert.ok(!/from/i.test(rangeText(4500, 7000)));
});

test('a shop\'s preview: type and city, the shop license, the team\'s massage licenses, three items, the fee once', () => {
  const view = shopView(PAGE);
  assert.equal(view.handle, 'fade-house');
  assert.deepEqual(view.services.map((s) => s.cost), ['$46.99 to $71.99', '$31.99', '$26.99 to $27.99', '$21.99']);
  const { title, description } = shopText(view);
  assert.equal(title, 'Book at Fade House on BookNStyle');
  assert.equal(description, [
    'Barbershop · Los Angeles, CA',
    'Shop license BE-123',
    'CAMTC certified massage therapist, certificate 12345',
    'Licensed massage therapist, NV license NV-9',
    'Cut $46.99 to $71.99 · Shave $31.99 · Beard trim $26.99 to $27.99',
    'Prices include the $1.99 booking fee',
    '2 pros',
    'Reminders before every appointment, and your first reschedule is free.',
  ].join('. '));
  assert.ok(!LONG_DASH.test(description + title));
  assert.ok(!/clients pay|employee|contractor|marks it complete/i.test(description));
  // Every price shown is all-in: no plain team price appears anywhere.
  for (const plain of ['$45 ', '$70.', '$30 ', '$25 ', '$26 ']) assert.ok(!description.includes(plain), `no plain price ${plain}`);
});

test('all-in only by the shop\'s state: New York plain, California and New Jersey all-in, Illinois from Jan 1 2027', () => {
  const at = (state, now) => shopView({ ...PAGE, shop: { ...PAGE.shop, state } }, now);
  const ny = at('NY');
  assert.equal(ny.allIn, false);
  assert.deepEqual(ny.services.map((s) => s.cost), ['$45.00 to $70.00', '$30.00', '$25.00 to $26.00', '$20.00']);
  assert.equal(ny.feeNote, '');
  const nyText = shopText(ny).description;
  assert.ok(nyText.includes('Cut $45.00 to $70.00 · Shave $30.00 · Beard trim $25.00 to $26.00. 2 pros.'), nyText);
  assert.ok(!/booking fee/.test(nyText), 'no fee line for a New York shop');
  for (const state of ['CA', 'NJ', null, '', 'ZZ']) {
    const v = at(state);
    assert.equal(v.allIn, true, String(state));
    assert.deepEqual(v.services.map((s) => s.cost), ['$46.99 to $71.99', '$31.99', '$26.99 to $27.99', '$21.99'], String(state));
    assert.equal(v.feeNote, 'Prices include the $1.99 booking fee.', String(state));
  }
  // Illinois's law starts Jan 1 2027 on New York's date (05:00 UTC in winter).
  assert.equal(newYorkDate(new Date('2027-01-01T04:59:00Z')), '2026-12-31');
  assert.equal(newYorkDate(new Date('2027-01-01T05:00:00Z')), '2027-01-01');
  const before = at('IL', new Date('2027-01-01T04:59:00Z'));
  const after = at('IL', new Date('2027-01-01T05:00:00Z'));
  assert.deepEqual([before.allIn, before.services[0].cost, before.feeNote], [false, '$45.00 to $70.00', '']);
  assert.deepEqual([after.allIn, after.services[0].cost, after.feeNote], [true, '$46.99 to $71.99', 'Prices include the $1.99 booking fee.']);
  assert.equal(shopAllIn('IL', new Date('2026-12-12T15:00:00Z')), false);
  assert.equal(shopAllIn('il', new Date('2027-06-01T15:00:00Z')), true, 'any case');
});

test('a shop not taking bookings says so, and its title does not say "Book at"', () => {
  const view = shopView({ ...PAGE, shop: { ...PAGE.shop, taking_bookings: false, license_number: null }, team: [] });
  const { title, description } = shopText(view);
  assert.equal(title, 'Fade House on BookNStyle');
  assert.match(description, /This shop isn't taking bookings right now\. /);
  assert.ok(!/pros\./.test(description), 'no team count');
});

test('a shop with no menu has no prices and no fee line', () => {
  const { description } = shopText(shopView({ ...PAGE, menu: [] }));
  assert.ok(!/\$/.test(description));
});

test('types: "Something else" and unknown types read "Shop"', () => {
  assert.equal(shopTypeLabel('nail_salon'), 'Nail salon');
  assert.equal(shopTypeLabel('other'), 'Shop');
  assert.equal(shopTypeLabel('anything'), 'Shop');
  assert.equal(shopTypeLabel(null), 'Shop');
});

test('only a real shop answer with a usable handle makes a view', () => {
  assert.equal(shopView(null), null);
  assert.equal(shopView({}), null);
  assert.equal(shopView({ shop: { id: 's', handle: 'Bad Handle' } }), null);
});

test('pictures come only from our own storage', () => {
  const S = 'https://x.supabase.co';
  assert.equal(pictureUrl(S, 'shops/s1/logo.png'), 'https://x.supabase.co/storage/v1/object/public/avatars/shops/s1/logo.png');
  assert.equal(pictureUrl(S, 'https://x.supabase.co/storage/v1/object/public/avatars/a.png'), 'https://x.supabase.co/storage/v1/object/public/avatars/a.png');
  assert.equal(pictureUrl(S, 'https://evil.test/a.png'), null);
  assert.equal(pictureUrl(S, '../secret'), null);
  assert.equal(pictureUrl(S, 'a//b'), null);
  assert.equal(pictureUrl(S, 'a"onerror=x'), null);
  assert.equal(pictureUrl(S, null), null);
});

const apiFrom = (answers) => {
  const calls = [];
  const api = async (p, body) => {
    calls.push(body ?? null);
    const a = answers(body);
    if (a instanceof Error) throw a;
    return a;
  };
  return { api, calls };
};

test('listShops: one call, demo and test shops hidden, odd handles dropped', async () => {
  const { api, calls } = apiFrom(() => [{ handle: 'fade-house' }, { handle: 'test-shop' }, { handle: 'demo-cuts' }, { handle: 'Bad' }, { handle: 'atelier' }]);
  const r = await listShops(api);
  assert.deepEqual(r.shown, ['atelier', 'fade-house']);
  assert.deepEqual(r.hidden, ['demo-cuts', 'test-shop']);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { p_query: null, p_state: null, p_city: null, p_limit: 50 });
});

test('listShops: a full first list asks state by state, and says which states are still full', async () => {
  const full = Array.from({ length: SEARCH_LIMIT }, (_, i) => ({ handle: `shop-${String(i).padStart(3, '0')}` }));
  const { api, calls } = apiFrom((b) => (b.p_state === null ? full : b.p_state === 'NY' ? full.map((r) => ({ handle: r.handle + 'x' })) : b.p_state === 'CA' ? [{ handle: 'cali-cuts' }] : []));
  const r = await listShops(api);
  assert.equal(calls.length, 1 + STATE_CODES.length);
  assert.equal(r.shown.length, SEARCH_LIMIT * 2 + 1);
  assert.deepEqual(r.full, ['NY']);
});

test('listShops: before 119 (404) no shops; any other failure stops the build', async () => {
  assert.deepEqual(await listShops(async () => { throw new Error('/rest/v1/rpc/search_shops → 404 nope'); }), { shown: [], hidden: [], full: [], missing: true });
  await assert.rejects(listShops(async () => { throw new Error('/rest/v1/rpc/search_shops → 500 boom'); }), /500/);
  await assert.rejects(listShops(async () => ({ not: 'a list' })), /did not return a list/);
});

test('"Works at" on a team pro\'s preview, only with a real shop', () => {
  assert.equal(worksAtLine({ shop: { handle: 'fade-house', name: 'Fade House' } }), 'Works at Fade House');
  assert.equal(worksAtLine({ shop: null }), '');
  assert.equal(worksAtLine({}), '');
  assert.equal(worksAtLine({ shop: { handle: 'x', name: 'Fade House' } }), '', 'a handle that is not a handle');
  assert.equal(worksAtLine({ shop: { handle: 'fade-house', name: '  ' } }), '');
});
