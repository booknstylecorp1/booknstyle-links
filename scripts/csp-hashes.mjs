// Keeps each page's Content-Security-Policy in step with its inline scripts.
//
// The pages on booknstyle.com, app.booknstyle.com and legal.booknstyle.com
// carry their security policy in a <meta http-equiv="Content-Security-Policy">
// tag (GitHub Pages can't send headers). Instead of 'unsafe-inline', the
// policy lists the SHA-256 hash of every inline <script> the page has. The
// browser runs an inline script only if its exact text matches one of those
// hashes, so a script slipped into a page some other way never runs.
//
// The catch: editing an inline script changes its hash. So after any edit,
//   node scripts/csp-hashes.mjs --fix <folder or file> ...   rewrites the hashes
//   node scripts/csp-hashes.mjs --check <folder or file> ... fails if one is stale
// On app.booknstyle.com the build does this itself: generate.mjs refreshes
// the hashes of the site's own pages (fixStaticPages) before it adds any
// database text, then checks every built page (assertCspHashes). So a page
// edited by hand (STORE_LINKS on launch day) just works, while a script that
// somehow came from a pro's text would fail the build before publishing.
// booknstyle.com and legal.booknstyle.com have no build: run --fix there.
//
// JSON-LD blocks (type="application/ld+json") are data, not scripts: the
// browser never runs them, so they need no hash.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i;
const RUNS = (attrs) => {
  if (/\bsrc\s*=/i.test(attrs)) return false;
  const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
  return !type || /^(text|application)\/(javascript|ecmascript)$|^module$/i.test(type);
};

export const sha256 = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

export function inlineHashes(html) {
  const out = [];
  for (const m of html.matchAll(SCRIPT)) if (RUNS(m[1])) out.push(sha256(m[2]));
  return [...new Set(out)];
}

// The page's policy with script-src listing exactly `hashes` (plus its
// non-hash sources, minus 'unsafe-inline').
export function withHashes(policy, hashes) {
  const parts = policy.split(';').map((p) => p.trim()).filter(Boolean);
  let found = false;
  const next = parts.map((p) => {
    const [name, ...vals] = p.split(/\s+/);
    if (name !== 'script-src') return p;
    found = true;
    const keep = vals.filter((v) => !/^'sha(256|384|512)-/.test(v) && v !== "'unsafe-inline'" && v !== "'none'");
    const all = [...keep, ...hashes];
    return `script-src ${all.length ? all.join(' ') : "'none'"}`;
  });
  if (!found && hashes.length) next.push(`script-src ${hashes.join(' ')}`);
  return next.join('; ');
}

// Problems with one page: no policy, 'unsafe-inline' scripts, or a script
// whose hash isn't listed (it would be blocked).
export function problems(html) {
  const meta = html.match(META);
  const hashes = inlineHashes(html);
  if (!meta) return hashes.length ? ['inline script but no Content-Security-Policy meta tag'] : [];
  const policy = meta[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const src = (policy.split(';').map((p) => p.trim()).find((p) => p.startsWith('script-src ')) || '').split(/\s+/).slice(1);
  const out = [];
  if (src.includes("'unsafe-inline'")) out.push("script-src allows 'unsafe-inline'");
  for (const h of hashes) if (!src.includes(h)) out.push(`inline script ${h} is not in script-src (the browser would block it)`);
  const metaAt = html.indexOf(meta[0]);
  const firstScript = html.search(/<script\b/i);
  if (firstScript !== -1 && firstScript < metaAt) out.push('a <script> comes before the policy meta tag (it would not be covered)');
  return out;
}

export function fixPage(html) {
  const meta = html.match(META);
  if (!meta) return html;
  const next = withHashes(meta[1], inlineHashes(html));
  return html.replace(meta[0], () => `<meta http-equiv="Content-Security-Policy" content="${next}">`);
}

export async function* htmlFiles(p) {
  const st = await fs.stat(p);
  if (st.isFile()) { if (/\.html?$/i.test(p)) yield p; return; }
  for (const e of await fs.readdir(p, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    yield* htmlFiles(path.join(p, e.name));
  }
}

// For generate.mjs: refresh the hashes of the site's own pages, copied into
// the build folder, before any database text is added to the build.
export async function fixStaticPages(dir) {
  for await (const f of htmlFiles(dir)) {
    const html = await fs.readFile(f, 'utf8');
    const next = fixPage(html);
    if (next !== html) await fs.writeFile(f, next);
  }
}

// For generate.mjs: throws (failing the build) if any built page is off.
export async function assertCspHashes(dir) {
  const bad = [];
  for await (const f of htmlFiles(dir)) {
    const list = problems(await fs.readFile(f, 'utf8'));
    if (list.length) bad.push(`${path.relative(dir, f)}: ${list.join('; ')}`);
  }
  if (bad.length) {
    throw new Error(`Content-Security-Policy check failed. Run node scripts/csp-hashes.mjs --fix on the source pages.\n  ${bad.join('\n  ')}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...targets] = process.argv.slice(2);
  if (!['--fix', '--check'].includes(mode) || !targets.length) {
    console.error('usage: node csp-hashes.mjs --fix|--check <folder or file> ...');
    process.exit(2);
  }
  let failed = 0;
  for (const t of targets) {
    for await (const f of htmlFiles(t)) {
      const html = await fs.readFile(f, 'utf8');
      if (mode === '--fix') {
        const next = fixPage(html);
        if (next !== html) { await fs.writeFile(f, next); console.log(`updated ${f}`); }
      }
      const list = problems(mode === '--fix' ? fixPage(html) : html);
      if (list.length) { failed++; console.error(`${f}: ${list.join('; ')}`); }
    }
  }
  if (failed) process.exit(1);
  console.log('Content-Security-Policy hashes OK');
}
