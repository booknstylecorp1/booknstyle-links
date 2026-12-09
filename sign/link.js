/* The share kit page's address rules (app.booknstyle.com/sign/).
 *
 * The app opens /sign/?link=<the pro's booking link>&name=<their name>.
 * The page never builds a booking link itself: the QR code on every sign,
 * card and story is the link the app sent, so the app decides it in one
 * place (lib/shareKit.ts, qrTarget). This file only checks that the link is
 * one of BookNStyle's own booking addresses, so nobody can make a branded
 * sign whose code opens another website:
 *
 *   https://app.booknstyle.com/book/<handle>                 a pro or a shop
 *   https://app.booknstyle.com/book/<shop handle>/<handle>   a team pro at a shop
 *   https://app.booknstyle.com/@<handle>                     the @name links, when they ship
 *
 * A handle follows the database rule (migration 031): 3 to 30 of a-z, 0-9
 * and '-', starting and ending with a letter or number. "app" is the
 * reserved /book/app address (emails, invites), never a pro.
 *
 * A classic script (no modules) so it runs in every in-app browser; the
 * tests load it in a sandbox (scripts/tests/share-kit.test.ts in the app repository).
 */
(function (root) {
  'use strict';
  var HOST = 'app.booknstyle.com';
  var HANDLE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
  var NAME_MAX = 40;

  function okHandle(h) { return HANDLE.test(h) && h !== 'app'; }

  /** The booking link to print, or null when it isn't one of ours. */
  function readTarget(raw) {
    if (typeof raw !== 'string' || raw.length > 200) return null;
    var u;
    try { u = new URL(raw.trim()); } catch (e) { return null; }
    if (u.protocol !== 'https:' || u.hostname !== HOST || u.port || u.username || u.password) return null;
    if (u.search || u.hash) return null;
    var path = u.pathname.replace(/\/$/, '');
    var m;
    if ((m = /^\/book\/([^/]+)$/.exec(path)) && okHandle(m[1])) return { link: 'https://' + HOST + path, handle: m[1] };
    if ((m = /^\/book\/([^/]+)\/([^/]+)$/.exec(path)) && okHandle(m[1]) && okHandle(m[2])) return { link: 'https://' + HOST + path, handle: m[2] };
    if ((m = /^\/@([^/]+)$/.exec(path)) && okHandle(m[1])) return { link: 'https://' + HOST + path, handle: m[1] };
    return null;
  }

  /** The name to print: plain text, one line, at most NAME_MAX characters. */
  function cleanName(raw) {
    if (typeof raw !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    var s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, NAME_MAX).join('').trim();
  }

  /** A readable name from a handle, when the app sent none ("maya-brooks" to "Maya Brooks"). */
  function nameFromHandle(h) {
    return String(h || '').split('-').filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  /** The link as it reads on paper: no https://. */
  function shortLink(link) { return String(link).replace(/^https:\/\//, ''); }

  /** Everything the page needs from its own address (location.search). */
  function readPage(search) {
    var p = new URLSearchParams(search || '');
    var target = readTarget(p.get('link') || '');
    if (!target) return null;
    var name = cleanName(p.get('name') || '') || nameFromHandle(target.handle);
    return { link: target.link, handle: target.handle, short: shortLink(target.link), name: name };
  }

  root.BNSSignLink = { readTarget: readTarget, readPage: readPage, cleanName: cleanName, nameFromHandle: nameFromHandle, shortLink: shortLink, NAME_MAX: NAME_MAX };
})(typeof window !== 'undefined' ? window : globalThis);
