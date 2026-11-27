import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractVoiceFields } from '@/lib/server/voice-assistant';
import type { Repository } from '@/lib/server/repository';
import { VOICE_MAX_BYTES } from '@/lib/voice-assistant';

function repository(enabled = true) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: enabled })),
    organizationDirectory: vi.fn(async () => ({
      districts: [{ id: 'chust-tumani', name: 'Chust tumani' }],
    })),
  } as unknown as Repository;
}
function recording(type = 'audio/webm;codecs=opus', body = 'abc') {
  return new Request('https://xolt.uz/api/ai/voice', {
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });
}
function gemini(text: string, finishReason = 'STOP') {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  const call = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ candidates: [{ finishReason, content: { parts: [{ text }] } }] }),
  );
  vi.stubGlobal('fetch', call);
  return call;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('push-to-talk equipment extraction', () => {
  it('sends one server-side audio request and returns only extracted form fields', async () => {
    const fetch = gemini(
      JSON.stringify({
        name: 'Mindray DP-10',
        serialNumber: '001B',
        phone: '901234567',
        districtId: 'chust-tumani',
        accessories: ['Kabel', 'Kabel'],
      }),
    );
    const result = await extractVoiceFields(repository(), 'workspace-a', recording());
    expect(result).toEqual({
      events: [
        { field: 'tuman', optionId: 'chust-tumani', resetOrganization: true },
        { field: 'name', value: 'Mindray DP-10' },
        { field: 'serialNumber', value: '001B' },
        { field: 'phone', value: '+998901234567' },
        { field: 'accessories', value: ['Kabel'] },
      ],
      needsReview: false,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toContain('/gemini-3.1-flash-lite:generateContent');
    expect(options.headers).toMatchObject({ 'x-goog-api-key': 'test-key' });
    expect(JSON.parse(String(options.body))).toMatchObject({
      contents: [{ parts: [{ inlineData: { mimeType: 'audio/webm', data: 'YWJj' } }] }],
      generationConfig: { responseMimeType: 'application/json' },
    });
    expect(result).not.toHaveProperty('apiKey');
  });

  it('maps Safari MP4 audio to M4A and keeps the draft unchanged for silence', async () => {
    const fetch = gemini('{}');
    expect(await extractVoiceFields(repository(), 'workspace-a', recording('audio/mp4'))).toEqual({
      events: [],
      needsReview: false,
    });
    expect(String(fetch.mock.calls[0][1].body)).toContain('audio/m4a');
  });

  it('does not send disabled, invalid, empty or oversized requests upstream', async () => {
    const fetch = gemini('{}');
    await expect(
      extractVoiceFields(repository(false), 'workspace-a', recording()),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
    await expect(
      extractVoiceFields(repository(), 'workspace-a', recording('application/json')),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      extractVoiceFields(repository(), 'workspace-a', recording('audio/webm', '')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      extractVoiceFields(
        repository(),
        'workspace-a',
        recording('audio/webm', 'x'.repeat(VOICE_MAX_BYTES + 1)),
      ),
    ).rejects.toMatchObject({ status: 413 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('skips invalid phone and district while applying usable fields', async () => {
    gemini(JSON.stringify({ name: 'UTT apparati', phone: '123', districtId: 'unknown' }));
    expect(await extractVoiceFields(repository(), 'workspace-a', recording())).toEqual({
      events: [{ field: 'name', value: 'UTT apparati' }],
      needsReview: true,
    });
  });

  it.each([
    ['not json', 'STOP'],
    ['{"photoId":"made-up"}', 'STOP'],
    ['{}', 'MAX_TOKENS'],
  ])('rejects invalid or truncated provider output', async (text, reason) => {
    gemini(text, reason);
    await expect(
      extractVoiceFields(repository(), 'workspace-a', recording()),
    ).rejects.toMatchObject({ status: 502, code: 'GEMINI_INVALID_RESPONSE' });
  });
});
