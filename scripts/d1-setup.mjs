#!/usr/bin/env node
// One-time Cloudflare resource setup for the Workers Free plan:
//   D1 database (SQLite)  → binding DB
//   KV namespace (cache)  → binding CACHE
//
// Usage:
//   npm run d1:setup            create/reuse the resources and patch wrangler.toml
//   npm run d1:check            only report what exists, change nothing
//
// Requires an authenticated Wrangler: `wrangler login`, or
// CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID) in the environment.
//
// Idempotent. For each resource the id is taken from, in order:
//   1. an active binding block already in wrangler.toml,
//   2. a commented example block in wrangler.toml (half-finished manual setup),
//   3. `wrangler d1 list` / `wrangler kv namespace list`,
//   4. creating the resource — "already exists" is treated as success, not error.

import { readFileSync, writeFileSync } from 'node:fs';
import { runWrangler, tryWrangler, wranglerMode } from './lib/wrangler.mjs';
import {
  alreadyExists,
  configD1,
  configKv,
  hasRealBindings,
  isAuthError,
  parseCreatedId,
  parseD1List,
  parseKvList,
  writeManagedBlocks,
} from './lib/cloudflare.mjs';

const DB_NAME = process.env.D1_DATABASE_NAME ?? 'xolt-db';
const KV_NAME = process.env.KV_NAMESPACE_NAME ?? 'xolt-cache';
const CONFIG = 'wrangler.toml';
const checkOnly = process.argv.includes('--check');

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

/** Ask the Cloudflare account for the id. Never throws. */
function remoteDatabaseId() {
  const listed = tryWrangler(['d1', 'list', '--json']);
  const fromList = listed.ok ? parseD1List(listed.output, DB_NAME) : null;
  if (fromList) return fromList;
  const info = tryWrangler(['d1', 'info', DB_NAME, '--json']);
  if (!info.ok) return null;
  const text = String(info.output);
  return (
    text.match(/database_id"?\s*[:=]\s*"([0-9a-f-]{32,36})"/i)?.[1] ??
    text.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i)?.[1] ??
    null
  );
}

function remoteKvId() {
  const listed = tryWrangler(['kv', 'namespace', 'list', '--json']);
  if (listed.ok) {
    const id = parseKvList(listed.output, KV_NAME);
    if (id) return id;
  }
  // Older Wrangler versions do not support --json for this command.
  const table = tryWrangler(['kv', 'namespace', 'list']);
  if (!table.ok) return null;
  return table.output.match(new RegExp(`${KV_NAME}\\s+([0-9a-f]{32})`, 'i'))?.[1] ?? null;
}

function createDatabase() {
  try {
    const id = parseCreatedId(runWrangler(['d1', 'create', DB_NAME]), 'd1');
    if (!id) throw new Error('wrangler d1 create did not report an id');
    return id;
  } catch (error) {
    const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}` || error.message;
    if (alreadyExists(detail)) {
      const existing = remoteDatabaseId();
      if (existing) {
        console.log(`D1 database "${DB_NAME}" already exists — reusing it.`);
        return existing;
      }
      throw new Error(
        `"${DB_NAME}" already exists but its id could not be read.\n` +
          'Run `npm run wr -- d1 list`, then put the id in wrangler.toml as\n' +
          '  [[d1_databases]] / binding = "DB" / database_id = "…"',
      );
    }
    throw new Error(detail);
  }
}

function createKv() {
  try {
    const id = parseCreatedId(runWrangler(['kv', 'namespace', 'create', KV_NAME]), 'kv');
    if (!id) throw new Error('wrangler kv namespace create did not report an id');
    return id;
  } catch (error) {
    const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}` || error.message;
    if (alreadyExists(detail)) {
      const existing = remoteKvId();
      if (existing) {
        console.log(`KV namespace "${KV_NAME}" already exists — reusing it.`);
        return existing;
      }
      throw new Error(
        `KV namespace "${KV_NAME}" already exists but its id could not be read.\n` +
          'Run `npm run wr -- kv namespace list` and put the id in wrangler.toml.',
      );
    }
    throw new Error(detail);
  }
}

function main() {
  console.log(`Using Wrangler via: ${wranglerMode()}`);
  const config = readConfig();
  const fromConfigD1 = configD1(config);
  const fromConfigKv = configKv(config);

  if (fromConfigD1?.commented)
    console.log(
      `wrangler.toml has a commented D1 block (binding "${fromConfigD1.binding}") — will be activated as "DB".`,
    );
  if (fromConfigKv?.commented)
    console.log('wrangler.toml has a commented KV block — will be activated as "CACHE".');

  const databaseId = fromConfigD1?.id ?? remoteDatabaseId();
  const kvId = fromConfigKv?.id ?? remoteKvId();

  if (checkOnly) {
    console.log(`D1 database:    ${databaseId ?? `MISSING ("${DB_NAME}")`}`);
    console.log(`KV namespace:   ${kvId ?? `MISSING ("${KV_NAME}")`}`);
    console.log(`wrangler.toml:  ${hasRealBindings(config) ? 'bindings ACTIVE' : 'bindings NOT active'}`);
    if (!hasRealBindings(config) || !databaseId || !kvId) {
      console.log('Run `npm run d1:setup` to fix this.');
      process.exitCode = 1;
    }
    return;
  }

  const resolvedDatabaseId = databaseId ?? createDatabase();
  const resolvedKvId = kvId ?? createKv();
  if (!resolvedDatabaseId || !resolvedKvId)
    throw new Error('Could not determine the D1/KV ids.');

  let next = writeManagedBlocks(config, [
    {
      name: 'D1 (SQLite database)',
      lines: [
        '[[d1_databases]]',
        'binding = "DB"',
        `database_name = "${fromConfigD1?.name ?? DB_NAME}"`,
        `database_id = "${resolvedDatabaseId}"`,
        'migrations_dir = "db/d1/migrations"',
      ],
    },
    {
      name: 'KV (summary cache)',
      lines: ['[[kv_namespaces]]', 'binding = "CACHE"', `id = "${resolvedKvId}"`],
    },
  ]);
  // Drop a stale commented example block; there must be one source of truth.
  next = next
    .replace(/^[ \t]*#[ \t]*\[\[d1_databases\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm, '')
    .replace(/^[ \t]*#[ \t]*\[\[kv_namespaces\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
    .concat('\n');

  if (next !== config) writeFileSync(CONFIG, next);

  console.log(`D1 database "${DB_NAME}" → ${resolvedDatabaseId} (binding DB)`);
  console.log(`KV namespace "${KV_NAME}" → ${resolvedKvId} (binding CACHE)`);
  console.log(
    next === config
      ? `${CONFIG} already up to date.`
      : `${CONFIG} updated — commit it so CI deployments get the bindings.`,
  );
  console.log('Next steps:');
  console.log('  1. npm run d1:migrate     # apply the schema (remote)');
  console.log('  2. npm run d1:admin       # first workspace + administrator');
  console.log('  3. npm run wr -- secret put AUTH_SECRET');
  console.log('  4. npm run cf:deploy');
}

try {
  main();
} catch (error) {
  fail(error.message);
}
