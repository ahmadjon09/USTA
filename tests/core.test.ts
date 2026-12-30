import { describe, it, expect } from 'vitest';
import {
  equipmentSchema,
  equipmentUpdateSchema,
  phoneSchema,
  passwordSchema,
  passwordChangeSchema,
  workerSchema,
} from '@/lib/validation';
import {
  formatDate,
  formatTime,
  weekDay,
  normalizePhone,
  publicRecord,
  inferKind,
} from '@/lib/utils';
import {
  printBrowserLabel,
  printBrowserLabelSheet,
  printLabelTest,
  LABEL_PAGE_BOX,
  LABEL_ROTATION_FIX,
  LABEL_SAFE_WIDTH_MM,
  LABEL_SAFE_HEIGHT_MM,
} from '@/lib/client/print';
import { sixMonthsFrom } from '@/lib/server/auth';
import type { Equipment } from '@/lib/types';
import { DEFAULT_PREFERENCES } from '@/lib/display-preferences';
import { ACTIVITY_WINDOW_MS, creationDateRange } from '@/lib/date-range';
describe('validation and normalization', () => {
  it('normalizes Uzbek phone numbers', () =>
    expect(phoneSchema.parse('90 123 45 67')).toBe('+998901234567'));
  it('rejects malformed phone numbers', () => expect(() => phoneSchema.parse('123')).toThrow());
  it('still accepts printers as repairable equipment', () => {
    expect(inferKind('Epson EcoTank')).toBe('printer');
    expect(
      equipmentSchema.parse({ name: 'Epson EcoTank', phone: '+998901234567', kind: 'printer' })
        .kind,
    ).toBe('printer');
  });
  it('does not apply CREATE defaults to PATCH', () =>
    expect(equipmentUpdateSchema.parse({ version: 4, status: 'ready' })).toEqual({
      version: 4,
      status: 'ready',
    }));
  it('accepts six-character passwords and enforces the 72-byte boundary', () => {
    expect(passwordSchema.parse('123456')).toBe('123456');
    expect(() => passwordSchema.parse('12345')).toThrow();
    expect(() => passwordSchema.parse('ў'.repeat(40))).toThrow();
    expect(() => workerSchema.parse({
      fullName: 'Worker',
      phone: '+998901234567',
      password: '123456',
      role: 'worker',
    })).not.toThrow();
  });
  it('accepts a valid self-service password change', () =>
    expect(
      passwordChangeSchema.parse({
        currentPassword: 'XoltDemo2026!',
        newPassword: 'YangiParol2026!',
      }),
    ).toEqual({ currentPassword: 'XoltDemo2026!', newPassword: 'YangiParol2026!' }));
  it('rejects a short new password and an unchanged password', () => {
    expect(() =>
      passwordChangeSchema.parse({ currentPassword: 'XoltDemo2026!', newPassword: 'short' }),
    ).toThrow();
    expect(() =>
      passwordChangeSchema.parse({
        currentPassword: 'XoltDemo2026!',
        newPassword: 'XoltDemo2026!',
      }),
    ).toThrow();
  });
  it('accepts multiple image ids but rejects duplicates and more than ten', () => {
    const ids = Array.from(
      { length: 10 },
      (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    );
    expect(equipmentUpdateSchema.parse({ version: 1, photoIds: ids }).photoIds).toHaveLength(10);
    expect(() =>
      equipmentUpdateSchema.parse({ version: 1, receiptIds: [ids[0], ids[0]] }),
    ).toThrow();
    expect(() =>
      equipmentUpdateSchema.parse({
        version: 1,
        photoIds: [...ids, '00000000-0000-4000-8000-000000000011'],
      }),
    ).toThrow();
  });
  it('rejects unrecognized keys / mass assignment', () =>
    expect(() =>
      equipmentSchema.parse({
        name: 'Phone',
        serialNumber: 'SN1',
        ownerName: 'Owner',
        phone: '+998901234567',
        workspaceId: 'evil',
      }),
    ).toThrow());
});
describe('deterministic dates and persistence', () => {
  it('renders UTC+5 dates without relying on browser ICU', () => {
    expect(formatDate('2026-10-21T23:04:00Z')).toBe('22.10.2026');
    expect(formatTime('2026-10-21T23:04:00Z')).toBe('04:04');
    expect(weekDay('2026-10-21T23:04:00Z')).toBe('Pay');
  });
  it('renders Uzbek Cyrillic dates', () =>
    expect(
      formatDate('2026-10-22T00:00:00Z', 'cyrl', false, {
        ...DEFAULT_PREFERENCES,
        dateFormat: 'dd-MMM',
      }),
    ).toBe('22-окт'));
  it('builds Tashkent-local today, yesterday and month ranges', () => {
    const now = new Date('2026-10-22T18:30:00.000Z'); // 23:30 in Tashkent
    expect(creationDateRange('today', now)).toEqual({
      from: '2026-10-21T19:00:00.000Z',
      to: '2026-10-22T19:00:00.000Z',
    });
    expect(creationDateRange('yesterday', now)).toEqual({
      from: '2026-10-20T19:00:00.000Z',
      to: '2026-10-21T19:00:00.000Z',
    });
    expect(creationDateRange('thisMonth', now)).toEqual({
      from: '2026-09-30T19:00:00.000Z',
      to: '2026-10-31T19:00:00.000Z',
    });
    expect(creationDateRange(undefined, now)).toBeNull();
    expect(ACTIVITY_WINDOW_MS).toBe(86_400_000);
  });
  it('uses six calendar months and clamps the end of month', () => {
    expect(sixMonthsFrom(new Date('2026-08-31T12:00:00Z')).toISOString()).toBe(
      '2027-02-28T12:00:00.000Z',
    );
    expect(sixMonthsFrom(new Date('2026-10-22T12:00:00Z')).toISOString()).toBe(
      '2027-04-22T12:00:00.000Z',
    );
  });
});
describe('public QR privacy', () => {
  it('explicitly projects public fields, never spreading a private record', () => {
    const e = {
      shortId: 'ABC123',
      orderNumber: '000001',
      name: 'iPhone',
      status: 'repairing',
      breakdownAt: '2026-10-22',
      createdAt: '2026-10-22',
      repairedAt: null,
      unrepairedAt: null,
      returnedAt: null,
      phone: '+998901234567',
      ownerName: 'Private',
      receiptUrl: 'https://secret',
      issue: 'Private issue',
    } as Equipment;
    const pub = publicRecord(e, 'Workspace');
    expect(Object.keys(pub).sort()).toEqual(
      [
        'shortId',
        'orderNumber',
        'name',
        'status',
        'breakdownAt',
        'createdAt',
        'repairedAt',
        // The customer page shows why the stage closed: the fixed date or the
        // "tuzatilmadi" date, never both.
        'unrepairedAt',
        'returnedAt',
        'workspaceName',
        // The customer page addresses its photo through the public token; the
        // property is null when the device has no picture.
        'photoUrl',
        'qrSettings',
        // The customer sees who accepted the device (name, avatar, phone).
        'acceptedBy',
      ].sort(),
    );
  });
});
describe('thermal printer formatting', () => {
  it('renders single and batch 58×40 labels with workspace name and compact logo', async () => {
    class MockElement {
      tagName: string;
      id = '';
      className = '';
      textContent = '';
      alt = '';
      src = '';
      dataset: Record<string, string> = {};
      children: MockElement[] = [];
      constructor(tag: string) {
        this.tagName = tag.toLowerCase();
      }
      append(...nodes: MockElement[]) {
        this.children.push(...nodes);
      }
      remove() {}
      decode() {
        return Promise.resolve();
      }
      allText(): string {
        return this.textContent + this.children.map((c) => c.allText()).join(' ');
      }
      findByTag(tag: string): MockElement[] {
        const out: MockElement[] = this.tagName === tag ? [this] : [];
        for (const child of this.children) out.push(...child.findByTag(tag));
        return out;
      }
      findByClass(cls: string): MockElement[] {
        const out: MockElement[] = this.className === cls ? [this] : [];
        for (const child of this.children) out.push(...child.findByClass(cls));
        return out;
      }
    }
    let appendedRoot: MockElement | null = null;
    let printed = false;
    const bodyClasses: string[] = [];
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = {
      getElementById: () => null,
      createElement: (tag: string) => new MockElement(tag),
      // The print job injects its own `@page` rule into <head>.
      head: { append() {} },
      body: {
        append: (node: MockElement) => {
          appendedRoot = node;
        },
        classList: {
          add: (...names: string[]) => bodyClasses.push(...names),
          remove() {},
        },
      },
    } as unknown as Document;
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
      setTimeout: () => 1,
      clearTimeout() {},
      print: () => {
        printed = true;
      },
    } as unknown as Window & typeof globalThis;
    try {
      await printBrowserLabel(
        { toDataURL: () => 'data:image/png;base64,QR' } as unknown as HTMLCanvasElement,
        '000036',
        'UXA341',
        'Texno Usta Markazi',
        '/api/images/logo-1',
        {
          name: 'iPhone 13 Pro',
          ownerName: 'Dilshod Karimov',
          phone: '+998 90 123 45 67',
        },
      );
      expect(printed).toBe(true);
      // The single label is exactly one 58 × 40 mm page, and by default
      // nothing is rotated: what is designed is what gets printed.
      expect(appendedRoot!.className).toBe('print-label-page');
      expect(appendedRoot!.dataset.orientation).toBe('horizontal');
      expect(bodyClasses).toContain('printing-labels');
      expect(bodyClasses).toContain('label-orientation-horizontal');
      const thermalBrand = appendedRoot!.findByClass('print-label-brand')[0];
      expect(thermalBrand?.children[0]?.className).toBe('print-label-logo');
      expect(thermalBrand?.children[0]?.src).toBe('/api/images/logo-1');
      expect(thermalBrand?.children[1]?.tagName).toBe('h2');
      expect(thermalBrand?.children[1]?.textContent).toBe('Texno Usta Markazi');
      expect(appendedRoot!.findByClass('print-label-order')[0]?.textContent).toBe('#000036');
      expect(appendedRoot!.findByTag('h3')[0]?.textContent).toBe('iPhone 13 Pro');
      expect(appendedRoot!.findByClass('print-label-owner')[0]?.textContent).toBe(
        'Dilshod Karimov',
      );
      expect(appendedRoot!.findByClass('print-label-phone')[0]?.textContent).toBe(
        '+998 90 123 45 67',
      );
      expect(appendedRoot!.findByClass('print-label-qr-img')[0]?.src).toBe(
        'data:image/png;base64,QR',
      );
      expect(appendedRoot!.findByClass('print-label-short')[0]?.textContent).toBe('UXA341');

      printed = false;
      appendedRoot = null;
      bodyClasses.length = 0;
      await printBrowserLabelSheet(
        [
          {
            orderNumber: '000036',
            shortId: 'UXA341',
            name: 'iPhone 13 Pro',
            ownerName: 'Dilshod Karimov',
            phone: '+998 90 123 45 67',
            publicUrl: 'https://xolt.uz/q/token',
          },
          {
            orderNumber: '000037',
            shortId: 'B7C2D1',
            name: 'MacBook Air',
            ownerName: 'Nodira Yusupova',
            phone: '+998 91 765 43 21',
            publicUrl: 'https://xolt.uz/q/token-2',
          },
        ],
        {
          client: 'Mijoz',
          phone: 'Telefon raqami',
          workspaceName: 'Texno Usta Markazi',
          logoUrl: '/api/images/logo-1',
        },
      );
      expect(printed).toBe(true);
      expect(appendedRoot).not.toBeNull();
      // Batch printing is one 58 × 40 mm page per device - never a shared A4 sheet.
      expect(appendedRoot!.id).toBe('label-print-root');
      const pages = appendedRoot!.findByClass('print-label-page');
      expect(pages.map((p) => p.findByClass('print-label').length)).toEqual([1, 1]);
      expect(appendedRoot!.findByClass('print-label-qr-img')).toHaveLength(2);
      expect(bodyClasses).toContain('printing-label-print-root');
      expect(pages.every((p) => p.dataset.orientation === 'horizontal')).toBe(true);
      const a4Brand = appendedRoot!.findByClass('print-label-brand')[0];
      expect(a4Brand?.children[0]?.className).toBe('print-label-logo');
      expect(a4Brand?.children[0]?.src).toBe('/api/images/logo-1');
      expect(a4Brand?.children[1]?.tagName).toBe('h2');
      expect(a4Brand?.children[1]?.textContent).toBe('Texno Usta Markazi');
      expect(appendedRoot!.findByTag('dt')).toHaveLength(0);
      expect(appendedRoot!.findByClass('print-label-owner')[0]?.textContent).toBe(
        'Dilshod Karimov',
      );
      expect(appendedRoot!.findByClass('print-label-phone')[0]?.textContent).toBe(
        '+998 90 123 45 67',
      );
      const text = appendedRoot!.allText();
      expect(text).not.toContain('Mijoz');
      expect(text).not.toContain('Telefon raqami');
      expect(text).not.toContain('Egasining');
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
  it('honours supported orientations, normalizes old values and prints one label per page', async () => {
    class MockElement {
      tagName: string;
      id = '';
      className = '';
      textContent = '';
      alt = '';
      src = '';
      dataset: Record<string, string> = {};
      children: MockElement[] = [];
      constructor(tag: string) {
        this.tagName = tag.toLowerCase();
      }
      append(...nodes: MockElement[]) {
        this.children.push(...nodes);
      }
      remove() {}
      decode() {
        return Promise.resolve();
      }
      findByClass(cls: string): MockElement[] {
        const out: MockElement[] = this.className === cls ? [this as MockElement] : [];
        for (const child of this.children) out.push(...child.findByClass(cls));
        return out;
      }
    }
    const render = async (saved: string) => {
      // Held in an object so TypeScript does not narrow it to `never` after
      // the assignment that happens inside the document mock callback.
      const state: { root: MockElement | null } = { root: null };
      const bodyClasses: string[] = [];
      const prevDoc = globalThis.document;
      const prevWin = globalThis.window;
      globalThis.document = {
        getElementById: () => null,
        createElement: (tag: string) => new MockElement(tag),
        // The print job injects its own `@page` rule into <head>.
        head: { append() {} },
        body: {
          append: (node: MockElement) => {
            state.root = node;
          },
          classList: { add: (...names: string[]) => bodyClasses.push(...names), remove() {} },
        },
      } as unknown as Document;
      globalThis.window = {
        addEventListener() {},
        removeEventListener() {},
        requestAnimationFrame: (callback: FrameRequestCallback) => {
          callback(0);
          return 1;
        },
        setTimeout: () => 1,
        clearTimeout() {},
        print() {},
        localStorage: {
          getItem: (key: string) => (key === 'xolt-label-orientation' ? saved : null),
        },
      } as unknown as Window & typeof globalThis;
      try {
        await printBrowserLabel(
          { toDataURL: () => 'data:image/png;base64,QR' } as unknown as HTMLCanvasElement,
          '000036',
          'UXA341',
        );
      } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
      }
      return { appendedRoot: state.root as MockElement | null, bodyClasses };
    };
    for (const [saved, expected] of [
      ['horizontal', 'horizontal'],
      ['upside-down', 'upside-down'],
      ['vertical', 'horizontal'],
      ['vertical-reverse', 'horizontal'],
      ['portrait', 'horizontal'],
      ['portrait-reverse', 'horizontal'],
      ['invalid', 'horizontal'],
    ]) {
      const { appendedRoot, bodyClasses } = await render(saved);
      expect(appendedRoot!.dataset.orientation).toBe(expected);
      expect(bodyClasses).toContain(`label-orientation-${expected}`);
      // One card per page: a second card would print on the next sticker.
      expect(appendedRoot!.findByClass('print-label-page')).toHaveLength(1);
      expect(appendedRoot!.findByClass('print-label')).toHaveLength(1);
    }
  });
  it('keeps the printed content inside a 54 × 36 mm safe area on a 58 × 40 sticker', () => {
    // The driver supplies a 2 mm physical inset on each edge.
    expect(LABEL_SAFE_WIDTH_MM).toBe(54);
    expect(LABEL_SAFE_HEIGHT_MM).toBe(36);
    expect(LABEL_SAFE_WIDTH_MM).toBeLessThan(58);
    expect(LABEL_SAFE_HEIGHT_MM).toBeLessThan(40);
  });
  it('maps how the sticker came out to the layout that fixes the rotation', () => {
    // The browser or driver may turn the page; pre-rotating the content the
    // other way cancels it. This is what the two-click calibrator uses.
    expect(LABEL_ROTATION_FIX.upright).toBe('horizontal');
    expect(LABEL_ROTATION_FIX.cw).toBe('vertical-reverse');
    expect(LABEL_ROTATION_FIX.ccw).toBe('vertical');
    expect(LABEL_ROTATION_FIX.flip).toBe('upside-down');
  });
  it('requests a matching @page box for each orientation', () => {
    // Even legacy orientations request the same physical sticker size.
    expect(LABEL_PAGE_BOX.horizontal).toEqual({ width: 58, height: 40 });
    expect(LABEL_PAGE_BOX['upside-down']).toEqual({ width: 58, height: 40 });
    expect(LABEL_PAGE_BOX.vertical).toEqual({ width: 58, height: 40 });
    expect(LABEL_PAGE_BOX['vertical-reverse']).toEqual({ width: 58, height: 40 });
    expect(LABEL_PAGE_BOX.portrait).toEqual({ width: 58, height: 40 });
    expect(LABEL_PAGE_BOX['portrait-reverse']).toEqual({ width: 58, height: 40 });
  });
  it('prints a single calibration label that names the page size and mode', async () => {
    class MockElement {
      tagName: string;
      id = '';
      className = '';
      textContent = '';
      alt = '';
      src = '';
      dataset: Record<string, string> = {};
      children: MockElement[] = [];
      constructor(tag: string) {
        this.tagName = tag.toLowerCase();
      }
      append(...nodes: MockElement[]) {
        this.children.push(...nodes);
      }
      remove() {}
      decode() {
        return Promise.resolve();
      }
      allText(): string {
        return this.textContent + this.children.map((c) => c.allText()).join(' ');
      }
      findByClass(cls: string): MockElement[] {
        const out: MockElement[] = this.className === cls ? [this as MockElement] : [];
        for (const child of this.children) out.push(...child.findByClass(cls));
        return out;
      }
    }
    let appendedRoot: MockElement | null = null;
    let printed = false;
    const bodyClasses: string[] = [];
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = {
      getElementById: () => null,
      createElement: (tag: string) => new MockElement(tag),
      // The print job injects its own `@page` rule into <head>.
      head: { append() {} },
      body: {
        append: (node: MockElement) => {
          appendedRoot = node;
        },
        classList: { add: (...names: string[]) => bodyClasses.push(...names), remove() {} },
      },
    } as unknown as Document;
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
      setTimeout: () => 1,
      clearTimeout() {},
      print: () => {
        printed = true;
      },
    } as unknown as Window & typeof globalThis;
    try {
      await printLabelTest('upside-down', '180° teskari');
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
    expect(printed).toBe(true);
    expect(appendedRoot!.findByClass('print-label-page')).toHaveLength(1);
    const card = appendedRoot!.children[0];
    expect(card.className).toContain('print-label-test');
    expect(appendedRoot!.findByClass('print-label-page')).toHaveLength(1);
    expect(appendedRoot!.allText()).toContain('54 × 36 mm');
    expect(appendedRoot!.allText()).toContain('Sinov yorlig‘i · Ustaxona');
    // The arrow tells the user which way is up when the page is turned.
    expect(appendedRoot!.allText()).toContain('↑');
    expect(appendedRoot!.allText()).toContain('180° teskari');
    expect(bodyClasses).toContain('label-orientation-upside-down');
  });
});
