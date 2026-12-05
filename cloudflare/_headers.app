# Response headers for app.booknstyle.com on Cloudflare Pages.
# scripts/cloudflare-split.mjs copies this file to the upload as _headers.
# Cloudflare reads it and never serves it. See cloudflare/README.md.
#
# The /* policy below only adds limits (frame-ancestors, so no other site can
# show these pages inside a frame). At upload time the split appends one rule
# per page (and /book/* for the booking pages and their 404) that replaces it
# with that page's own policy, read from its <meta> tag with the hashes of
# its scripts (scripts/csp-hashes.mjs), plus the same limits. So every page
# gets its full policy as a header, and nothing here is typed by hand twice.
# This file itself never lists scripts, styles or connections (the split
# refuses it), so it can never block or loosen a page.

/*
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; object-src 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=()
  Cross-Origin-Opener-Policy: same-origin

# The app-opening files: Apple and Google read these. JSON, no redirect.
/.well-known/apple-app-site-association
  Content-Type: application/json

/.well-known/assetlinks.json
  Content-Type: application/json

/.well-known/security.txt
  Content-Type: text/plain; charset=utf-8

# The same upload also answers at the project's own *.pages.dev address and
# at each upload's preview address. Those copies say noindex, so search
# engines list only app.booknstyle.com. (Host rules match only those hosts:
# app.booknstyle.com never gets this header; the split checks both.)
https://:project.pages.dev/*
  X-Robots-Tag: noindex

https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex
