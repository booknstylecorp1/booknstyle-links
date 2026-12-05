// Build check: no page on app.booknstyle.com may lead to a billing page
// except that billing page itself. Two billing pages (TARGETS below):
//   /pro/        the Pro plan
//   /shop-plan/  the Shop plan (Shops plan L.5, migration 125): protected the
//                same way, including from the shop pages at /book/<shop>,
//                which the Android app opens too.
//
// WHY: the Android app opens this site's pages (booking links, the invite
// page), and Google Play doesn't let the app lead anyone to a purchase. Only
// emails BookNStyle sends on its own may link to a billing page. generate.mjs
// runs this on the finished _site folder and fails the build (nothing is
// published) if any other file links there. /pro/ may not link to /shop-plan/,
// nor the other way round.
//
// WHY so thorough: a plain "/pro/" search misses relative links ("pro/",
// "../pro/"), unquoted attributes, form actions, meta refreshes,
// window.open("/pro/") and disguised paths ("/%70ro/", "&#47;pro/"). 404.html
// is served at every missing address, so a relative link there can reach
// /pro/ from anywhere.
//
// WHY it reads HTML tag by tag instead of searching the whole file: the
// generated book/<handle>.html pages carry text each pro typed (name,
// business name, services) in <title>, alt= and content= text. A pro named
// "Pro/Style Barbers" must not be able to stop the whole site from
// publishing. So only real link places count: URL attributes (href, src,
// action...), on* handlers, a meta refresh, and <script> code. Pro text can't
// become one of those: generate.mjs escapes < > " ' in everything a pro
// typed.
//
// No dependencies, so the test (billing-guard.test.mjs, `node --test`) runs
// without installing anything. scripts/ is never published.

import fs from 'node:fs/promises';
import path from 'node:path';

