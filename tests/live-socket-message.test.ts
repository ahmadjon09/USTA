import { describe, expect, it } from 'vitest';
import { websocketMessageText } from '@/lib/live-socket-message';

describe('Gemini Live WebSocket message decoding', () => {
  const json = JSON.stringify({ setupComplete: {} });

  it('keeps text frames unchanged', async () => {
    await expect(websocketMessageText(json)).resolves.toBe(json);
  });

  it('decodes binary ArrayBuffer frames before JSON parsing', async () => {
    const bytes = new TextEncoder().encode(json);
    await expect(websocketMessageText(bytes.buffer)).resolves.toBe(json);
  });

  it('decodes Blob frames before JSON parsing', async () => {
    await expect(websocketMessageText(new Blob([json]))).resolves.toBe(json);
  });

  it('ignores unsupported event payload types', async () => {
    await expect(websocketMessageText({ data: json })).resolves.toBeNull();
  });
});
