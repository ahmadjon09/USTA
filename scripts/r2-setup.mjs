#!/usr/bin/env node
// Create the R2 bucket that stores uploaded photos and activate its binding.
//
//   npm run r2:setup     create/reuse "xolt-uploads" and patch wrangler.toml
//   npm run r2:check     only report whether R2 is configured
//
// Why a separate step instead of an active binding in wrangler.toml: Wrangler
// refuses to deploy a Worker whose R2 binding points at a bucket that does not
// exist yet. The binding therefore stays commented in the repository and this
// script flips it on once the bucket is really there.
//
// Requires an authenticated Wrangler (`npm run wr -- login`) and an R2-enabled
// Cloudflare account (the free R2 tier is enough; R2 must be activated once in
// the dashboard).

import { readFileSync, writeFileSync } from 'node:fs';
import { runWrangler, tryWrangler, wranglerMode } from './lib/wrangler.mjs';
import { activateR2, alreadyExists, configR2, isAuthError, R2_BUCKET } from './lib/cloudflare.mjs';

const CONFIG = 'wrangler.toml';
const checkOnly = process.argv.includes('--check');
const bucketName = process.env.R2_BUCKET_NAME ?? R2_BUCKET;

function fail(message, detail = '') {
  console.error(`Setup failed: ${message}`);
  if (String(detail).trim()) console.error(String(detail).trim());
  if (isAuthError(detail))
    console.error(
      'Wrangler is not authenticated. Run `npm run wr -- login`, or set CLOUDFLARE_API_TOKEN.',
    );
  process.exitCode = 1;
}

const readConfig = () => {
  try {
    return readFileSync(CONFIG, 'utf8');
  } catch {
    throw new Error(`${CONFIG} not found. Run this from the project root.`);
  }
};

/** Is the bucket already in the account? Never throws. */
function bucketExists() {
  const listed = tryWrangler(['r2', 'bucket', 'list', '--json']);
  if (!listed.ok) return null;
  return String(listed.output).includes(bucketName);
}

function createBucket() {
  try {
    runWrangler(['r2', 'bucket', 'create', bucketName]);
    return true;
  } catch (error) {
    const detail =
      `${error?.stdout ?? ''}${error?.stderr ?? ''}` || String(error?.message ?? error);
    if (alreadyExists(detail) || /code:\s*10004/.test(detail)) return true;
    throw new Error(
      `${detail.trim()}\n\n` +
        'If R2 is not enabled on the account yet, open the Cloudflare dashboard →\n' +
        'R2 → “Enable R2” (the free tier is enough), then run this again.',
    );
  }
}

function main() {
  console.log(`Using Wrangler via: ${wranglerMode()}`);
  const config = readConfig();
  const declared = configR2(config);

  if (checkOnly) {
    console.log(`R2 bucket:      ${bucketExists() ? bucketName : `MISSING ("${bucketName}")`}`);
    console.log(
      `wrangler.toml:  ${declared && !declared.commented ? `binding UPLOADS ACTIVE → ${declared.bucket}` : 'binding NOT active'}`,
    );
    return;
  }

  if (declared && !declared.commented && bucketExists() !== false) {
    console.log(`R2 bucket "${declared.bucket}" is already configured (binding UPLOADS).`);
    return;
  }

  if (!bucketExists()) {
    console.log(`Creating R2 bucket "${bucketName}"…`);
    createBucket();
  } else {
    console.log(`R2 bucket "${bucketName}" already exists - reusing it.`);
  }

  const next = activateR2(config, bucketName);
  if (next !== config) writeFileSync(CONFIG, next);

  console.log(`R2 bucket "${bucketName}" → binding UPLOADS`);
  console.log(
    next === config
      ? `${CONFIG} already up to date.`
      : `${CONFIG} updated - commit it so CI deployments get the binding.`,
  );
  console.log('Next steps:');
  console.log('  1. npm run d1:migrate     # apply 0003_upload_r2.sql (remote)');
  console.log('  2. npm run cf:deploy');
  console.log('Existing images stay where they are; only new uploads use R2.');
}

try {
  main();
} catch (error) {
  fail(error.message);
}