const HOST = 'app.booknstyle.com';
// The billing pages' own address once they move off app.booknstyle.com
// (web booking plan, phase 1; scripts/cloudflare-split.mjs). A link to a
// billing page there counts the same as one here.
export const BILLING_HOST = 'billing.booknstyle.com';
const SITE_ROOT = `https://${HOST}/`;
// The billing pages, by their folder. Each may link to itself and nothing
// else may link to it.
export const TARGETS = ['pro', 'shop-plan'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ABSOLUTE = Object.fromEntries(TARGETS.map((t) => [t, new RegExp(`(?:app|billing)\\.booknstyle\\.com\\/+${escapeRe(t)}(?![a-z0-9_-])`, 'i')]));
const PATH = Object.fromEntries(TARGETS.map((t) => [t, new RegExp(`^\\/${escapeRe(t)}(?:\\/|$)`, 'i')]));

// Attributes whose value is a URL the browser may open or send to. Any
// attribute ending in "href" counts too (data-href, xlink:href).
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'ping', 'poster', 'data', 'cite', 'background', 'manifest', 'codebase', 'longdesc']);
// A whole tag, quotes respected (a ">" inside a quoted value doesn't end it).
const TAG = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const SCRIPT = /<script\b(?:"[^"]*"|'[^']*'|[^'">])*>([\s\S]*?)<\/script\s*>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
// Every quoted string in code, one pattern per quote mark, so a string inside
// another is still found (onclick="location='../pro/'").
const QUOTED = [
  /"((?:\\[\s\S]|[^"\\\n])*)"/g,
  /'((?:\\[\s\S]|[^'\\\n])*)'/g,
  /`((?:\\[\s\S]|[^`\\])*)`/g,
];

function safeChar(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

const NAMED = { sol: '/', period: '.', colon: ':', amp: '&', quest: '?', num: '#', percnt: '%', quot: '"', apos: "'", bsol: '\\', tab: '', newline: '' };
function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => safeChar(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);
}

// Undo the ways a path can be disguised: HTML entities, JS escapes, %-codes.
export function unmask(s) {
  let v = decodeEntities(s)
    .replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, a, b, c) => safeChar(parseInt(a ?? b ?? c, 16)))
    .replace(/\\\//g, '/');
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(v);
      if (d === v) break;
      v = d;
    } catch {
      break;
    }
  }
  // Browsers drop tabs and newlines inside URLs and read "\" as "/".
  return v.replace(/[\t\n\r]/g, '').replace(/\\/g, '/').trim();
}

// True if opening `raw` from any page on this site could land on a billing
// page (any of `targets`, all of them by default).
// `bare`: a lone "pro" counts (link attributes) or not (strings in code,
// where 'pro' is usually an element id, e.g. show('pro') in index.html).
export function leadsToBilling(raw, bare, targets = TARGETS) {
  const v = unmask(raw);
  if (!v) return false;
  if (targets.some((t) => ABSOLUTE[t].test(v))) return true;
  if (!bare && !v.split(/[?#]/)[0].includes('/')) return false;
  // Resolve from the site root: a relative path that reaches /pro from any
  // page also reaches it from the root, because extra "../" stop at the root.
  try {
    const u = new URL(v, SITE_ROOT);
    return (u.hostname === HOST || u.hostname === BILLING_HOST) && targets.some((t) => PATH[t].test(u.pathname));
  } catch {
    return false;
  }
}

// Quoted strings in code (a .js file, a <script>, an onclick="...").
function codeLinks(code, targets) {
  const hits = [];
  for (const re of QUOTED) for (const m of code.matchAll(re)) if (leadsToBilling(m[1], false, targets)) hits.push(m[0]);
  return hits;
}

// Link places in an HTML / SVG / XML file.
function markupLinks(text, targets) {
  const hits = [];
  for (const m of text.matchAll(SCRIPT)) hits.push(...codeLinks(m[1], targets));
  // Comments aren't links; script bodies were checked just above.
  const tagsOnly = text.replace(COMMENT, '').replace(SCRIPT, '<script></script>');
  for (const tag of tagsOnly.matchAll(TAG)) {
    const attrs = [...tag[2].matchAll(ATTR)].map((a) => ({
      name: a[1].toLowerCase(),
      value: a[2] ?? a[3] ?? a[4] ?? '',
      text: a[0],
    }));
    const refresh = attrs.some((a) => a.name === 'http-equiv' && /refresh/i.test(a.value));
    for (const a of attrs) {
      if (URL_ATTRS.has(a.name) || a.name.endsWith('href')) {
        if (leadsToBilling(a.value, true, targets)) hits.push(a.text);
      } else if (a.name === 'srcset' || a.name === 'imagesrcset') {
        for (const part of a.value.split(',')) if (leadsToBilling(part.trim().split(/\s+/)[0] ?? '', true, targets)) hits.push(a.text);
      } else if (a.name.startsWith('on')) {
        hits.push(...codeLinks(decodeEntities(a.value), targets));
      } else if (a.name === 'content' && refresh) {
        const url = /\burl\s*=\s*['"]?([^'";]+)/i.exec(decodeEntities(a.value));
        if (url && leadsToBilling(url[1], true, targets)) hits.push(a.text);
      }
    }
  }
  return hits;
}

// Every place in `text` that leads to a billing page (any of `targets`).
//   kind 'code':   a .js / .json file (its quoted strings).
//   kind 'markup': an HTML / SVG / XML file.
//   ownText: the file has no pro-typed text (everything except the generated
//            book/ pages), so a bare "app.booknstyle.com/pro" (or /shop-plan)
//            anywhere in it is flagged too, even as plain text.
export function billingLinksIn(text, kind, ownText = true, targets = TARGETS) {
  const hits = kind === 'code' ? codeLinks(text, targets) : markupLinks(text, targets);
  if (ownText) {
    const plain = unmask(text);
    for (const t of targets) if (ABSOLUTE[t].test(plain)) hits.push(`${HOST}/${t}`);
  }
  return hits;
}

const MARKUP_FILE = /\.(?:html?|svg|xml)$/i;
const CODE_FILE = /\.(?:m?js|json|webmanifest)$/i;

export async function assertNoLinksToBilling(dir, rel = '') {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await assertNoLinksToBilling(full, relPath);
      continue;
    }
    // Files with no extension are read as code: .well-known/apple-app-site-
    // association is JSON (it must never send /pro/ links into the app).
    const kind = MARKUP_FILE.test(entry.name) ? 'markup'
      : CODE_FILE.test(entry.name) || !path.extname(entry.name) ? 'code'
      : null;
    if (!kind) continue; // images, fonts
    const text = await fs.readFile(full, 'utf8');
    // A billing page may link to itself, and to no other billing page.
    for (const t of TARGETS) {
      if (relPath.split('/')[0] === t) continue;
      const hits = billingLinksIn(text, kind, !relPath.startsWith('book/'), [t]);
      if (hits.length) {
        throw new Error(`${relPath} links to the /${t}/ billing page (${hits[0]}); only emails may link there`);
      }
    }
  }
}
