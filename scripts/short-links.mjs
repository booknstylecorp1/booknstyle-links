// The @name link (owner, Dec 8 2026): https://app.booknstyle.com/@<handle>
// is the pro's or shop's page, the address the app, the emails and the share
// kit give out; /book/<handle> stays the same page forever (printed QR codes)
// and names /@<handle> as its canonical address.
//
// GitHub Pages has no rewrites, so scripts/generate.mjs writes each page as
// a static file, @<handle>.html, served at /@<handle> with a 200 the way
// /book/<handle> is served from book/<handle>.html. No @<handle>/ folder: a
// name that is both a page and a folder may be redirected to the folder,
// and the canonical address must answer 200 itself. /@<handle>/ (a trailing
// slash, rare) falls to 404.html below, like /book/<handle>/ today. The site is built by an Action, so no Jekyll runs and a
// file named with "@" is published as is (.nojekyll is kept as well). "@" is
// an ordinary character in a URL path (RFC 3986, pchar), so browsers, in-app
// browsers and QR codes carry it unchanged. A name the build hasn't written
// yet (a pro who joined in the last few minutes) gets 404.html, an exact
// copy of the booking page, which reads the address with SHORT_PATH and
// shows the pro all the same. scripts/short-links.test.mjs checks the page
// and this file agree.

export const HANDLE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
export const SHORT_PATH = /^\/(?:@|%40)([^/]+)\/?$/i;

/** The handle in a /@ address, as the page reads it, or null. */
export const shortPathHandle = (pathname) => {
  const m = String(pathname ?? '').match(SHORT_PATH);
  if (!m) return null;
  let h;
  try {
    h = decodeURIComponent(m[1]).replace(/^@/, '').toLowerCase();
  } catch {
    return null;
  }
  return HANDLE.test(h) ? h : null;
};

/** The file, relative to the built site, that serves /@<handle>; null for anything that isn't a handle. */
export const shortPagePath = (handle) => (HANDLE.test(handle ?? '') ? `@${handle}.html` : null);

/** The canonical address of a pro's or shop's page. */
export const canonicalPath = (handle) => `/@${handle}`;
