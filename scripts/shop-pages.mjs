// A shop's page on app.booknstyle.com/book/<shop-handle> (Shops plan 1.3,
// L.1 items 3 and 7, LD16): the words and prices of its link preview, and
// which shops get a page. Used by generate.mjs. The page itself is the
// booking page (index.html, the same as 404.html), whose own script shows
// the shop in the browser with the same words; scripts/tests/shops-site.test.ts
// checks the two, and lib/shopText, say the same.
//
// THE DATA: only the public reads migration 119 made for anyone, with the
// same public key the app uses: search_shops (which shops are listed: live,
// not suspended, in an open state, with at least one team pro who can be
// booked) and get_shop_page (one shop's page: no email, phone, Stripe or
// split field). While shops are switched off (116: shops_enabled false),
// both answer nothing to a visitor, so the site has no shop pages at all.
//
// ALL-IN PRICES (owner, Dec 12 2026): the fee is in the price only where a
// state law asks for it. A link preview and this page can't know where their
// reader lives, so the SHOP's state decides (shopAllIn): a shop in a state
// whose all-in law is in force (lib/stateRulesCore.ts ALL_IN_FROM, compared
// on New York's date, as 085's state_all_in_now does) shows the team pros'
// price plus the booking fee, the range across the pros who offer a service
// ("$46.99 to $71.99"), and says the fee once, after the prices ("Prices
// include the $1.99 booking fee."), as on a pro's page. A New Jersey shop
// keeps all-in too: the site has no New Jersey fee line. Any other shop
// (New York among them) shows the price the pros chose, with no fee line;
// the fee is shown at checkout. A missing or unknown state keeps all-in.
//
// Demo and test shops get no page: the same handle rule as pros
// (public-pros.mjs isDemoHandle: demo-, test-, diag-, check<number>-), and
// the booking page never asks for such a handle (index.html
// TEST_SHOP_HANDLE). This rule covers THIS SITE ONLY. The app's shop search
// (search_shops, 119) has no handle or @booknstyle.com rule yet, so a live
// test shop still shows in the app's search and "Shops near you" once shops
// are switched on. Until the server hides test shops the way
// get_public_pro_handles (065) hides test pros, close or suspend every test
// shop before shops are switched on for the public.

import { cardLicenseLines } from './licenses.mjs';
import { isDemoHandle } from './public-pros.mjs';

// The booking fee: lib/fees.ts PLATFORM_FEE_CENTS, and the 199 that 085's
// get_pro_state_display gives a pro's page (scripts/tests/shops-site.test.ts
// checks they match).
export const BOOKING_FEE_CENTS = 199;

// lib/stateRulesCore.ts ALL_IN_FROM, dates included (scripts/tests/
// shops-site.test.ts checks they match): the day each state's all-in price
// law starts, on New York's date.
export const ALL_IN_FROM = Object.freeze({
  CA: '2024-07-01',
  MN: '2025-01-01',
  VA: '2025-07-01',
  MA: '2025-09-02',
  CO: '2026-01-01',
  OR: '2026-01-01',
  CT: '2026-07-01',
  DC: '2026-09-26',
  IL: '2027-01-01',
});

// The day of the month of the nth Sunday (UTC calendar).
const nthSunday = (year, month, n) => 1 + ((7 - new Date(Date.UTC(year, month, 1)).getUTCDay()) % 7) + (n - 1) * 7;

