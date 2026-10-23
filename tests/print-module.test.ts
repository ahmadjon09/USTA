import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Guard for the printing split: everything print-related must stay in
 * `app/print.css` (styles) and `lib/client/print.ts` (logic), so a single
 * sticker and a batch of stickers can never drift apart again.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(root + path, 'utf8');

describe('print module separation', () => {
  const printCss = read('app/print.css');
  const globalsCss = read('app/globals.css');
  const printTs = read('lib/client/print.ts');
  const layout = read('app/layout.tsx');

  it('keeps every print rule in app/print.css', () => {
    expect(printCss).toContain('@media print');
    expect(printCss).toContain('@page');
    expect(printCss).toContain('size: 58mm 40mm');
    expect(printCss).toContain('.print-label-page');
    expect(printCss).toContain('.print-label');
    // Every orientation the TypeScript can produce has a layout rule.
    for (const orientation of [
      'horizontal',
      'upside-down',
      'vertical',
      'vertical-reverse',
      'portrait',
      'portrait-reverse',
    ]) {
      expect(printCss).toContain(`body.label-orientation-${orientation} .print-label`);
    }
  });

  it('leaves no print rules behind in the global stylesheet', () => {
    expect(globalsCss).not.toContain('@media print');
    expect(globalsCss).not.toContain('@page');
    expect(globalsCss).not.toContain('.print-label');
    expect(globalsCss).not.toContain('#thermal-print-root');
    expect(globalsCss).not.toContain('#label-print-root');
  });

  it('loads the print stylesheet from the root layout', () => {
    expect(layout).toContain("import './print.css'");
    // After globals.css so the print overrides win.
    expect(layout.indexOf("'./print.css'")).toBeGreaterThan(layout.indexOf("'./globals.css'"));
  });

  it('keeps single print, batch print and the test sticker in one module', () => {
    expect(existsSync(root + 'lib/client/print.ts')).toBe(true);
    expect(existsSync(root + 'lib/client/printer.ts')).toBe(false);
    for (const exported of [
      'printBrowserLabel',
      'printBrowserLabelSheet',
      'printLabelTest',
      'buildLabel',
      'printBluetooth',
      'LABEL_ORIENTATION_OPTIONS',
      'LABEL_ROTATION_FIX',
      'LABEL_SAFE_WIDTH_MM',
      'LABEL_SAFE_HEIGHT_MM',
    ]) {
      expect(printTs).toContain(exported);
    }
  });

  it('has no component reaching for the old printer module', () => {
    for (const file of [
      'components/qr-label.tsx',
      'components/equipment-table.tsx',
      'components/settings-view.tsx',
    ]) {
      const source = read(file);
      expect(source).not.toContain('@/lib/client/printer');
      expect(source).toContain('@/lib/client/print');
    }
  });

  it('shares one card builder between single and batch printing', () => {
    // One builder → a device looks identical on a single sticker and in a sheet.
    const builders = printTs.match(/function buildLabelCard/g) ?? [];
    expect(builders).toHaveLength(1);
    const single = printTs.slice(printTs.indexOf('export async function printBrowserLabel('));
    const sheet = printTs.slice(
      printTs.indexOf('export async function printBrowserLabelSheet('),
      printTs.indexOf('export async function printLabelTest('),
    );
    expect(single).toContain('buildLabelCard');
    expect(sheet).toContain('buildLabelCard');
  });
});
