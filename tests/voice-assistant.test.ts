import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractVoiceFields } from '@/lib/server/voice-assistant';
import type { Repository } from '@/lib/server/repository';
import { VOICE_MAX_BYTES } from '@/lib/voice-assistant';

function repository(enabled = true) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: enabled })),
    organizationDirectory: vi.fn(async () => ({
      districts: [
        { id: 'chust-tumani', name: 'Chust tumani' },
        { id: 'pop-tumani', name: 'Pop tumani' },
      ],
      institutions: [
        { id: 'NAM-156', districtId: 'pop-tumani', name: 'Pop tuman 22-son oilaviy poliklinika' },
        { id: 'NAM-157', districtId: 'pop-tumani', name: 'Pop tuman 23-son oilaviy poliklinika' },
      ],
      saved: [],
    })),
  } as unknown as Repository;
}
function recording(
  type = 'audio/webm;codecs=opus',
  body = 'abc',
  extra: Record<string, string> = {},
) {
  return new Request('https://xolt.uz/api/ai/voice', {
    method: 'POST',
    headers: { 'content-type': type, ...extra },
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
        district: 'Chust tumani',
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
    gemini(JSON.stringify({ name: 'UTT apparati', phone: '123', district: 'Noma’lum tuman' }));
    expect(await extractVoiceFields(repository(), 'workspace-a', recording())).toEqual({
      events: [{ field: 'name', value: 'UTT apparati' }],
      needsReview: true,
    });
  });

  it('reuses an existing institution when the speaker abbreviates it', async () => {
    const fetch = gemini(
      JSON.stringify({ name: 'EKG apparati', organizationName: 'Pop tumani 22 o.p.' }),
    );
    expect(await extractVoiceFields(repository(), 'workspace-a', recording())).toEqual({
      events: [
        { field: 'tuman', optionId: 'pop-tumani', resetOrganization: true },
        { field: 'organizationName', value: 'Pop tuman 22-son oilaviy poliklinika' },
        { field: 'name', value: 'EKG apparati' },
      ],
      needsReview: false,
    });
    const body = JSON.parse(String(fetch.mock.calls[0][1].body));
    // The directory itself never travels upstream; only the district names do.
    expect(body.systemInstruction.parts[0].text).toContain('Pop tumani');
    expect(body.systemInstruction.parts[0].text).not.toContain('NAM-156');
    expect(body.generationConfig).toMatchObject({ temperature: 0, maxOutputTokens: 512 });
  });

  it('resolves a bare abbreviation against the district already chosen in the form', async () => {
    gemini(JSON.stringify({ organizationName: '23 o.p.' }));
    expect(
      await extractVoiceFields(
        repository(),
        'workspace-a',
        recording('audio/webm', 'abc', { 'x-ustaxona-district': 'pop-tumani' }),
      ),
    ).toEqual({
      events: [
        // The district is confirmed too; the form keeps it and its name.
        { field: 'tuman', optionId: 'pop-tumani', resetOrganization: true },
        { field: 'organizationName', value: 'Pop tuman 23-son oilaviy poliklinika' },
      ],
      needsReview: false,
    });
  });

  it('keeps a spoken institution the directory does not hold, and its district', async () => {
    gemini(
      JSON.stringify({ organizationName: 'Pop tumani yangi xususiy klinika', district: 'Pop' }),
    );
    expect(await extractVoiceFields(repository(), 'workspace-a', recording())).toEqual({
      events: [
        { field: 'tuman', optionId: 'pop-tumani', resetOrganization: true },
        { field: 'organizationName', value: 'Pop tumani yangi xususiy klinika' },
      ],
      needsReview: false,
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
