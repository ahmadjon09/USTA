#!/usr/bin/env node
// One-time Cloudflare resource setup for the free plan:
//   D1 database (SQLite) → binding DB
//   KV namespace (summary cache) → binding CACHE
//
// Requires an authenticated Wrangler: either `wrangler login`, or
// CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment.
//
// Usage: npm run d1:setup
//
// Idempotent: if a D1 database / KV namespace with the target name already
// exists, its real id is reused and wrangler.toml is still reconciled.

import { readFileSync, writeFileSync } from 'node:fs';
import { runWrangler, tryWrangler, wranglerMode } from './lib/wrangler.mjs';

const DB_NAME = process.env.D1_DATABASE_NAME ?? 'xolt-db';
const KV_NAME = process.env.KV_NAMESPACE_NAME ?? 'xolt-cache';
const CONFIG = 'wrangler.toml';

function existingDatabaseId() {
  const list = tryWrangler(['d1', 'list', '--json']);
  if (list.failed) return null;
  try {
    const parsed = JSON.parse(list.slice(list.indexOf('[')));
    return parsed.find((db) => db.name === DB_NAME)?.uuid ?? null;
  } catch {
    return null;
  }
}

function existingKvId() {
  const list = tryWrangler(['kv', 'namespace', 'list']);
  if (list.failed) return null;
  const match = list.match(
    new RegExp(`${KV_NAME}[^\\n]*?([0-9a-f]{32})`, 'i'),
  );
  return match?.[1] ?? null;
}

function createDatabase() {
  const output = runWrangler(['d1', 'create', DB_NAME]);
  const id = output.match(/database_id"?\s*=\s*"([0-9a-f-]{32,36})"/i)?.[1];
  if (!id) throw new Error(`Could not read the new D1 database id from:\n${output}`);
  return id;
}

function createKv() {
  const output = runWrangler(['kv', 'namespace', 'create', KV_NAME]);
  const id = output.match(/id"?\s*=\s*"([0-9a-f]{32})"/i)?.[1];
  if (!id) throw new Error(`Could not read the new KV namespace id from:\n${output}`);
  return id;
}

function upsertBlock(config, name, lines) {
  const marker = `# ${name}: managed by npm run d1:setup`;
  const block = `${marker}\n${lines.join('\n')}\n`;
  const pattern = new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n(?:[^\\n]*\\n)*?\\n`);
  if (pattern.test(config)) return config.replace(pattern, block);
  return `${config.trimEnd()}\n\n${block}`;
}

function main() {
  console.log(`Using Wrangler via: ${wranglerMode()}`);
  const databaseId = existingDatabaseId() ?? createDatabase();
  const kvId = existingKvId() ?? createKv();

  let config = readFileSync(CONFIG, 'utf8');
  config = upsertBlock(config, 'D1 (SQLite database)', [
    '[[d1_databases]]',
    'binding = "DB"',
    `database_name = "${DB_NAME}"`,
    `database_id = "${databaseId}"`,
    'migrations_dir = "db/d1/migrations"',
  ]);
  config = upsertBlock(config, 'KV (summary cache)', [
    '[[kv_namespaces]]',
    'binding = "CACHE"',
    `id = "${kvId}"`,
  ]);
  writeFileSync(CONFIG, config);

  console.log(`D1 database "${DB_NAME}" → ${databaseId}`);
  console.log(`KV namespace "${KV_NAME}" → ${kvId}`);
  console.log('wrangler.toml updated. Next steps:');
  console.log('  1. npm run d1:migrate        # apply the schema (remote)');
  console.log('  2. npm run d1:admin          # create the first workspace + administrator');
  console.log('  3. wrangler secret put AUTH_SECRET');
  console.log('  4. npm run cf:deploy');
}

try {
  main();
} catch (error) {
  // Wrangler writes the actionable part (auth, permissions, existing resource)
  // to stderr; surface it instead of a bare "Command failed".
  const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}`.trim();
  console.error(`Setup failed: ${error.message}`);
  if (detail) console.error(detail);
  if (/authenticat|login|CLOUDFLARE_API_TOKEN|10000/i.test(detail))
    console.error('Run `wrangler login` first, or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID.');
  process.exitCode = 1;
}
