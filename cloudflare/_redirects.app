# Forwards on app.booknstyle.com (Cloudflare Pages), used only once the
# billing pages live on their own address (scripts/cloudflare-split.mjs
# --billing=separate). The 1.1 app, the emails and Stripe's return links
# still point at these paths, so each one forwards with its query string.
# 302 (not 301) so no browser keeps the forward if we ever move them back.
# Exact paths first, then the folders (Cloudflare reads them faster).
/pro               https://billing.booknstyle.com/pro/               302
/shop-plan         https://billing.booknstyle.com/shop-plan/         302
/owner             https://billing.booknstyle.com/owner/             302
/pro/*             https://billing.booknstyle.com/pro/:splat         302
/shop-plan/*       https://billing.booknstyle.com/shop-plan/:splat   302
/owner/*           https://billing.booknstyle.com/owner/:splat       302
