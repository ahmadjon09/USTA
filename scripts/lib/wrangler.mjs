// Cross-platform Wrangler runner.
//
// Why this exists: on Windows, Node ≥ 20 refuses to spawn `.cmd` shims without a
// shell (`spawnSync npx.cmd EINVAL`). That made `npm run d1:setup` fail on
// PowerShell even when `wrangler login` had succeeded. Instead of going through
// `npx`, this runs the project's own Wrangler entry point with the current Node
// binary:
//
//     node node_modules/wrangler/bin/wrangler.js <args>
//
// That needs no shell, no PATH lookup and no `.cmd` shim, so it behaves the same
// on PowerShell, cmd.exe, Git Bash, macOS and Linux. A global `npx wrangler`
// fallback is kept for unusual installs, with `shell: true` on Windows only.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** Absolute path to the locally installed Wrangler CLI, if present. */
export function localWranglerPath() {
  const candidates = [];
  try {
    // `wrangler/package.json` is exported; `wrangler/bin/wrangler.js` is not,
    // so resolve the package root and join the bin path manually.
    candidates.push(
      path.join(path.dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js'),
    );
  } catch {
    /* Wrangler is not resolvable from this script; fall through. */
  }
  candidates.push(
    path.join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    path.join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'cf-wrangler.js'),
  );
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** The command (file + args) used to invoke Wrangler on this platform. */
export function wranglerCommand(args) {
  const local = localWranglerPath();
  if (local) return { file: process.execPath, args: [local, ...args], shell: false };
  return {
    file: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    args: ['wrangler', ...args],
    // A `.cmd` shim can only be spawned through a shell on Windows.
    shell: process.platform === 'win32',
  };
}

/**
 * Run Wrangler and return its stdout.
 * @param {string[]} args
 * @param {{inherit?: boolean}} [options] `inherit` streams output to the terminal.
 */
export function runWrangler(args, options = {}) {
  const { file, args: argv, shell } = wranglerCommand(args);
  return execFileSync(file, argv, {
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    shell,
    env: { ...process.env, WRANGLER_SEND_METRICS: process.env.WRANGLER_SEND_METRICS ?? 'false' },
  });
}

/**
 * Run Wrangler without throwing. Useful for probing (`d1 list`, `kv list`)
 * where a non-zero exit only means "nothing found yet" or "not authenticated".
 * @returns {{ ok: boolean, output: string }}
 */
export function tryWrangler(args) {
  try {
    return { ok: true, output: runWrangler(args) ?? '' };
  } catch (error) {
    return {
      ok: false,
      output: `${error?.stdout ?? ''}${error?.stderr ?? ''}` || String(error?.message ?? error),
    };
  }
}

/** Human-readable description of the invocation mode, printed as a sanity check. */
export function wranglerMode() {
  const local = localWranglerPath();
  return local ? `node ${path.relative(process.cwd(), local)}` : 'npx wrangler';
}