/** Today's date in New York, 'YYYY-MM-DD' (lib/stateRulesCore.ts newYorkDate). */
export function newYorkDate(now = new Date()) {
  const y = now.getUTCFullYear();
  const summerStart = Date.UTC(y, 2, nthSunday(y, 2, 2), 7);
  const summerEnd = Date.UTC(y, 10, nthSunday(y, 10, 1), 6);
  const t = now.getTime();
  const offsetHours = t >= summerStart && t < summerEnd ? -4 : -5;
  return new Date(t + offsetHours * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Whether a shop's prices include the booking fee, from the shop's state:
 * true where an all-in law is in force on New York's date, true in New
 * Jersey (no fee line on the site), true for a missing or unknown state
 * (safe), else false.
 */
export function shopAllIn(state, now = new Date()) {
  const code = String(state ?? '').trim().toUpperCase();
  if (!STATE_CODES.includes(code) || code === 'NJ') return true;
  const from = ALL_IN_FROM[code];
  return !!from && newYorkDate(now) >= from;
}

const HANDLE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;

// lib/shopText/setup.ts SHOP_TYPES (checked by scripts/tests/shops-site.test.ts).
export const SHOP_TYPE_LABELS = {
  barbershop: 'Barbershop',
  salon: 'Hair salon',
  nail_salon: 'Nail salon',
  tattoo: 'Tattoo studio',
  lash_bar: 'Lash bar',
  brow_bar: 'Brow bar',
  spa: 'Spa',
  other: 'Something else',
};
// "Something else" names nothing on a page or a preview: "Shop" instead,
// as for a type the page doesn't know (the older combined lash and brow type
// among them: lashes and brows are two words, owner Dec 1 2026).
export const shopTypeLabel = (key) => (key && key !== 'other' && SHOP_TYPE_LABELS[key]) || 'Shop';

// lib/shopText/page.ts PAGE_TEXT (checked by scripts/tests/shops-site.test.ts).
export const SHOP_WORDS = {
  notTaking: "This shop isn't taking bookings right now. Please check back soon.",
  shopLicense: 'Shop license {number}',
  worksAt: 'Works at {shopName}',
};

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k]) : m));
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// The app's money format (lib/money.ts formatUsd): "$46.99", "$1,250.00".
export const usd = (cents) => {
  const abs = Math.abs(Math.round(Number(cents) || 0));
  const dollars = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${cents < 0 && abs > 0 ? '-' : ''}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
};

/**
 * A menu item's price (all-in with the default fee; feeCents 0 for the
 * price the pros chose): one figure when every pro who offers it
 * charges the same, else the range, in the app's format (lib/shopPrices.ts
 * menuRangeLine). Never "from" (owner, LD16).
 */
export function rangeText(minCents, maxCents, feeCents = BOOKING_FEE_CENTS) {
  const lo = Math.min(Number(minCents) || 0, Number(maxCents) || 0);
  const hi = Math.max(Number(minCents) || 0, Number(maxCents) || 0);
  return lo === hi ? usd(lo + feeCents) : `${usd(lo + feeCents)} to ${usd(hi + feeCents)}`;
}

/** The fee line, said once after the prices. */
export const feeNote = (feeCents = BOOKING_FEE_CENTS) => `Prices include the ${usd(feeCents)} booking fee.`;

/** The team pros' massage license lines (P13), each line once, the shop's state first for each pro. */
export function teamLicenseLines(page) {
  const state = page?.shop?.state ?? null;
  const out = [];
  for (const p of Array.isArray(page?.team) ? page.team : []) {
    for (const line of cardLicenseLines({ state, licenses: p?.licenses })) if (!out.includes(line)) out.push(line);
  }
  return out;
}

/**
 * Everything a shop's preview says, from get_shop_page's answer. null when
 * the answer isn't a shop with a usable handle. `now` decides which state
 * laws are in force (shopAllIn).
 */
export function shopView(page, now = new Date()) {
  const shop = page?.shop;
  if (!shop || !shop.id || !HANDLE.test(shop.handle ?? '')) return null;
  const name = clean(shop.name) || shop.handle;
  const place = [clean(shop.city), clean(shop.state)].filter(Boolean).join(', ');
  const taking = shop.taking_bookings === true;
  const allIn = shopAllIn(shop.state, now);
  const fee = allIn ? BOOKING_FEE_CENTS : 0;
  const menu = (Array.isArray(page.menu) ? page.menu : [])
    .filter((m) => m && clean(m.name) && Number.isFinite(Number(m.min_price_cents)) && Number.isFinite(Number(m.max_price_cents)));
  const services = menu.map((m) => ({ name: clean(m.name), cost: rangeText(m.min_price_cents, m.max_price_cents, fee) }));
  const team = Array.isArray(page.team) ? page.team.length : 0;
  const licenseNumber = clean(shop.license_number);
  return {
    handle: shop.handle,
    name,
    type: shopTypeLabel(shop.shop_type),
    place,
    taking,
    services,
    teamLine: team === 1 ? '1 pro' : team > 1 ? `${team} pros` : '',
    shopLicense: licenseNumber ? fill(SHOP_WORDS.shopLicense, { number: licenseNumber }) : '',
    licenseLines: teamLicenseLines(page),
    allIn,
    feeNote: services.length && allIn ? feeNote() : '',
    logoPath: typeof shop.logo_path === 'string' ? shop.logo_path : null,
    // About the shop (153), written by its owner.
    about: clean(shop.about),
  };
}

