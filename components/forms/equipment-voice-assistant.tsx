'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic } from 'lucide-react';
import { OnDeviceAsr } from '@/lib/client/on-device-asr';
import { streamVoiceFill, VoiceFillError } from '@/lib/client/voice-fill-stream';
import { OTHER_DISTRICT } from '@/lib/organization-directory';
import type { EquipmentInput } from '@/lib/types';
import type { VoiceFillStreamEvent } from '@/lib/voice-fill';
import type { VoiceToolEvent } from '@/lib/voice-assistant';
import { useI18n } from '../providers';

export type { VoiceToolEvent } from '@/lib/voice-assistant';
type Status = 'idle' | 'permission' | 'loading' | 'recording' | 'processing';

const PARTIAL_DEBOUNCE_MS = 700;

/**
 * Push-to-talk intake: hold the button, speak Uzbek, watch the transcript
 * appear live and the form fields fill while speaking.
 *
 * Transcription runs fully on-device (Uzbek Whisper in a Worker — see
 * `lib/client/on-device-asr.ts`); only the transcript text is streamed to the
 * `/api/ai/fill` proxy, which forwards it to Gemini and streams field updates
 * back. No audio ever leaves the device.
 */
export function EquipmentVoiceAssistant({
  disabled,
  getDraft,
  onToolEvent,
}: {
  disabled: boolean;
  getDraft: () => EquipmentInput;
  onToolEvent: (event: VoiceToolEvent) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [liveText, setLiveText] = useState('');
  const [modelProgress, setModelProgress] = useState<number | null>(null);

  const asrRef = useRef<OnDeviceAsr | null>(null);
  const holdRef = useRef<{ source: number | string; started: number } | null>(null);
  const fillAbortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | undefined>(undefined);
  const lastSentRef = useRef('');
  const appliedCountRef = useRef(0);
  const needsReviewRef = useRef(false);
  const runRef = useRef(0);
  const latest = useRef({ getDraft, onToolEvent, disabled });
  latest.current = { getDraft, onToolEvent, disabled };

  function notify(text: string, failed = false) {
    setError(failed);
    setMessage(text);
  }

  function getAsr(): OnDeviceAsr {
    if (!asrRef.current) {
      asrRef.current = new OnDeviceAsr({
        onPartial: (text) => {
          setLiveText(text);
          schedulePartialFill(text);
        },
        onStatus: (next, detail) => {
          if (next === 'loading-model') {
            setModelProgress(detail ?? 0);
            setStatus((current) => (current === 'recording' ? current : 'loading'));
          } else if (next === 'ready') {
            setModelProgress(null);
          } else if (next === 'recording') {
            setModelProgress(null);
            setStatus('recording');
          }
        },
        onError: (detail) => {
          if (detail === 'too-long') {
            notify(t('voiceTooLong'), true);
            return;
          }
          notify(t('voiceAsrUnavailable'), true);
        },
      });
    }
    return asrRef.current;
  }

  function applyFillEvent(event: Extract<VoiceFillStreamEvent, { type: 'fields' }>) {
    if (latest.current.disabled) return;
    // The district scopes the institution, so apply it first even when the
    // server listed the name ahead of it (same rule as the old batch flow).
    const ordered = [
      ...event.events.filter((item) => item.field === 'tuman'),
      ...event.events.filter((item) => item.field !== 'tuman'),
    ];
    const current = latest.current.getDraft();
    for (const item of ordered) {
      if (item.field === 'tuman') {
        const next = item.optionId === OTHER_DISTRICT ? null : item.optionId;
        latest.current.onToolEvent({
          ...item,
          resetOrganization: next !== current.organizationDistrictId,
        });
      } else {
        latest.current.onToolEvent(item);
      }
      appliedCountRef.current++;
    }
    if (event.needsReview) needsReviewRef.current = true;
  }

  async function sendFill(transcript: string, partial: boolean, run: number): Promise<void> {
    const text = transcript.trim();
    if (!text || text === lastSentRef.current) return;
    lastSentRef.current = text;
    fillAbortRef.current?.abort();
    const controller = new AbortController();
    fillAbortRef.current = controller;
    try {
      await streamVoiceFill(
        {
          transcript: text,
          partial,
          selectedDistrictId: latest.current.getDraft().organizationDistrictId ?? null,
        },
        {
          signal: controller.signal,
          onEvent: (event) => {
            if (runRef.current !== run) return;
            if (event.type === 'fields') applyFillEvent(event);
          },
        },
      );
    } catch (cause) {
      if (runRef.current !== run || controller.signal.aborted) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      notify(
        cause instanceof VoiceFillError
          ? cause.message
          : t('voiceAsrUnavailable'),
        true,
      );
    }
  }

  function schedulePartialFill(text: string) {
    // Cost guard: partials are debounced and only sent once the transcript
    // holds a couple of words; the newest text supersedes any in-flight call.
    window.clearTimeout(debounceRef.current);
    if (text.trim().split(/\s+/).filter(Boolean).length < 2) return;
    const run = runRef.current;
    debounceRef.current = window.setTimeout(() => {
      void sendFill(text, true, run);
    }, PARTIAL_DEBOUNCE_MS);
  }

  function cancel() {
    runRef.current++;
    holdRef.current = null;
    window.clearTimeout(debounceRef.current);
    fillAbortRef.current?.abort();
    fillAbortRef.current = null;
    asrRef.current?.cancel();
    setLiveText('');
    lastSentRef.current = '';
    setStatus('idle');
  }

  useEffect(() => {
    const blur = () => {
      if (!holdRef.current) return;
      cancel();
    };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      runRef.current++;
      fillAbortRef.current?.abort();
      asrRef.current?.dispose();
      asrRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (disabled && holdRef.current) cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  async function start(source: number | string) {
    if (disabled || holdRef.current) return;
    if (typeof Worker === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      notify(t('voiceUnsupported'), true);
      return;
    }
    const run = ++runRef.current;
    holdRef.current = { source, started: performance.now() };
    appliedCountRef.current = 0;
    needsReviewRef.current = false;
    lastSentRef.current = '';
    setLiveText('');
    notify('');
    setStatus('permission');
    try {
      await getAsr().start();
      if (runRef.current !== run || !holdRef.current) {
        asrRef.current?.cancel();
        return;
      }
      setStatus('recording');
    } catch (cause) {
      if (runRef.current !== run) return;
      holdRef.current = null;
      setStatus('idle');
      notify(
        t(
          cause instanceof DOMException && cause.name === 'NotAllowedError'
            ? 'voicePermissionDenied'
            : cause instanceof DOMException && cause.name === 'NotSupportedError'
              ? 'voiceUnsupported'
              : 'voiceNoMicrophone',
        ),
        true,
      );
    }
  }

  async function release(source: number | string) {
    const hold = holdRef.current;
    if (!hold || hold.source !== source) return;
    const run = runRef.current;
    window.clearTimeout(debounceRef.current);
    const heldMs = performance.now() - hold.started;
    setStatus('processing');
    let finalText = '';
    try {
      finalText = (await getAsr().stop()).trim();
    } catch {
      finalText = liveText.trim();
    }
    if (runRef.current !== run || !holdRef.current) return;
    holdRef.current = null;
    if (heldMs < 300 || !finalText) {
      setStatus('idle');
      setLiveText('');
      notify(t('voiceTooShort'), true);
      return;
    }
    await sendFill(finalText, false, run);
    if (runRef.current !== run) return;
    setStatus('idle');
    notify(
      needsReviewRef.current
        ? t('voiceCheckFields')
        : appliedCountRef.current
          ? t('voiceApplied')
          : t('voiceNothingFound'),
      needsReviewRef.current,
    );
  }

  const busy = status === 'permission' || status === 'loading' || status === 'recording';
  const statusText =
    status === 'permission'
      ? t('voicePermission')
      : status === 'loading'
        ? `${t('voiceModelLoading')}${modelProgress !== null ? ` ${Math.round(modelProgress * 100)}%` : ''}`
        : status === 'recording'
          ? t('voiceRecording')
          : status === 'processing'
            ? t('voiceProcessing')
            : message;

  return (
    <section className="voice-assistant" aria-label={t('voiceAssistantTitle')}>
      <div className="voice-assistant-controls">
        <button
          type="button"
          className="voice-hold-button"
          data-recording={status === 'recording' || status === 'loading'}
          aria-describedby="equipment-voice-hint"
          disabled={disabled || status === 'processing'}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || holdRef.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            void start(event.pointerId);
          }}
          onPointerUp={(event) => void release(event.pointerId)}
          onPointerCancel={() => {
            if (status !== 'processing') cancel();
          }}
          onLostPointerCapture={(event) => {
            if (holdRef.current?.source === event.pointerId && status !== 'processing') {
              cancel();
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && holdRef.current) {
              event.stopPropagation();
              cancel();
            }
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            if (!event.repeat) void start(event.key);
          }}
          onKeyUp={(event) => void release(event.key)}
          onBlur={() => {
            if (holdRef.current && typeof holdRef.current.source === 'string') cancel();
          }}
        >
          {status === 'processing' || status === 'loading' ? (
            <LoaderCircle size={18} className="voice-spinner" aria-hidden />
          ) : (
            <Mic size={18} aria-hidden />
          )}
          {t('voiceHold')}
        </button>
        {(busy || status === 'processing') && (
          <button
            type="button"
            className="voice-cancel-button"
            onClick={() => cancel()}
          >
            {t('cancel')}
          </button>
        )}
      </div>
      <p id="equipment-voice-hint">{t('voiceAssistantHint')}</p>
      <p>{t('voiceOnDeviceOnly')}</p>
      {liveText && (status === 'recording' || status === 'loading' || status === 'processing') && (
        <p className="voice-live-transcript" aria-live="polite">
          <span className="voice-live-label">{t('voiceLiveTranscript')}:</span> {liveText}
        </p>
      )}
      <p className={error ? 'voice-assistant-error' : undefined} role="status">
        {statusText}
      </p>
    </section>
  );
}
