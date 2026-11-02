import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLowEndDevice, isStandalone } from '@/lib/client/perf';

/**
 * The perf tier decides whether the phone keeps blur, shadows and animation.
 * It must recognise genuinely old hardware without tagging every current
 * iPhone (Safari exposes no device memory at all).
 */
function device(hints: {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  connection?: { saveData?: boolean; effectiveType?: string };
  standalone?: boolean;
  displayMode?: boolean;
}) {
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({
      matches: query.includes('standalone') ? (hints.displayMode ?? false) : false,
    }),
  });
  vi.stubGlobal('navigator', {
    deviceMemory: hints.deviceMemory,
    hardwareConcurrency: hints.hardwareConcurrency,
    connection: hints.connection,
    standalone: hints.standalone,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('device performance tier', () => {
  it('flags low-memory Android phones', () => {
    device({ deviceMemory: 2, hardwareConcurrency: 8 });
    expect(isLowEndDevice()).toBe(true);
  });

  it('leaves current iPhones (no device memory, 6 cores) on the full tier', () => {
    device({ hardwareConcurrency: 6 });
    expect(isLowEndDevice()).toBe(false);
  });

  it('flags few-core devices and data-saver connections', () => {
    device({ hardwareConcurrency: 2 });
    expect(isLowEndDevice()).toBe(true);
    device({ deviceMemory: 8, hardwareConcurrency: 8, connection: { saveData: true } });
    expect(isLowEndDevice()).toBe(true);
    device({ deviceMemory: 8, hardwareConcurrency: 8, connection: { effectiveType: '2g' } });
    expect(isLowEndDevice()).toBe(true);
  });

  it('keeps a fast phone on the high tier', () => {
    device({ deviceMemory: 8, hardwareConcurrency: 8, connection: { effectiveType: '4g' } });
    expect(isLowEndDevice()).toBe(false);
  });

  it('detects an installed window', () => {
    device({ displayMode: true });
    expect(isStandalone()).toBe(true);
    device({});
    expect(isStandalone()).toBe(false);
  });
});
