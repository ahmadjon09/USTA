#!/usr/bin/env node
// Cross-platform runner for the OpenNext Cloudflare CLI.
//
// `npm run cf:deploy` used to rely on the `opennextjs-cloudflare` bin shim being
// on PATH. On Windows that shim is a `.cmd` file, and it is also what
// `wrangler deploy` looks up when it delegates to OpenNext - when the lookup
// fails you get:
//     "opennextjs-cloudflare" is not recognized as an internal or external command
//     npm error could not determine executable to run
//
// This wrapper resolves the CLI entry point from the installed package and runs
// it with the current Node binary, so no PATH/shim is involved:
//     node node_modules/@opennextjs/cloudflare/dist/cli/index.js <command>
//
// Usage: node scripts/cf.mjs build | preview | deploy | [any opennext args]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const COMMAND_TIMEOUT_MS = 30 * 60 * 1000;

function cliEntry() {
  const candidates = [];
  try {
    const root = path.dirname(require.resolve('@opennextjs/cloudflare/package.json'));
    const pkg = require('@opennextjs/cloudflare/package.json');
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['opennextjs-cloudflare'];
    if (bin) candidates.push(path.join(root, bin));
    candidates.push(path.join(root, 'dist', 'cli', 'index.js'));
  } catch {
    /* Not installed; the fallback path below explains what to do. */
  }
  candidates.push(
    path.join(process.cwd(), 'node_modules', '@opennextjs', 'cloudflare', 'dist', 'cli', 'index.js'),
  );
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

const args = process.argv.slice(2);
const entry = cliEntry();

if (!entry) {
  console.error('@opennextjs/cloudflare is not installed (or is incomplete).');
  console.error('Run `npm ci` (or `npm install`) in the project root, then retry.');
  process.exit(1);
}

const result = spawnSync(process.execPath, [entry, ...args], {
  stdio: 'inherit',
  env: {
    ...process.env,
    // Tells `wrangler deploy` inside OpenNext that it is already in the deploy
    // flow, preventing an infinite deploy → opennext → deploy loop.
    OPEN_NEXT_DEPLOY: process.env.OPEN_NEXT_DEPLOY ?? 'true',
  },
  timeout: COMMAND_TIMEOUT_MS,
});

if (result.error) {
  console.error(`OpenNext command failed: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 0);
