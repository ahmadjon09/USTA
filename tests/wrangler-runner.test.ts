import { describe, it, expect } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore -- plain .mjs helper, intentionally untyped
import { localWranglerPath, runWrangler, tryWrangler, wranglerCommand } from '../scripts/lib/wrangler.mjs';

// Regression test for the Windows failure `spawnSync npx.cmd EINVAL`:
// the setup scripts must run Wrangler through the local JS entry point with the
// current Node binary, never by spawning an `npx`/`.cmd` shim directly.
describe('wrangler runner', () => {
  it('prefers the local wrangler entry point over npx', () => {
    const local = localWranglerPath();
    expect(local, 'wrangler must be installed (npm ci)').toBeTruthy();
    const command = wranglerCommand(['--version']);
    expect(command.file).toBe(process.execPath);
    expect(command.args[0]).toBe(local);
    expect(command.args.slice(1)).toEqual(['--version']);
    // No shell: this is exactly what avoids the .cmd EINVAL on Windows.
    expect(command.shell).toBe(false);
    expect(command.args.some((arg: string) => /npx|\.cmd$/i.test(arg))).toBe(false);
  });

  it('runs wrangler for real and reports its version', () => {
    const output = runWrangler(['--version']);
    expect(output.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('returns failures instead of throwing when probing', () => {
    const result = tryWrangler(['d1', 'list', '--json', '--config', 'does-not-exist.toml']);
    expect(result.ok).toBe(false);
    expect(result.output.length).toBeGreaterThan(0);
  });
});
