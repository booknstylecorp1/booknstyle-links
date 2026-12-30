#!/bin/sh
# The host-move check (web booking plan, phase 1): the newest build GitHub
# Pages published, asked of the live site and of the new host, address by
# address (scripts/host-compare.mjs). Read only: it downloads the
# build with gh and sends GET requests. It publishes and changes nothing.
#
#   scripts/check-host.sh <new address> [host-compare options]
#
# Before the DNS switch:
#   scripts/check-host.sh https://booknstyle-links.pages.dev
#   ... --billing-new https://booknstyle-billing.pages.dev   (billing beside it)
# After the switch (the live address is the new host):
#   scripts/check-host.sh https://app.booknstyle.com
# The billing move:
#   ... --billing=separate --billing-new https://billing.booknstyle.com
#
# A local run of the same upload (no account needed):
#   node scripts/cloudflare-split.mjs <site> <out>
#   npx wrangler@<the version in cloudflare/package.json> pages dev <out>/app --port 8788
#   scripts/check-host.sh http://127.0.0.1:8788
set -eu
[ $# -ge 1 ] || { echo "usage: $0 <new address> [--billing=inside|separate] [--billing-new <address>]"; exit 2; }
NEW="$1"; shift
OLD="${OLD:-https://app.booknstyle.com}"
REPO=booknstylecorp1/booknstyle-links
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/host-check.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

ID="$(gh api "repos/$REPO/actions/artifacts?name=github-pages&per_page=1" --jq '.artifacts[0] | select(.expired == false) | .id')"
[ -n "$ID" ] || { echo "No github-pages build to compare (the newest has expired). Run the workflow, then try again."; exit 1; }
RUN="$(gh api "repos/$REPO/actions/artifacts/$ID" --jq '.workflow_run.id')"
echo "Build: artifact $ID from run $RUN"
gh api "repos/$REPO/actions/artifacts/$ID/zip" > "$TMP/a.zip"
mkdir "$TMP/zip" "$TMP/site"
unzip -q "$TMP/a.zip" -d "$TMP/zip"
tar -xf "$TMP/zip/artifact.tar" -C "$TMP/site"

cd "$ROOT"
node scripts/host-compare.mjs --site "$TMP/site" --old "$OLD" --new "$NEW" "$@"
