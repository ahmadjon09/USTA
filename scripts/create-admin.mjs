#!/usr/bin/env node
// Create the first workspace + administrator in Cloudflare D1.
//
// Usage (environment variables, recommended for CI):
//   ADMIN_NAME="Service Administrator" \
//   ADMIN_PHONE="+998901234567" \
//   ADMIN_PASSWORD="..." \
//   WORKSPACE_NAME="Ustaxona servis markazi" \
//   WORKSPACE_CITY="Toshkent" \
//   npm run d1:admin
//
// PowerShell:
//   $env:ADMIN_NAME="Service Administrator"
//   $env:ADMIN_PHONE="+998901234567"
//   $env:ADMIN_PASSWORD="..."       # or leave unset and type it when prompted
//   npm run d1:admin
//
// Flags: --local (local miniflare database), --name/--phone/--workspace/--city
// If ADMIN_PASSWORD is missing and the terminal is interactive, it is requested
// without echoing. The password is hashed locally with the same PBKDF2
// parameters the Worker uses (PASSWORD_ITERATIONS, default 100000) and is never
// printed or logged.

import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import readline from 'node:readline';
import { runWrangler, wranglerMode } from './lib/wrangler.mjs';
import 'dotenv/config';
const DB_NAME = process.env.D1_DATABASE_NAME ?? 'xolt-db';
const local = process.argv.includes('--local');
const iterations = Math.min(
  1_000_000,
  Math.max(10_000, Number(process.env.PASSWORD_ITERATIONS ?? 100_000) || 100_000),
);

function flag(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

function fail(message, hint) {
  console.error(message);
  if (hint) console.error(hint);
  process.exit(1);
}

const hints = {
  name: 'Set it with ADMIN_NAME, e.g.  PowerShell: $env:ADMIN_NAME="Service Administrator"',
  phone: 'Set it with ADMIN_PHONE, e.g.  PowerShell: $env:ADMIN_PHONE="+998901234567"',
  password: 'Set it with ADMIN_PASSWORD (min 6 characters), never on the command line.',
};

/** Read a line from the terminal with echo disabled (password input). */
function promptHidden(question) {
  return new Promise((resolve) => {
    const input = process.stdin;
    const output = process.stdout;
    const rl = readline.createInterface({ input, output, terminal: true });
    const write = rl._writeToOutput?.bind(rl);
    rl._writeToOutput = (text) => {
      if (text.includes(question)) write?.(question);
    };
    rl.question(question, (answer) => {
      rl.close();
      output.write('\n');
      resolve(answer);
    });
  });
}

async function resolvePassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const fromFlag = flag('password');
  if (fromFlag) return fromFlag;
  if (!process.stdin.isTTY)
    fail('ADMIN_PASSWORD is not set and there is no terminal to prompt on.', hints.password);
  const value = await promptHidden('Admin password (hidden, min 6 characters): ');
  if (!value) fail('No password entered.', hints.password);
  return value;
}

const fullName = flag('name') ?? process.env.ADMIN_NAME?.trim();
const rawPhone = flag('phone') ?? process.env.ADMIN_PHONE;
const workspace =
  flag('workspace') ?? process.env.WORKSPACE_NAME?.trim() ?? 'Ustaxona servis markazi';
const city = flag('city') ?? process.env.WORKSPACE_CITY?.trim() ?? 'Toshkent';

if (!fullName || fullName.length < 2)
  fail('ADMIN_NAME is required (at least 2 characters).', hints.name);

const phone = String(rawPhone ?? '').replace(/[^0-9]/g, '');
if (!/^[1-9][0-9]{7,14}$/.test(phone))
  fail('ADMIN_PHONE is required, e.g. +998901234567.', hints.phone);

const password = await resolvePassword();
if (password.length < 6 || new TextEncoder().encode(password).length > 72)
  fail('The password must be at least 6 characters and at most 72 bytes.', hints.password);

const salt = randomBytes(16);
const key = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
const passwordHash = `pbkdf2-sha256$${iterations}$${salt.toString('base64url')}$${key.toString('base64url')}`;

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const now = new Date().toISOString();
const workspaceId = randomUUID();
const userId = randomUUID();

// One `d1 execute` invocation: workspace + counter + administrator either all
// apply or the whole statement set fails.
const sql = [
  `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES(${quote(workspaceId)},${quote(workspace)},${quote(city)},0,1,${quote(now)});`,
  `INSERT INTO workspace_counters(workspace_id,last_order) VALUES(${quote(workspaceId)},0);`,
  `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES(${quote(userId)},${quote(workspaceId)},${quote(fullName)},${quote('+' + phone)},${quote(passwordHash)},'admin',1,${quote(now)},${quote(now)});`,
].join('\n');

console.log(`Using Wrangler via: ${wranglerMode()}`);
try {
  runWrangler(['d1', 'execute', DB_NAME, local ? '--local' : '--remote', '--command', sql], {
    inherit: true,
  });
} catch {
  fail(
    'wrangler d1 execute failed.',
    'Run `npm run d1:check`, then `npm run d1:migrate` if the database is empty, and make sure Wrangler is logged in.',
  );
}

console.log(`Workspace created: ${workspaceId}`);
console.log(`Admin created:     ${userId}`);
console.log(`PBKDF2 iterations: ${iterations}. The password was hashed and is not logged.`);
