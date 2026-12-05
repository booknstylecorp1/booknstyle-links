// Does a Cloudflare Pages project need this upload? Asks Cloudflare which
// upload its production address serves NOW (the project's
// canonical_deployment, its current production upload) and compares that
// upload's message with this build's digest (scripts/cloudflare-split.mjs writes _cf/app.digest and
// _cf/billing.digest; the upload job puts "cf-digest:<digest>" in the
// upload's --commit-message).
//
// WHY not a record of past uploads: a record says what was uploaded once,
// not what is live (an upload deleted or rolled back in the dashboard stays
// "done" in it). Going back from the billing move (separate, then inside
// again) gives the same files, and so the same digest, as the earlier inside
// upload; a record would skip it and leave the forwards on. Asking what is
// live uploads exactly when what is live differs.
//
//   node scripts/cloudflare-live.mjs <project> <digest file>
// Prints "upload" or "same" (anything unclear: "upload"), and the reason on
// stderr. Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; never prints
// either. No dependencies; reads only (one GET).

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARK = 'cf-digest:';
const HEX = /^[0-9a-f]{64}$/;

// The message for an upload of `digest`.
export function uploadMessage(label, digest) {
  if (!HEX.test(digest)) throw new Error('not a digest');
  return `${label} ${MARK}${digest}`;
}

// The digest in the upload a project serves now, from the API's project
// answer ({ success, result }), or '' if there is none.
export function liveDigest(answer) {
  const msg = answer?.result?.canonical_deployment?.deployment_trigger?.metadata?.commit_message;
  if (typeof msg !== 'string') return '';
  const m = new RegExp(`${MARK}([0-9a-f]{64})(?![0-9a-f])`).exec(msg);
  return m ? m[1] : '';
}

export function decide(answer, digest) {
  if (!HEX.test(digest)) return { action: 'upload', reason: 'this build has no digest' };
  if (!answer || answer.success !== true) return { action: 'upload', reason: 'Cloudflare did not describe the project (missing, or no answer)' };
  const stage = answer.result?.canonical_deployment?.latest_stage?.status;
  if (stage && stage !== 'success') return { action: 'upload', reason: `its production upload is ${stage}` };
  const live = liveDigest(answer);
  if (!live) return { action: 'upload', reason: 'the project serves no upload with a digest yet' };
  if (live !== digest) return { action: 'upload', reason: `it serves ${live.slice(0, 12)}, this build is ${digest.slice(0, 12)}` };
  return { action: 'same', reason: `it already serves ${digest.slice(0, 12)}` };
}

export async function check(project, digest, { token, account, fetchImpl = fetch } = {}) {
  if (!/^[a-z0-9-]{1,58}$/.test(project)) throw new Error('bad project name');
  if (!token || !/^[0-9a-f]{32}$/.test(account || '')) return { action: 'upload', reason: 'no Cloudflare token or account ID in this step' };
  let answer = null;
  try {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    answer = await res.json().catch(() => null);
    if (!res.ok) answer = null;
  } catch {
    answer = null;
  }
  return decide(answer, digest);
}

async function main(argv) {
  const [project, digestFile] = argv.slice(2);
  if (!project || !digestFile) {
    console.error('usage: node scripts/cloudflare-live.mjs <project> <digest file>');
    return 2;
  }
  const digest = (await fs.readFile(digestFile, 'utf8')).trim();
  const r = await check(project, digest, { token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID });
  console.error(`${project}: ${r.action} (${r.reason})`);
  console.log(r.action);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv);
}