// ---------------------------------------------------------------------------
// A team pro's own link at the shop (migration 153): /book/<shop>/<pro>.
// lib/shopLinks.ts says why this address; the page itself is the booking
// page (index.html), which shows the pro in the browser with the same words.
// ---------------------------------------------------------------------------
// lib/shopText/links.ts and page.ts (checked by scripts/tests/shops-links.test.ts).
export const PRO_LINK_WORDS = {
  aboutShopTitle: 'About the shop',
  aboutMeTitle: 'About {name}',
  proOffers: "{proName}'s services",
};

/**
 * The team pros whose link gets its own page: on the bookable team, with a
 * usable handle. Never "index": book/<shop>/index.html is the shop's own page
 * (generate.mjs), so that one pro's link is shown by the browser script on the
 * shop's page instead (it reads the address), with the shop's preview tags.
 */
export const teamProHandles = (page) =>
  (Array.isArray(page?.team) ? page.team : [])
    .map((p) => p?.handle)
    .filter((h) => typeof h === 'string' && HANDLE.test(h) && !isDemoHandle(h) && h !== 'index');

/**
 * Everything a team pro's link preview says, from get_shop_page's answer and
 * the pro's handle. null when the shop isn't taking bookings or the pro isn't
 * on its bookable team (their link then opens the shop's page, which says so).
 * Only their offerings at this shop, each at their own price (all-in where
 * the shop's state asks for it, shopAllIn).
 */
export function proLinkView(page, proHandle, now = new Date()) {
  const shopView_ = shopView(page, now);
  if (!shopView_ || !shopView_.taking || !HANDLE.test(proHandle ?? '')) return null;
  const pro = (Array.isArray(page.team) ? page.team : []).find((p) => p?.handle === proHandle);
  if (!pro) return null;
  const offered = new Map((Array.isArray(pro.offerings) ? pro.offerings : [])
    .filter((o) => o && Number.isFinite(Number(o.price_cents)))
    .map((o) => [o.shop_service_id, Number(o.price_cents)]));
  const fee = shopView_.allIn ? BOOKING_FEE_CENTS : 0;
  const services = (Array.isArray(page.menu) ? page.menu : [])
    .filter((m) => m && clean(m.name) && offered.has(m.shop_service_id))
    .map((m) => ({ name: clean(m.name), cost: rangeText(offered.get(m.shop_service_id), offered.get(m.shop_service_id), fee) }));
  return {
    shopHandle: shopView_.handle,
    handle: proHandle,
    name: clean(pro.name) || proHandle,
    shopName: shopView_.name,
    type: shopView_.type,
    place: shopView_.place,
    services,
    about: clean(pro.about),
    avatarUrl: typeof pro.avatar_url === 'string' ? pro.avatar_url : null,
    licenseLines: cardLicenseLines({ state: page.shop.state ?? null, licenses: pro.licenses }),
    feeNote: services.length && shopView_.allIn ? feeNote() : '',
    worksAt: fill(SHOP_WORDS.worksAt, { shopName: shopView_.name }),
  };
}

/** The pro link preview's title and description. */
export function proLinkText(view) {
  const title = `Book with ${view.name} at ${view.shopName} on BookNStyle`;
  const description = [
    view.worksAt,
    [view.type, view.place].filter(Boolean).join(' · '),
    // A massage therapist's license number in an advertisement (P13).
    ...view.licenseLines,
    view.services.slice(0, 3).map((s) => `${s.name} ${s.cost}`).join(' · '),
    view.feeNote ? view.feeNote.replace(/\.$/, '') : null,
    'Reminders before every appointment, and your first reschedule is free.',
  ].filter(Boolean).map((s) => s.replace(/\.$/, '')).join('. ') + '.';
  return { title, description };
}

