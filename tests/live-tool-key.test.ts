import { describe, expect, it } from 'vitest';
import { liveToolCallKey } from '@/lib/live-tool-key';

describe('Gemini Live tool call de-duplication', () => {
  it('uses the provider call id when present', () => {
    expect(liveToolCallKey({ id: 'call_123', name: 'get_tumanlar' })).toBe('call_123:get_tumanlar');
  });

  it('falls back to name and args for calls without an id', () => {
    const first = liveToolCallKey({ name: 'fill_field', args: { field_name: 'name' } });
    const same = liveToolCallKey({ name: 'fill_field', args: { field_name: 'name' } });
    const other = liveToolCallKey({ name: 'fill_field', args: { field_name: 'phone' } });
    expect(same).toBe(first);
    expect(other).not.toBe(first);
  });
});
