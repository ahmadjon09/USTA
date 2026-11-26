import { describe, expect, it } from 'vitest';
import { liveToolCallKey } from '@/lib/live-tool-key';

describe('Gemini Live tool call de-duplication', () => {
  it('deduplicates identical tool arguments even when provider call ids differ', () => {
    const first = liveToolCallKey({
      id: 'call_123',
      name: 'open_order',
      args: { order_no: '78' },
    });
    const retry = liveToolCallKey({
      id: 'call_456',
      name: 'open_order',
      args: { order_no: '78' },
    });
    expect(retry).toBe(first);
  });

  it('uses stable argument ordering and keeps different operations distinct', () => {
    const first = liveToolCallKey({
      name: 'update_device',
      args: { status: 'ready', order_no: '78' },
    });
    const reordered = liveToolCallKey({
      name: 'update_device',
      args: { order_no: '78', status: 'ready' },
    });
    const otherArgs = liveToolCallKey({
      name: 'update_device',
      args: { order_no: '79', status: 'ready' },
    });
    const otherTool = liveToolCallKey({
      name: 'open_order',
      args: { status: 'ready', order_no: '78' },
    });
    expect(reordered).toBe(first);
    expect(otherArgs).not.toBe(first);
    expect(otherTool).not.toBe(first);
  });
});