/** The preview's title and description (the page's <title>, og: and twitter: tags). */
export function shopText(view) {
  const title = view.taking ? `Book at ${view.name} on BookNStyle` : `${view.name} on BookNStyle`;
  const description = [
    [view.type, view.place].filter(Boolean).join(' · '),
    view.shopLicense,
    // State law asks for a massage therapist's license number in an
    // advertisement, and a link preview is one (All-States plan P13).
    ...view.licenseLines,
    view.taking ? null : SHOP_WORDS.notTaking.replace(/\.$/, ''),
    view.services.slice(0, 3).map((s) => `${s.name} ${s.cost}`).join(' · '),
    view.feeNote ? view.feeNote.replace(/\.$/, '') : null,
    view.teamLine,
    'Reminders before every appointment, and your first reschedule is free.',
  ].filter(Boolean).map((s) => s.replace(/\.$/, '')).join('. ') + '.';
  return { title, description };
}

/** A storage path (or one of our own storage addresses) as a public picture address, or null. */
export function pictureUrl(supabaseUrl, pathOrUrl) {
  const own = `${String(supabaseUrl).replace(/\/+$/, '')}/storage/v1/object/public/`;
  if (typeof pathOrUrl !== 'string' || !pathOrUrl) return null;
  if (/^https:\/\//i.test(pathOrUrl)) return pathOrUrl.startsWith(own) ? pathOrUrl : null;
  // The app's shopPictureUrl: a path in the avatars bucket.
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(pathOrUrl) || pathOrUrl.includes('..') || pathOrUrl.includes('//')) return null;
  return `${own}avatars/${pathOrUrl}`;
}

// Every two-letter state code search_shops takes, for a second, per-state
// pass when the first list comes back full.
export const STATE_CODES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
  'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC',
  'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
];
// search_shops answers at most 50 rows a call (119).
export const SEARCH_LIMIT = 50;

/**
 * Which shops get a page: { shown, hidden } (sorted handles, none in both),
 * and `full`, the states (or 'all') whose list came back at the limit, so
 * some shops there have no page of their own this run (their link still
 * works: 404.html shows them in the browser). Before 119 is applied the
 * call answers 404 and there are no shops. Any other failure stops the
 * build, as for pros (nothing is published; the last good site stays up).
 */
export async function listShops(api) {
  const ask = async (state) => {
    try {
      const rows = await api('/rest/v1/rpc/search_shops', { p_query: null, p_state: state, p_city: null, p_limit: SEARCH_LIMIT });
      if (!Array.isArray(rows)) throw new Error('search_shops did not return a list');
      return rows;
    } catch (e) {
      if (/→ 404\b/.test(e.message)) return null;
      throw e;
    }
  };
  const first = await ask(null);
  if (first === null) return { shown: [], hidden: [], full: [], missing: true };
  const handles = new Set(first.map((r) => r?.handle));
  const full = [];
  if (first.length >= SEARCH_LIMIT) {
    for (const code of STATE_CODES) {
      const rows = (await ask(code)) ?? [];
      rows.forEach((r) => handles.add(r?.handle));
      if (rows.length >= SEARCH_LIMIT) full.push(code);
    }
  }
  const shown = [];
  const hidden = [];
  for (const h of [...handles].filter((x) => typeof x === 'string' && HANDLE.test(x)).sort()) {
    if (isDemoHandle(h)) hidden.push(h);
    else shown.push(h);
  }
  return { shown, hidden, full, missing: false };
}

/** The "Works at" line on a team pro's preview (get_pro_invite_card's "shop", 119). */
export function worksAtLine(card) {
  const name = clean(card?.shop?.name);
  return name && HANDLE.test(card?.shop?.handle ?? '') ? fill(SHOP_WORDS.worksAt, { shopName: name }) : '';
}
