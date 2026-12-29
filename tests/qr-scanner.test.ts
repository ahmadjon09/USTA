// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QRScanner } from '../components/forms/qr-scanner';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/lib/client/api', () => ({
  api: mocks.api,
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock('../components/providers', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

let container: HTMLDivElement;
let root: Root;
const onFound = vi.fn();

function renderScanner() {
  act(() => {
    root.render(createElement(QRScanner, { onFound }));
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.api.mockReset();
  onFound.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
});

describe('QR scanner archive routing', () => {
  it('propagates the archived flag from camera detection', async () => {
    const stopTrack = vi.fn();
    const media = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(media) },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const publicToken = 'a'.repeat(32);
    const detect = vi.fn().mockResolvedValue([{ rawValue: 'https://xolt.uz/q/' + publicToken }]);
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      detect = detect;
    };
    mocks.api.mockResolvedValue({ id: 'archived-id', archived: true });
    renderScanner();

    await act(async () => {
      container
        .querySelector('.scanner-controls button')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(onFound).toHaveBeenCalledExactlyOnceWith('archived-id', true));
    });
    expect(detect).toHaveBeenCalled();
    expect(mocks.api).toHaveBeenCalledWith('/api/qr/resolve?code=' + publicToken);
    expect(stopTrack).toHaveBeenCalled();
  });

  it('propagates the archived flag from manual code entry', async () => {
    mocks.api.mockResolvedValue({ id: 'archived-id', archived: true });
    renderScanner();
    const input = container.querySelector('input') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'manual-code');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mocks.api).toHaveBeenCalledWith('/api/qr/resolve?code=manual-code');
    expect(onFound).toHaveBeenCalledExactlyOnceWith('archived-id', true);
  });
});
