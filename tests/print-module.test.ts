import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as printModule from '@/lib/client/print';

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
    // The default uses the base card layout; only the supported 180° flip
    // overrides it. Legacy 90° values are normalized before printing.
    expect(printCss).toContain('body.label-orientation-upside-down .print-label');
    expect(printCss).not.toMatch(/rotate\((90|270)deg\)/);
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

  it('does not ship the removed direct Bluetooth printer functionality', () => {
    for (const removed of [
      'printBluetooth',
      'PrinterProfile',
      'buildLabel',
      'escPosQr',
      'escPosRaster',
    ]) {
      expect(printModule).not.toHaveProperty(removed);
    }
    for (const file of [
      'lib/client/print.ts',
      'components/qr-label.tsx',
      'components/settings-view.tsx',
      'lib/i18n.ts',
      'next.config.ts',
    ]) {
      expect(read(file), file).not.toMatch(/bluetooth|gatt|esc.?pos|xolt-printer|ustax-printer/i);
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
