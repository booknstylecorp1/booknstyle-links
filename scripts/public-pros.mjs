// Which pros get a public page on app.booknstyle.com (owner, Oct 30 2026,
// M8 in the Luxury Refinement report). Used by generate.mjs.
//
// THE RULE: demo and test accounts never get a page. An account is a demo or
// test account when
//   1. its sign-in or profile email ends with @booknstyle.com: the same rule
//      the server already uses for welcome and referral emails (migrations
//      044 and 049). The browser key can't read emails, so the database
//      applies this one: get_public_pro_handles (migration 065) lists the
//      handles of every pro who is NOT a demo account. Before 065 is
//      applied the call fails, and only rule 2 is used;
//   2. or its handle is in DEMO_HANDLES below (the 14 made-up pros from
//      scripts/seed-demo-pros.js and the diag-pro test account, the 15 pros
//      in the database on Oct 30 2026), or starts with demo-, test- or
//      diag- (or is exactly demo, test or diag), or with check<number>-
//      (the made-up pros some migration checks create and roll back).
// Either rule is enough to hide a pro: the list stays a safety net after 065.
//
// A hidden pro gets a "We couldn't find that pro" page at /book/<handle>
// (built by generate.mjs from the booking page), not the pro's card. Without
// it, GitHub Pages would serve 404.html there, and 404.html looks the pro up
// in the browser and would show the made-up pro after all.
//
// To show a demo pro again (never before launch): take the handle out of
// DEMO_HANDLES, and give the account an email that isn't @booknstyle.com.

export const DEMO_HANDLES = new Set([
  'amara-okafor', 'ananya-desai', 'andre-whitfield', 'diag-pro',
  'erin-callahan-le', 'ethan-brooks-lmt', 'fatima-hassan-le', 'jordan-chen-lmt',
  'kai-nakamura', 'lucia-moreno', 'marcus-williams', 'priya-kapoor',
  'ryo-tanaka', 'sofia-reyes', 'zoe-park',
]);

const TEST_HANDLE = /^(?:(?:demo|test|diag)(?:-|$)|check\d+-)/;

export const isDemoHandle = (handle) => DEMO_HANDLES.has(handle) || TEST_HANDLE.test(handle);

// api(pathAndQuery, body) is generate.mjs's fetch helper: it returns the
// parsed JSON and throws on any answer that isn't 2xx.
// Returns { shown, hidden }: two sorted lists of handles (no handle is in
// both). generate.mjs still checks each handle's shape before using it.
export async function publicPros(api) {
  const rows = await api('/rest/v1/profiles?select=handle&role=eq.stylist&handle=not.is.null&order=handle');
  const all = [...new Set((rows ?? []).map((r) => r?.handle).filter((h) => typeof h === 'string' && h))].sort();

  // Rule 1, from the database. null: 065 isn't applied yet (the API answers
  // 404 for a function it doesn't have), so nobody is hidden by email this
  // run. Any other failure stops the build: nothing is published and the
  // last good site stays up, rather than a run that might show a demo pro.
  let notDemo = null;
  try {
    const list = await api('/rest/v1/rpc/get_public_pro_handles', {});
    if (!Array.isArray(list)) throw new Error('get_public_pro_handles did not return a list');
    notDemo = new Set(list.map((r) => (typeof r === 'string' ? r : r?.handle)).filter(Boolean));
  } catch (e) {
    if (!/→ 404\b/.test(e.message)) throw e;
    console.warn('demo check by email skipped: migration 065 is not applied yet');
  }

  const shown = [];
  const hidden = [];
  for (const handle of all) {
    if (isDemoHandle(handle) || (notDemo && !notDemo.has(handle))) hidden.push(handle);
    else shown.push(handle);
  }
  return { shown, hidden };
}
