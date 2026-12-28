'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Lock, Mic, X } from 'lucide-react';
import { OnDeviceAsr } from '@/lib/client/on-device-asr';
import { streamVoiceFill, VoiceFillError } from '@/lib/client/voice-fill-stream';
import { classifyVoiceGesture, VOICE_TAP_MAX_MS } from '@/lib/voice-asr';
import { OTHER_DISTRICT } from '@/lib/organization-directory';
import type { EquipmentInput } from '@/lib/types';
import type { VoiceFillStreamEvent } from '@/lib/voice-fill';
import type { VoiceToolEvent } from '@/lib/voice-assistant';
import { readLocal, writeLocal } from '@/lib/client/storage';
import { useI18n } from '../providers';

export type { VoiceToolEvent } from '@/lib/voice-assistant';
type Status = 'idle' | 'permission' | 'loading' | 'recording' | 'processing';
type CaptureMode = 'hold' | 'locked';

interface Capture {
  source: number | string;
  startedAt: number;
  mode: CaptureMode;
  startX: number;
  startY: number;
}

const PARTIAL_DEBOUNCE_MS = 550;

/** Persisted on this device once the gesture hints have been shown & used. */
export const VOICE_HINTS_SEEN_KEY = 'xolt-voice-hints-seen';

function buzz(ms: number) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* Haptics are a nicety, never a requirement. */
  }
}

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60),
    seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Push-to-talk intake with a Telegram-style lock: hold the button and speak,
 * tap (or slide up) to lock the recording and keep talking hands-free, slide
 * left to discard. While speaking, the on-device transcript streams to the
 * `/api/ai/fill` proxy and Gemini's field updates fill the form live;
 * releasing (or tapping when locked) sends the final text.
 *
 * Transcription runs fully on-device (tinyasr in a Worker — see
 * `lib/client/on-device-asr.ts`); only transcript text ever leaves the device.
 *
 * Only *committed* words go to Gemini (the `onStable` callback), never the
 * half-recognized tail that is still on screen: the recognizer appends final
 * words every few hundred milliseconds, so the form fills while the technician
 * speaks, but a word that later changes cannot land in a field and then flip.
 * A finished thought (the model's end-of-turn signal) flushes immediately.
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
  /** A live hint while recording (microphone silent / model silent). */
  const [hint, setHint] = useState('');
  const [locked, setLocked] = useState(false);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [modelReady, setModelReady] = useState(false);
  // Hints teach the gestures once; after the first recording (or an explicit
  // dismiss) they never appear on this device again.
  const [hintsSeen, setHintsSeen] = useState(() => readLocal(VOICE_HINTS_SEEN_KEY) === '1');
  // Vaqtinchalik yashirish: panelni yig‘ib qo‘yish (modal yopilganda tiklanadi),
  // shunda maydonlarni mikrofon panelisiz to‘ldirish mumkin bo‘ladi.
  const [dismissed, setDismissed] = useState(false);

  const asrRef = useRef<OnDeviceAsr | null>(null);
  const holdRef = useRef<Capture | null>(null);
  const fillAbortRef = useRef<AbortController | null>(null);
  const fillRequestRef = useRef(0);
  const debounceRef = useRef<number | undefined>(undefined);
  const lastSentRef = useRef('');
  const lastSentPartialRef = useRef<boolean | null>(null);
  const lastEouTextRef = useRef('');
  /** Newest committed transcript (what forms fill from). */
  const lastStableRef = useRef('');
  const lastSentWordsRef = useRef(0);
  const appliedCountRef = useRef(0);
  const needsReviewRef = useRef(false);
  const runRef = useRef(0);
  const liveTextRef = useRef('');
  // Watchdog: when did the microphone last carry signal, and when did the model
  // last answer? Without these two timestamps "it doesn't work" is unfalsifiable.
  const signalRef = useRef({ lastHeardAt: 0, lastEventAt: 0 });
  const hintRef = useRef('');
  // The click that follows a lock gesture must not stop the recording.
  const suppressClickUntilRef = useRef(0);
  const latest = useRef({ getDraft, onToolEvent, disabled });
  latest.current = { getDraft, onToolEvent, disabled };

  function dismissHints() {
    setHintsSeen((seen) => {
      if (seen) return seen;
      writeLocal(VOICE_HINTS_SEEN_KEY, '1');
      return true;
    });
  }

  function clearHint() {
    if (!hintRef.current) return;
    hintRef.current = '';
    setHint('');
  }

  function showHint(text: string) {
    if (hintRef.current === text) return;
    hintRef.current = text;
    setHint(text);
  }

  function notify(text: string, failed = false) {
    setError(failed);
    setMessage(text);
  }

  function getAsr(): OnDeviceAsr {
    if (!asrRef.current) {
      asrRef.current = new OnDeviceAsr({
        onPartial: (text) => {
          // Live transcript over the button: committed words + the open sentence.
          liveTextRef.current = text;
          setLiveText(text);
          if (text) {
            signalRef.current.lastEventAt = performance.now();
            clearHint();
          }
        },
        onStable: (text) => scheduleFill(text, true),
        onEndOfTurn: () => {
          // The speaker finished a thought: extract now, not on the next tick.
          // Send once per distinct committed text, rather than once per EOU tick.
          const text = lastStableRef.current.trim();
          if (!text || lastEouTextRef.current === text) return;
          lastEouTextRef.current = text;
          window.clearTimeout(debounceRef.current);
          void sendFill(text, true, runRef.current, true);
        },
        onEngine: (engine) => {
          // Not a user-facing message: it tells whoever reads the console
          // which capture engine this browser and CSP actually allowed.
          if (engine === 'script')
            console.warn(
              '[voice] AudioWorklet unavailable (CSP or browser) — using the deprecated ScriptProcessorNode',
            );
        },
        onLevel: (next) => {
          setLevel(next);
          if (next > 0.02) signalRef.current.lastHeardAt = performance.now();
        },
        onStatus: (next, detail) => {
          if (next === 'loading-model') {
            setModelProgress(detail ?? 0);
            // Warming the model up on hover must not flip the idle UI.
            if (holdRef.current)
              setStatus((current) => (current === 'recording' ? current : 'loading'));
          } else if (next === 'ready') {
            setModelProgress(null);
            setModelReady(true);
          } else if (next === 'recording') {
            setModelProgress(null);
            setStatus('recording');
          }
        },
        onError: (detail) => {
          if (detail === 'too-long') {
            cancelSession();
            notify(t('voiceTooLong'), true);
            return;
          }
          // Keep the engine's own reason on screen: "it does not work" with no
          // text is the one report nobody can act on.
          const reason = detail && detail !== 'ASR unavailable' ? ` (${detail.slice(0, 120)})` : '';
          // The recognizer has already torn down its worker/capture on a
          // fatal error. Reset the hold as well, otherwise the button remains
          // stuck in recording/locked state with no microphone left to stop.
          cancelSession();
          notify(`${t('voiceAsrUnavailable')}${reason}`, true);
        },
      });
    }
    return asrRef.current;
  }

  /** Start the one-time ~35 MB recognizer download on intent (hover/focus), not on speak. */
  function warmUp() {
    if (typeof Worker === 'undefined' || modelReady) return;
    void getAsr()
      .ensureModel()
      .catch(() => {});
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

  async function sendFill(
    transcript: string,
    partial: boolean,
    run: number,
    force = false,
  ): Promise<boolean> {
    const text = transcript.trim();
    if (!text || runRef.current !== run) return false;
    // A repeated partial is redundant, but a final request with the same text
    // must still run: it is what flushes the last open words and closes the
    // extraction stream. `force` is used once for an explicit end-of-turn flush.
    const duplicate =
      text === lastSentRef.current && lastSentPartialRef.current === partial;
    if (duplicate && !force) return true;

    const request = ++fillRequestRef.current;
    fillAbortRef.current?.abort();
    const controller = new AbortController();
    fillAbortRef.current = controller;
    lastSentRef.current = text;
    lastSentPartialRef.current = partial;
    lastSentWordsRef.current = text.split(/\s+/).filter(Boolean).length;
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
            // Aborting a fetch does not retract SSE events already queued in
            // the browser. Check both recording and request generations before
            // applying them so an older transcript cannot overwrite newer fields.
            if (
              runRef.current !== run ||
              fillRequestRef.current !== request ||
              controller.signal.aborted
            )
              return;
            if (event.type === 'fields') applyFillEvent(event);
          },
        },
      );
      const current = fillRequestRef.current === request;
      if (current && fillAbortRef.current === controller) fillAbortRef.current = null;
      return current;
    } catch (cause) {
      if (
        runRef.current !== run ||
        fillRequestRef.current !== request ||
        controller.signal.aborted
      )
        return false;
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        if (fillAbortRef.current === controller) fillAbortRef.current = null;
        return false;
      }
      // A failed request must be retryable with the same transcript. Do not
      // roll back a newer request that may have started meanwhile.
      if (fillRequestRef.current === request) {
        lastSentRef.current = '';
        lastSentPartialRef.current = null;
        lastSentWordsRef.current = 0;
        if (fillAbortRef.current === controller) fillAbortRef.current = null;
      }
      notify(cause instanceof VoiceFillError ? cause.message : t('voiceAsrUnavailable'), true);
      return false;
    }
  }

  /**
   * Gemini sees committed text only, debounced: a burst of new words flushes
   * sooner, and the newest text supersedes any in-flight request. Nothing is
   * sent for the still-open tail — the end-of-turn signal and the release
   * flush cover that.
   */
  function scheduleFill(text: string, partial: boolean) {
    const next = text.trim();
    if (next !== lastStableRef.current) {
      // Invalidate the old request as soon as the transcript changes, not only
      // when the debounce expires; otherwise stale fields can paint meanwhile.
      // Clear the duplicate marker too: if the speaker changes back to an earlier
      // text, the aborted request must not be mistaken for a successful one.
      lastEouTextRef.current = '';
      lastSentRef.current = '';
      lastSentPartialRef.current = null;
      lastSentWordsRef.current = 0;
      fillRequestRef.current++;
      fillAbortRef.current?.abort();
      fillAbortRef.current = null;
    }
    lastStableRef.current = next;
    window.clearTimeout(debounceRef.current);
    if (!next) return;
    const words = next.split(/\s+/).filter(Boolean).length;
    if (words < 2) return;
    const delay = words - lastSentWordsRef.current >= 4 ? 120 : PARTIAL_DEBOUNCE_MS;
    const run = runRef.current;
    debounceRef.current = window.setTimeout(() => {
      void sendFill(next, partial, run);
    }, delay);
  }

  function lockCapture() {
    const capture = holdRef.current;
    if (!capture || capture.mode === 'locked') return;
    capture.mode = 'locked';
    setLocked(true);
    suppressClickUntilRef.current = performance.now() + 600;
    buzz(12);
  }

  function cancelSession() {
    if (holdRef.current) dismissHints();
    runRef.current++;
    holdRef.current = null;
    setLocked(false);
    setLevel(0);
    setElapsed(0);
    window.clearTimeout(debounceRef.current);
    fillRequestRef.current++;
    fillAbortRef.current?.abort();
    fillAbortRef.current = null;
    asrRef.current?.cancel();
    liveTextRef.current = '';
    setLiveText('');
    signalRef.current = { lastHeardAt: 0, lastEventAt: 0 };
    clearHint();
    lastSentRef.current = '';
    lastSentPartialRef.current = null;
    lastEouTextRef.current = '';
    lastStableRef.current = '';
    lastSentWordsRef.current = 0;
    setStatus('idle');
  }

  useEffect(() => {
    const blur = () => {
      // A plain hold dies with the window; a locked recording is an explicit
      // hands-free choice and keeps going (the browser shows its mic indicator).
      if (holdRef.current?.mode === 'hold') cancelSession();
    };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      runRef.current++;
      fillRequestRef.current++;
      fillAbortRef.current?.abort();
      asrRef.current?.dispose();
      asrRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (disabled && holdRef.current) cancelSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  // Elapsed clock for the button row while capturing.
  useEffect(() => {
    if (!locked && status !== 'recording' && status !== 'loading' && status !== 'permission')
      return;
    const timer = window.setInterval(() => {
      const capture = holdRef.current;
      if (capture) setElapsed(Math.floor((performance.now() - capture.startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [locked, status]);

  async function start(
    source: number | string,
    mode: CaptureMode,
    startX = 0,
    startY = 0,
  ): Promise<void> {
    if (disabled || holdRef.current) return;
    if (typeof Worker === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      notify(t('voiceUnsupported'), true);
      return;
    }
    const run = ++runRef.current;
    window.clearTimeout(debounceRef.current);
    fillRequestRef.current++;
    fillAbortRef.current?.abort();
    fillAbortRef.current = null;
    holdRef.current = { source, startedAt: performance.now(), mode, startX, startY };
    if (mode === 'locked') suppressClickUntilRef.current = performance.now() + 600;
    setLocked(mode === 'locked');
    setElapsed(0);
    setLevel(0);
    appliedCountRef.current = 0;
    needsReviewRef.current = false;
    signalRef.current = { lastHeardAt: 0, lastEventAt: 0 };
    clearHint();
    lastSentRef.current = '';
    lastSentPartialRef.current = null;
    lastEouTextRef.current = '';
    lastStableRef.current = '';
    lastSentWordsRef.current = 0;
    liveTextRef.current = '';
    setLiveText('');
    notify('');
    setStatus('permission');
    try {
      await getAsr().start();
      if (runRef.current !== run) {
        asrRef.current?.cancel();
        return;
      }
      // stopAndSend() may have released the button while getUserMedia/model
      // initialization was still pending. In that case stop() owns the final
      // drain; cancelling here would throw away the transcript just collected.
      if (!holdRef.current) return;
      setStatus('recording');
    } catch (cause) {
      if (runRef.current !== run || !holdRef.current) return;
      holdRef.current = null;
      setLocked(false);
      setStatus('idle');
      if (cause instanceof DOMException && cause.name === 'NotAllowedError') {
        notify(t('voicePermissionDenied'), true);
      } else if (cause instanceof DOMException && cause.name === 'NotSupportedError') {
        notify(t('voiceUnsupported'), true);
      } else if (cause instanceof DOMException && cause.name === 'NotFoundError') {
        notify(t('voiceNoMicrophone'), true);
      } else {
        const detail = cause instanceof Error ? cause.message.slice(0, 120) : '';
        notify(`${t('voiceAsrUnavailable')}${detail ? ` (${detail})` : ''}`, true);
      }
    }
  }

  /** Stop capture, flush the final transcript to Gemini and report the result. */
  async function stopAndSend(): Promise<void> {
    const capture = holdRef.current;
    if (!capture) return;
    const run = runRef.current;
    window.clearTimeout(debounceRef.current);
    // Stop partial updates immediately; the final request below supersedes them.
    fillRequestRef.current++;
    fillAbortRef.current?.abort();
    fillAbortRef.current = null;
    holdRef.current = null;
    setLocked(false);
    setLevel(0);
    setElapsed(0);
    clearHint();
    setStatus('processing');
    buzz(18);
    let finalText = '';
    try {
      finalText = (await getAsr().stop()).trim();
    } catch {
      finalText = liveTextRef.current.trim();
    }
    if (runRef.current !== run) return;
    if (performance.now() - capture.startedAt < 300 || !finalText) {
      dismissHints();
      setStatus('idle');
      liveTextRef.current = '';
      setLiveText('');
      notify(t('voiceTooShort'), true);
      return;
    }
    const sent = await sendFill(finalText, false, run, true);
    if (runRef.current !== run) return;
    dismissHints();
    setStatus('idle');
    // sendFill has already shown a transport/extraction error. Do not replace
    // it with a misleading "nothing found" or "applied" success message.
    if (!sent) return;
    notify(
      needsReviewRef.current
        ? t('voiceCheckFields')
        : appliedCountRef.current
          ? t('voiceApplied')
          : t('voiceNothingFound'),
      needsReviewRef.current,
    );
  }

  function releasePointer(source: number | string) {
    const capture = holdRef.current;
    if (!capture || capture.source !== source || capture.mode === 'locked') return;
    // A quick tap locks the recording; a real hold stops and sends on release.
    if (performance.now() - capture.startedAt < VOICE_TAP_MAX_MS) {
      lockCapture();
      return;
    }
    void stopAndSend();
  }

  const capturing = locked || status === 'recording' || status === 'loading' || status === 'permission';
  // While recording, say *where* it stalls: a silent microphone and a silent
  // model look identical on screen otherwise (both: nothing happens, no error).
  useEffect(() => {
    if (!capturing) return;
    const timer = window.setInterval(() => {
      const startedAt = holdRef.current?.startedAt;
      if (!startedAt) return;
      const now = performance.now();
      const { lastHeardAt, lastEventAt } = signalRef.current;
      if (now - startedAt < 2500) return;
      if (lastHeardAt < startedAt) showHint(t('voiceMicSilent'));
      else if (now - startedAt > 8000 && lastEventAt < startedAt) showHint(t('voiceEngineSilent'));
    }, 600);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing, t]);

  const busy = capturing || status === 'processing';
  const statusText =
    status === 'permission'
      ? t('voicePermission')
      : status === 'loading'
        ? `${t('voiceModelLoading')}${modelProgress !== null ? ` ${Math.round(modelProgress * 100)}%` : ''}`
        : status === 'recording'
          ? hint || t('voiceRecording')
          : status === 'processing'
            ? t('voiceProcessing')
            : message;
  const waveFactors = [0.6, 1, 0.8, 1.3, 0.7];

  function hideAssistant() {
    if (holdRef.current) cancelSession();
    setDismissed(true);
  }

  if (dismissed) {
    return (
      <button
        type="button"
        className="voice-assistant-restore"
        onClick={() => setDismissed(false)}
      >
        <Mic size={15} aria-hidden />
        {t('voiceShow')}
      </button>
    );
  }

  return (
    <section
      className="voice-assistant"
      aria-label={t('voiceAssistantTitle')}
      data-state={locked ? 'locked' : status}
      data-locked={locked || undefined}
      data-ready={modelReady || undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && holdRef.current) {
          event.stopPropagation();
          cancelSession();
        }
      }}
    >
      <div className="voice-assistant-controls">
        <button
          type="button"
          className="voice-hold-button"
          data-recording={capturing}
          data-locked={locked || undefined}
          disabled={disabled || status === 'processing'}
          aria-pressed={locked || undefined}
          onPointerDown={(event) => {
            if (locked || !event.isPrimary || event.button !== 0 || holdRef.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            void start(event.pointerId, 'hold', event.clientX, event.clientY);
          }}
          onPointerMove={(event) => {
            const capture = holdRef.current;
            if (!capture || capture.mode !== 'hold' || capture.source !== event.pointerId) return;
            const gesture = classifyVoiceGesture(
              event.clientX - capture.startX,
              event.clientY - capture.startY,
            );
            if (gesture === 'lock') lockCapture();
            else if (gesture === 'cancel') {
              buzz(20);
              cancelSession();
            }
          }}
          onPointerUp={(event) => releasePointer(event.pointerId)}
          onPointerCancel={() => {
            if (holdRef.current?.mode === 'hold' && status !== 'processing') cancelSession();
          }}
          onLostPointerCapture={(event) => {
            if (
              holdRef.current?.source === event.pointerId &&
              holdRef.current.mode === 'hold' &&
              status !== 'processing'
            )
              cancelSession();
          }}
          onClick={() => {
            // Locked: a tap sends. The click trailing a lock gesture is ignored.
            if (!locked || !holdRef.current) return;
            if (performance.now() < suppressClickUntilRef.current) return;
            void stopAndSend();
          }}
          onPointerEnter={warmUp}
          onFocus={warmUp}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key !== ' ' && event.key !== 'Enter') return;
            if (locked) return; // Native button activation stops & sends.
            event.preventDefault();
            if (!event.repeat) void start(event.key, 'locked');
          }}
          onKeyUp={(event) => {
            // Keyboard captures start locked; the trailing click is suppressed
            // in start() and a later tap toggles them off via onClick.
            if (holdRef.current && holdRef.current.source === event.key) return;
          }}
          onBlur={() => {
            if (holdRef.current?.source === ' ' || holdRef.current?.source === 'Enter')
              cancelSession();
          }}
        >
          {locked ? (
            <Lock size={18} aria-hidden />
          ) : status === 'processing' || status === 'loading' ? (
            <LoaderCircle size={18} className="voice-spinner" aria-hidden />
          ) : (
            <Mic size={18} aria-hidden />
          )}
          {locked ? t('voiceSend') : t('voiceHold')}
        </button>
        {capturing && !locked && (
          <button
            type="button"
            className="voice-lock-button"
            aria-label={t('voiceLockRecording')}
            title={t('voiceLockRecording')}
            disabled={disabled}
            onClick={lockCapture}
          >
            <Lock size={16} aria-hidden />
          </button>
        )}
        {busy && (
          <button type="button" className="voice-cancel-button" onClick={() => cancelSession()}>
            {t('cancel')}
          </button>
        )}
        {capturing && (
          <>
            <span className="voice-wave" aria-hidden="true">
              {waveFactors.map((factor, index) => (
                <i
                  key={index}
                  style={{
                    transform: `scaleY(${Math.min(1.6, 0.25 + level * factor).toFixed(2)})`,
                  }}
                />
              ))}
            </span>
            <span className="voice-elapsed" aria-hidden="true">
              {formatElapsed(elapsed)}
            </span>
          </>
        )}
      </div>
      {!hintsSeen && capturing && !locked && status !== 'processing' && (
        <p className="voice-hint">{t('voiceLockHint')}</p>
      )}
      {!hintsSeen && locked && <p className="voice-hint">{t('voiceLockedHint')}</p>}
      {!hintsSeen && status === 'idle' && !message && (
        <p className="voice-hint">
          <span>{t('voiceGestureHint')}</span>
          <button
            type="button"
            className="voice-hint-close"
            aria-label={t('close')}
            onClick={dismissHints}
          >
            <X size={14} aria-hidden />
          </button>
        </p>
      )}
      {liveText && capturing && (
        <p className="voice-live-transcript" aria-live="polite">
          <span className="voice-live-label">{t('voiceLiveTranscript')}:</span> {liveText}
          <span className="voice-caret" aria-hidden="true" />
        </p>
      )}
      <p
        className={error || hint ? 'voice-assistant-error' : undefined}
        data-hint={hint ? 'true' : undefined}
        role="status"
      >
        {statusText}
      </p>
      <button
        type="button"
        className="voice-hide-button"
        aria-label={t('voiceHide')}
        title={t('voiceHide')}
        onClick={hideAssistant}
      >
        <X size={15} aria-hidden />
      </button>
    </section>
  );
}
