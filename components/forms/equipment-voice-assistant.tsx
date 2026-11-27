'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { OTHER_DISTRICT } from '@/lib/organization-directory';
import type { EquipmentInput } from '@/lib/types';
import {
  VOICE_AUDIO_TYPES,
  VOICE_DISTRICT_HEADER,
  VOICE_MAX_BYTES,
  VOICE_MAX_MS,
  VOICE_PATH,
  type VoiceResult,
  type VoiceToolEvent,
} from '@/lib/voice-assistant';
import { useI18n } from '../providers';

export type { VoiceToolEvent } from '@/lib/voice-assistant';
type Status = 'idle' | 'permission' | 'recording' | 'processing';
type Hold = {
  source: number | string;
  recorder?: MediaRecorder;
  stream?: MediaStream;
  timer?: number;
  started?: number;
  abort: AbortController;
  send?: (snapshot: EquipmentInput) => void;
};

function stopCapture(hold: Hold) {
  window.clearTimeout(hold.timer);
  if (hold.recorder?.state === 'recording') hold.recorder.stop();
  hold.stream?.getTracks().forEach((track) => track.stop());
}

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
  const active = useRef<Hold | null>(null);
  const latest = useRef({ getDraft, onToolEvent, disabled });
  latest.current = { getDraft, onToolEvent, disabled };

  function cancel() {
    const hold = active.current;
    if (!hold) return;
    active.current = null;
    hold.abort.abort();
    stopCapture(hold);
  }

  function notify(text: string, failed = false) {
    setError(failed);
    setMessage(text);
  }

  useEffect(() => {
    const blur = () => {
      const hold = active.current;
      if (!hold || hold.abort.signal.aborted || hold.recorder?.state === 'inactive') return;
      cancel();
      setStatus('idle');
    };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      cancel();
    };
  }, []);

  useEffect(() => {
    if (disabled && active.current) {
      cancel();
      setStatus('idle');
    }
  }, [disabled]);

  async function start(source: Hold['source']) {
    if (disabled || active.current) return;
    const mimeType =
      typeof MediaRecorder !== 'undefined' &&
      Object.keys(VOICE_AUDIO_TYPES).find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType || !navigator.mediaDevices?.getUserMedia) {
      notify(t('voiceUnsupported'), true);
      return;
    }
    const hold: Hold = { source, abort: new AbortController() };
    active.current = hold;
    notify('');
    setStatus('permission');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== hold) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      hold.stream = stream;
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
      hold.recorder = recorder;
      const chunks: Blob[] = [];
      let bytes = 0;
      let released = false;
      const fail = (text: string) => {
        if (active.current !== hold) return;
        cancel();
        setStatus('idle');
        notify(text, true);
      };
      recorder.ondataavailable = ({ data }) => {
        bytes += data.size;
        if (bytes > VOICE_MAX_BYTES) fail(t('voiceTooLong'));
        else if (data.size) chunks.push(data);
      };
      recorder.onerror = () => fail(t('voiceNoMicrophone'));
      // A recorder can also stop on its own (for example when unplugging a mic).
      // Only an explicit release may upload audio.
      recorder.addEventListener('stop', () => {
        if (!released) fail(t('voiceNoMicrophone'));
      });
      hold.started = performance.now();
      recorder.start(250);
      hold.timer = window.setTimeout(() => fail(t('voiceTooLong')), VOICE_MAX_MS);
      setStatus('recording');
      hold.send = (snapshot) => {
        released = true;
        recorder.addEventListener(
          'stop',
          async () => {
            if (active.current !== hold) return;
            try {
              if (!bytes) {
                notify(t('voiceTooShort'), true);
                return;
              }
              const district = snapshot.organizationDistrictId;
              const result = await api<VoiceResult>(VOICE_PATH, {
                method: 'POST',
                headers: {
                  'Content-Type': mimeType,
                  ...(district ? { [VOICE_DISTRICT_HEADER]: district } : {}),
                },
                body: new Blob(chunks, { type: mimeType }),
                signal: hold.abort.signal,
              });
              if (active.current !== hold) return;
              const current = latest.current.getDraft();
              if (latest.current.disabled || JSON.stringify(current) !== JSON.stringify(snapshot)) {
                notify(t('voiceFormChanged'), true);
                return;
              }
              let needsReview = result.needsReview;
              let count = 0;
              // The district scopes the institution, so apply it first even when
              // the server listed the name ahead of it.
              const ordered = [
                ...result.events.filter((item) => item.field === 'tuman'),
                ...result.events.filter((item) => item.field !== 'tuman'),
              ];
              for (const event of ordered) {
                if (event.field === 'tuman') {
                  const next = event.optionId === OTHER_DISTRICT ? null : event.optionId;
                  if (
                    next !== current.organizationDistrictId &&
                    current.organizationName &&
                    !ordered.some((item) => item.field === 'organizationName')
                  ) {
                    needsReview = true;
                    continue;
                  }
                  latest.current.onToolEvent({
                    ...event,
                    resetOrganization: next !== current.organizationDistrictId,
                  });
                } else latest.current.onToolEvent(event);
                count++;
              }
              notify(
                needsReview
                  ? t('voiceCheckFields')
                  : count
                    ? t('voiceApplied')
                    : t('voiceNothingFound'),
              );
            } catch (cause) {
              if (active.current === hold) notify(errorMessage(cause), true);
            } finally {
              if (active.current === hold) {
                active.current = null;
                setStatus('idle');
              }
            }
          },
          { once: true },
        );
        stopCapture(hold);
      };
    } catch (cause) {
      if (active.current !== hold) return;
      cancel();
      setStatus('idle');
      notify(
        t(
          cause instanceof DOMException && cause.name === 'NotAllowedError'
            ? 'voicePermissionDenied'
            : 'voiceNoMicrophone',
        ),
        true,
      );
    }
  }

  function release(source: Hold['source']) {
    const hold = active.current;
    if (!hold || hold.source !== source) return;
    const send = hold.send;
    if (
      hold.recorder?.state === 'recording' &&
      send &&
      performance.now() - (hold.started ?? 0) >= 300
    ) {
      setStatus('processing');
      send(latest.current.getDraft());
    } else if (hold.recorder?.state !== 'inactive') {
      cancel();
      setStatus('idle');
      notify(t(hold.recorder ? 'voiceTooShort' : 'voiceHoldAgain'), true);
    }
  }

  return (
    <section className="voice-assistant" aria-label={t('voiceAssistantTitle')}>
      <div className="voice-assistant-controls">
        <button
          type="button"
          className="voice-hold-button"
          data-recording={status === 'recording'}
          aria-describedby="equipment-voice-hint"
          disabled={disabled || status === 'processing'}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || active.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            void start(event.pointerId);
          }}
          onPointerUp={(event) => release(event.pointerId)}
          onPointerCancel={() => {
            if (status !== 'processing') {
              cancel();
              setStatus('idle');
            }
          }}
          onLostPointerCapture={(event) => {
            if (
              active.current?.source === event.pointerId &&
              active.current.recorder?.state !== 'inactive'
            ) {
              cancel();
              setStatus('idle');
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && active.current) {
              event.stopPropagation();
              cancel();
              setStatus('idle');
            }
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            if (!event.repeat) void start(event.key);
          }}
          onKeyUp={(event) => release(event.key)}
          onBlur={() => {
            if (
              active.current &&
              typeof active.current.source === 'string' &&
              active.current.recorder?.state !== 'inactive'
            ) {
              cancel();
              setStatus('idle');
            }
          }}
        >
          {status === 'processing' ? (
            <LoaderCircle size={18} className="voice-spinner" aria-hidden />
          ) : (
            <Mic size={18} aria-hidden />
          )}
          {t('voiceHold')}
        </button>
        {status === 'processing' && (
          <button
            type="button"
            className="voice-cancel-button"
            onClick={() => {
              cancel();
              setStatus('idle');
            }}
          >
            {t('cancel')}
          </button>
        )}
      </div>
      <p id="equipment-voice-hint">{t('voiceAssistantHint')}</p>
      <p className={error ? 'voice-assistant-error' : undefined} role="status">
        {status === 'permission'
          ? t('voicePermission')
          : status === 'recording'
            ? t('voiceRecording')
            : status === 'processing'
              ? t('voiceProcessing')
              : message}
      </p>
    </section>
  );
}
