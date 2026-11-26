import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Brand } from '@/components/ui/primitives';
import { toCyrillic, translate, words } from '@/lib/i18n';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));

describe('Uzbek translations', () => {
  it('preserves capitalization, Uzbek apostrophes and common Cyrillic spelling', () => {
    expect(translate('cyrl', 'ownerName')).toBe('Эгасининг исми');
    expect(translate('cyrl', 'density')).toBe('Элементлар оралиғи');
    expect(translate('cyrl', 'clearFilters')).toBe('Фильтрларни тозалаш');
    expect(toCyrillic('O‘zbekcha, g‘isht va ta’mir')).toBe('Ўзбекча, ғишт ва таъмир');
    expect(translate('cyrl', 'notAvailable')).toBe('Маълумот йўқ');
  });

  it('keeps product names, abbreviations, model numbers, units and shortcuts legible', () => {
    expect(translate('cyrl', 'qrLabel')).toBe('Буюртма QR коди');
    expect(translate('cyrl', 'exportSubtitle')).toContain('Excel файлда');
    expect(translate('cyrl', 'photoHint')).toBe('JPEG, PNG, HEIC ва бошқа расмлар · 20 MB гача');
    expect(translate('cyrl', 'equipmentPlaceholder')).toBe('Масалан, Mindray DP-10 UTT аппарати');
    expect(translate('cyrl', 'clock12')).toBe('12 соат (02:45 PM)');
    expect(translate('cyrl', 'printSetup3')).toContain('Ctrl+Shift+P');
    expect(translate('cyrl', 'printSetupMore')).toContain('docs/XPRINTER-365B-SOZLASH.md');
    expect(toCyrillic('Excelga eksport va QR kod')).toBe('Excelга экспорт ва QR код');
  });

  it('uses clear copy without long dash characters in either script', () => {
    for (const key of Object.keys(words)) {
      for (const locale of ['latn', 'cyrl'] as const) {
        expect(translate(locale, key), `${key} (${locale})`).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(translate('latn', 'printSetup2')).not.toContain('dop etish');
    expect(translate('latn', 'labelOrientationHint')).toContain('54×36 mm');
    expect(translate('latn', 'labelOrientationUpsideDown')).toBe('180° teskari');
  });
});

describe('Ustaxona identity', () => {
  it('uses the same accessible wordmark and versioned logo in normal and compact layouts', () => {
    const regular = renderToStaticMarkup(createElement(Brand));
    const compact = renderToStaticMarkup(createElement(Brand, { compact: true }));
    for (const html of [regular, compact]) {
      expect(html).toContain('Ustaxona');
      expect(html).toContain('/icons/icon.svg?v=ustaxona');
      expect(html).not.toMatch(/\bxolt\b/i);
    }
    expect(compact).toContain('sr-only');
  });

  it('ships a matching PWA manifest and correctly sized PNG icons', () => {
    const manifest = JSON.parse(read('public/manifest.json').toString('utf8'));
    expect(manifest.name).toBe('Ustaxona');
    expect(manifest.short_name).toBe('Ustaxona');
    expect(manifest.icons).toHaveLength(3);
    for (const icon of manifest.icons) expect(icon.src).toMatch(/\?v=ustaxona$/);
    expect(
      manifest.icons.find((icon: { purpose: string }) => icon.purpose === 'maskable'),
    ).toBeTruthy();
    for (const [filename, size] of [
      ['icon-192.png', 192],
      ['icon-512.png', 512],
      ['maskable-512.png', 512],
      ['apple-touch-icon.png', 180],
    ] as const) {
      const png = read(`public/icons/${filename}`);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    const svg = read('public/icons/icon.svg').toString('utf8');
    expect(svg).toContain('viewBox="0 0 512 512"');
    expect(svg).toContain('#27402d');
  });
});
