#!/usr/bin/env node
// Create the first workspace + administrator in Cloudflare D1.
//
// Usage:
//   ADMIN_NAME="Service Administrator" \
//   ADMIN_PHONE="+998901234567" \
//   ADMIN_PASSWORD="..." \
//   WORKSPACE_NAME="Xolt servis markazi" \
//   WORKSPACE_CITY="Toshkent" \
//   npm run d1:admin
//
// Flags: --local writes to the local miniflare database instead of the remote one.
// The password is hashed locally with the same PBKDF2 parameters the Worker uses
// (PASSWORD_ITERATIONS, default 100000) and is never echoed or logged.

import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { runWrangler, wranglerMode } from './lib/wrangler.mjs';

const DB_NAME = process.env.D1_DATABASE_NAME ?? 'xolt-db';
const local = process.argv.includes('--local');
const iterations = Math.min(
  1_000_000,
  Math.max(10_000, Number(process.env.PASSWORD_ITERATIONS ?? 100_000) || 100_000),
);

function fail(message) {
  console.error(message);
  process.exit(1);
}

const fullName = process.env.ADMIN_NAME?.trim();
const phone = process.env.ADMIN_PHONE?.replace(/[^0-9]/g, '');
const password = process.env.ADMIN_PASSWORD;
const workspace = process.env.WORKSPACE_NAME?.trim() || 'Xolt servis markazi';
const city = process.env.WORKSPACE_CITY?.trim() || 'Toshkent';

if (!fullName || fullName.length < 2) fail('Set ADMIN_NAME');
if (!phone || !/^[1-9][0-9]{7,14}$/.test(phone)) fail('Set ADMIN_PHONE, e.g. +998901234567');
if (!password || password.length < 10) fail('Set ADMIN_PASSWORD (at least 10 characters)');

const salt = randomBytes(16);
const key = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
const passwordHash = `pbkdf2-sha256$${iterations}$${salt.toString('base64url')}$${key.toString('base64url')}`;

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const now = new Date().toISOString();
const workspaceId = randomUUID();
const userId = randomUUID();

// Two statements in one invocation keeps the workspace, its counter and the
// administrator consistent even if the second statement fails.
const sql = [
  `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES(${quote(workspaceId)},${quote(workspace)},${quote(city)},0,1,${quote(now)});`,
  `INSERT INTO workspace_counters(workspace_id,last_order) VALUES(${quote(workspaceId)},0);`,
  `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES(${quote(userId)},${quote(workspaceId)},${quote(fullName)},${quote('+' + phone)},${quote(passwordHash)},'admin',1,${quote(now)},${quote(now)});`,
].join('\n');

const args = ['d1', 'execute', DB_NAME, local ? '--local' : '--remote', '--command', sql];
console.log(`Using Wrangler via: ${wranglerMode()}`);
try {
  runWrangler(args, { inherit: true });
} catch {
  fail('wrangler d1 execute failed. Run npm run d1:migrate first, and check Wrangler auth.');
}

console.log(`Workspace created: ${workspaceId}`);
console.log(`Admin created:     ${userId}`);
console.log(`PBKDF2 iterations: ${iterations}. The password was hashed and is not logged.`);
