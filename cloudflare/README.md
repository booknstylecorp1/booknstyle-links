# app.booknstyle.com on Cloudflare Pages

The web booking plan (phase 1, owner approved Dec 4 2026) moves this site from
GitHub Pages to Cloudflare Pages, free plan. GitHub Pages is not for card
payments, and it cannot send security headers. Nothing here changes a page.

## How it works

1. The workflow's `build` job is unchanged: `scripts/generate.mjs` builds
   `_site/` and GitHub Pages publishes it, as today.
2. The `cloudflare` job takes the same `github-pages` files, byte for byte,
   and runs `scripts/cloudflare-split.mjs`, which adds this folder's files:
   - `_headers.app` becomes `_headers`: HSTS, `frame-ancestors 'none'`,
     `X-Frame-Options: DENY`, `nosniff`, a referrer and permissions policy,
     and the JSON content type for the app-opening files in `.well-known/`.
   - The Content-Security-Policy as a real header: the split reads each
     built page's own `<meta>` policy (with its script hashes,
     `scripts/csp-hashes.mjs`) and appends a rule that sends exactly that
     policy plus `frame-ancestors 'none'`, `base-uri` and `object-src`
     limits. `/book/*` carries 404.html's policy (an unknown `/book/`
     address, a pro who joined minutes ago, is served 404.html); each
     `/book/` page with a different policy (the reset page, an old handle's
     forward) gets its own rule after it. Each rule starts with
     `! Content-Security-Policy`, so a page never gets two policies joined.
     Before anything uploads, the split replays Cloudflare's rule order for
     every page and fails on any page whose header would not be its own
     policy. If the `/book/` rules would pass Cloudflare's 100-rule limit,
     those pages keep only the limits header (their `<meta>` policy still
     applies, as on GitHub Pages) and the run says so. Pages also keep the
     `<meta>` tag, so GitHub Pages and Cloudflare serve the same bytes.
     A page edit or a new Stripe or Turnstile host needs nothing here.
   - Always: `/pro/`, `/shop-plan/` and `/owner/` are also built for their
     own address, billing.booknstyle.com (`_headers.billing`,
     `_redirects.billing`, `billing-404.html`), so it can be set up and
     checked first. The app-opening files are never on the billing address,
     so the app never opens those pages.
   - With `CLOUDFLARE_BILLING=separate`: those three leave
     app.booknstyle.com and `_redirects.app` forwards the old paths to
     billing.booknstyle.com with their query strings (302). The build job
     gets `BILLING_SEPARATE=on` from the same variable, and
     `scripts/billing-signout.mjs` puts a small script first on every other
     page: it removes the old address's Pro plan and Shop plan sign-ins
     (`booknstyle-pro-billing`, `booknstyle-shop-billing`) from the browser
     and ends those sessions on the server (best effort: an expired sign-in
     on a page that moves on at once, like /get/, is removed but may not be
     ended). Without it, those sign-ins would
     stay readable on app.booknstyle.com after the move. The split refuses an
     upload where the two switches disagree, where an app page lacks the
     script or has another script before it, or where a billing page has it.
   - The `*.pages.dev` copies of the upload (the project's own address and
     each upload's preview) send `X-Robots-Tag: noindex`; app.booknstyle.com
     never does. The split checks both by host, the way Cloudflare matches
     host rules.
3. It uploads with `wrangler pages deploy` (Cloudflare's direct upload), at
   the exact version in `package-lock.json`, installed with
   `--ignore-scripts`, run from a new empty folder (wrangler reads
   `functions/` and `wrangler.toml`/`wrangler.json` from the folder it runs
   in, so nothing from the checkout can reach Cloudflare). Not Cloudflare's
   own Git builds. Each upload's message carries `cf-digest:<digest>` of its
   files. Before uploading, `scripts/cloudflare-live.mjs` asks Cloudflare
   which upload each project serves NOW and skips the project only if that
   one has the same digest. So going back (separate, then inside again)
   always uploads, and an upload rolled back or deleted in the dashboard is
   put right on the next run. Anything unclear means upload.
4. GitHub Pages keeps publishing, so moving back is one DNS change.

Switches (repository variables): `CLOUDFLARE_UPLOAD` (`on` to upload) and
`CLOUDFLARE_BILLING` (`inside`, the default, or `separate`). Secrets, in the
`cloudflare` environment: `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit, this
account only) and `CLOUDFLARE_ACCOUNT_ID`. Never put a value in a file here.

## Checks

- `node --test scripts/cloudflare-split.test.mjs scripts/host-compare.test.mjs
  scripts/billing-signout.test.mjs scripts/cloudflare-live.test.mjs` (also run
  by the workflow).
- `node scripts/host-compare.mjs --site <the github-pages files> --old
  https://app.booknstyle.com --new <the new address>`: every built file, the
  app-opening files, 404s, forwards and headers, old host against new. Each
  page's policy header must be exactly its own policy (or only the limits).
  Add `--billing-new <billing address>` to check the billing address too, and
  `--billing=separate` once the forwards are on. On a `*.pages.dev` address
  every answer must say noindex; on the real address none may.
- Local run of the same upload: `npx wrangler pages dev _cf/app`.

## Known differences from GitHub Pages

- `/book/<handle>.html`, `/404.html` and `/index.html` forward (308) to the
  address without `.html`. Every link uses that address already.
- A folder without its slash (`/join`, `/get`) forwards with 308, not 301.
- Pages are served with `Cache-Control: public, max-age=0, must-revalidate`
  (GitHub: 10 minutes), so a change shows at once.

## Rules

- Never add a `_worker.js` (file or folder) or a `functions/` folder: that
  would run server code here. The split refuses `_worker.js`, `_routes.json`,
  `_headers` and `_redirects` as any part of a path in the built site, and
  `functions/` at its top; the upload runs from an empty folder for the rest.
- No web booking sign-in or card form goes live on app.booknstyle.com before
  the billing pages are separate and the sign-out script is live there
  (scripts/web-host/OWNER-STEPS.md, Part 4).
- Never loosen a page's script rules from a header. New hosts for the booking
  pages (Stripe, Turnstile) go in each page's own policy.
- If booknstyle.com's DNS ever moves to Cloudflare, turn off Email Address
  Obfuscation, Rocket Loader, Auto Minify and any injected analytics first:
  they rewrite pages and would break the script hashes.
