#!/usr/bin/env node
// Run the project's Wrangler with any arguments, cross-platform.
//
// `npm run wr -- d1 list`            (Windows-safe; no npx/.cmd shim involved)
// `npm run wr -- secret put AUTH_SECRET`
//
// Equivalent to `npx wrangler <args>` but it uses the locally installed CLI, so
// it behaves the same in PowerShell, cmd.exe, Git Bash, macOS and Linux.

import { runWrangler } from './lib/wrangler.mjs';

const args = process.argv.slice(2);
if (!args.length) {
  console.log('Usage: npm run wr -- <wrangler arguments>');
  console.log('Example: npm run wr -- d1 list');
  process.exit(1);
}

try {
  runWrangler(args, { inherit: true });
} catch (error) {
  const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}`.trim();
  if (detail) console.error(detail);
  process.exit(1);
}
