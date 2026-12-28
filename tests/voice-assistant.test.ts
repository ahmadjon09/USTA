import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractFieldsFromTranscript } from '@/lib/server/voice-assistant';
import { classifyVoiceGesture, pcmLevel, VOICE_GESTURE_LOCK_DY } from '@/lib/voice-asr';
import type { Repository } from '@/lib/server/repository';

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

const speak = (transcript: string) => ({ transcript });

describe('on-device transcript extraction (text only, no audio)', () => {
  it('sends transcript text upstream and returns only extracted form fields', async () => {
    const fetch = gemini(
      JSON.stringify({
        name: 'Mindray DP-10',
        serialNumber: '001B',
        phone: '901234567',
        district: 'Chust tumani',
        accessories: ['Kabel', 'Kabel'],
      }),
    );
    const result = await extractFieldsFromTranscript(
      repository(),
      'workspace-a',
      speak('Mindray DP-10 apparati, seriya 001B, telefon 90 123 45 67, Chust tumani, kabeli bor'),
    );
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
    const body = JSON.parse(String(options.body));
    // Text in, text out: the transcript travels as a text part, never audio.
    expect(body.contents[0].parts[0].text).toContain('Mindray DP-10 apparati');
    expect(body.contents[0].parts[0]).not.toHaveProperty('inlineData');
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json' });
    expect(result).not.toHaveProperty('apiKey');
  });

  it('returns no events for a transcript without device information', async () => {
    gemini('{}');
    expect(
      await extractFieldsFromTranscript(repository(), 'workspace-a', speak('salom, yaxshi kun')),
    ).toEqual({ events: [], needsReview: false });
  });

  it('does not call Gemini when disabled or the transcript is empty', async () => {
    const fetch = gemini('{}');
    await expect(
      extractFieldsFromTranscript(repository(false), 'workspace-a', speak('EKG')),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
    await expect(
      extractFieldsFromTranscript(repository(), 'workspace-a', speak('   ')),
    ).rejects.toMatchObject({ status: 400, code: 'TRANSCRIPT_EMPTY' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('skips invalid phone and district while applying usable fields', async () => {
    gemini(JSON.stringify({ name: 'UTT apparati', phone: '123', district: 'Noma’lum tuman' }));
    expect(
      await extractFieldsFromTranscript(repository(), 'workspace-a', speak('UTT apparati')),
    ).toEqual({
      events: [{ field: 'name', value: 'UTT apparati' }],
      needsReview: true,
    });
  });

  it('reuses an existing institution when the speaker abbreviates it', async () => {
    const fetch = gemini(
      JSON.stringify({ name: 'EKG apparati', organizationName: 'Pop tumani 22 o.p.' }),
    );
    expect(
      await extractFieldsFromTranscript(
        repository(),
        'workspace-a',
        speak('EKG apparati, Pop tumani 22 o.p.'),
      ),
    ).toEqual({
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
      await extractFieldsFromTranscript(repository(), 'workspace-a', {
        transcript: '23 o.p.',
        selectedDistrictId: 'pop-tumani',
      }),
    ).toEqual({
      events: [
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
    expect(
      await extractFieldsFromTranscript(
        repository(),
        'workspace-a',
        speak('Pop tumani yangi xususiy klinika'),
      ),
    ).toEqual({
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
      extractFieldsFromTranscript(repository(), 'workspace-a', speak('EKG apparati')),
    ).rejects.toMatchObject({ status: 502, code: 'GEMINI_INVALID_RESPONSE' });
  });
});

describe('voice capture gestures and level', () => {
  it('slides up to lock, slides left to cancel, small moves do nothing', () => {
    expect(classifyVoiceGesture(0, VOICE_GESTURE_LOCK_DY)).toBe('lock');
    expect(classifyVoiceGesture(0, VOICE_GESTURE_LOCK_DY - 40)).toBe('lock');
    expect(classifyVoiceGesture(-64, 10)).toBe('cancel');
    expect(classifyVoiceGesture(-120, 0)).toBe('cancel');
    expect(classifyVoiceGesture(8, -12)).toBeNull();
    expect(classifyVoiceGesture(0, 0)).toBeNull();
    // Lock wins when both thresholds are crossed in one move.
    expect(classifyVoiceGesture(-80, -80)).toBe('lock');
  });

  it('maps silence to 0 and loud speech into the visible range, clamped', () => {
    expect(pcmLevel(new Float32Array(64))).toBe(0);
    expect(pcmLevel(new Float32Array(64).fill(0.005))).toBeCloseTo(0.02, 5);
    expect(pcmLevel(new Float32Array(64).fill(0.1))).toBeCloseTo(0.4, 5);
    expect(pcmLevel(new Float32Array(64).fill(1))).toBe(1);
    expect(pcmLevel([])).toBe(0);
  });
});
