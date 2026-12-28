import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const settingsCss = () => read('../components/settings-view.module.css');

/** Every `--settings-*` declaration inside one rule body, as name → value. */
function tokensIn(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  expect(start, `missing rule ${selector}`).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('\n}', start));
  return new Map(
    [...body.matchAll(/^\s+(--settings-[a-z-]+):\s*([^;]+);/gm)].map((match) => [
      match[1],
      match[2].trim(),
    ]),
  );
}

describe('settings theme', () => {
  it('declares every light token again for the dark theme', () => {
    // A token without a dark value is exactly the bug this guards: the block
    // keeps its light colour and the page glows white in dark mode.
    const css = settingsCss();
    const light = tokensIn(css, '.page {');
    const dark = tokensIn(css, ":global([data-theme='dark']) .page {");
    expect(light.size).toBeGreaterThan(10);
    // A token that is written as another token (`color-mix(… var(--x) …)`)
    // follows the theme by itself; a literal one must be overridden.
    const literal = [...light].filter(([, value]) => /#[0-9a-f]{3,8}|rgb\(/i.test(value));
    const missing = literal.map(([name]) => name).filter((name) => !dark.has(name));
    expect(missing).toEqual([]);
  });

  it('keeps hex colours in the token definitions only', () => {
    // DESIGN_SYSTEM R5: pages address colours through tokens. A literal hex in
    // a rule is invisible to the theme and drifts from the palette.
    for (const path of ['../components/settings-view.module.css', '../app/globals.css']) {
      const offenders = read(path)
        .split('\n')
        .map((line, index) => ({ line: line.trim(), number: index + 1 }))
        .filter(({ line }) => /#[0-9a-fA-F]{3,8}\b/.test(line))
        .filter(({ line }) => !/^--[a-z-]+:/.test(line));
      expect(offenders, `${path} has literals outside token definitions`).toEqual([]);
    }
  });

  it('paints the page surfaces with tokens, not with fixed white', () => {
    const css = settingsCss();
    expect(css).not.toMatch(/background:\s*#fff/i);
    // The two big blocks the technician stares at.
    expect(css).toContain('.page :global(.preferences-section)');
    expect(css).toMatch(/--settings-surface:\s*#ffffff/);
  });
});
