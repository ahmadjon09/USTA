'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, Lock, Mic } from 'lucide-react';
import { OnDeviceAsr } from '@/lib/client/on-device-asr';
import { classifyVoiceGesture, VOICE_TAP_MAX_MS } from '@/lib/voice-asr';
import { toCyrillic } from '@/lib/i18n';
import { useI18n } from '@/components/providers';
import { cn } from '@/lib/utils';

export interface AiFieldSpec {
  /** Human name of the field. */
  field: string;
  /** `long` for notes and descriptions. */
  mode?: 'short' | 'long';
  /** Current value of the field. */
  value: string;
  /** Other filled form values (kept for API compatibility with existing call sites). */
  context?: () => Record<string, string>;
  onFill: (text: string) => void;
}

/**
 * Wraps one form field and places a push-to-talk microphone button in the
 * top-right corner of its label row.
 *
 * Per user requirement, individual fields never ask Gemini to guess/auto-fill.
 * Instead, holding the button records speech locally on the device using the
 * cached Uzbek on-device ASR model and fills the field with the recognized
 * text directly — zero Gemini API cost. A quick tap (or an upward slide)
 * locks the recording hands-free, Telegram-style; sliding left discards it
 * and restores the value the field had before recording started.
 */
export function AiField({
  ai,
  className,
  children,
}: {
  ai?: AiFieldSpec;
  className?: string;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const tr = (text: string) => (locale === 'cyrl' ? toCyrillic(text) : text);
  const [recording, setRecording] = useState(false);
  const [loading, setLoading] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');

  const asrRef = useRef<OnDeviceAsr | null>(null);
  const captureRef = useRef<{
    source: number | string;
    startedAt: number;
    mode: 'hold' | 'locked';
    startX: number;
    startY: number;
  } | null>(null);
  const baseValueRef = useRef('');
  const suppressClickUntilRef = useRef(0);
  const latestOnFill = useRef(ai?.onFill);
  latestOnFill.current = ai?.onFill;

  useEffect(() => {
    return () => {
      asrRef.current?.dispose();
      asrRef.current = null;
    };
  }, []);

  if (!ai) return <div className={className}>{children}</div>;

  const mergeText = (spoken: string) => {
    const clean = spoken.trim();
    if (!clean) return;
    const base = baseValueRef.current.trim();
    latestOnFill.current?.(base ? `${base} ${clean}` : clean);
  };

  const getAsr = () => {
    if (!asrRef.current) {
      asrRef.current = new OnDeviceAsr({
        onPartial: (text) => mergeText(text),
        onStatus: (status) => {
          if (status === 'loading-model') {
            // Warming up on hover must not look like recording has started.
            if (captureRef.current) setLoading(true);
          } else if (status === 'recording') {
            setLoading(false);
            setRecording(true);
          } else if (status === 'ready') {
            setLoading(false);
          }
        },
        onError: (message) => {
          setError(
            message === 'too-long'
              ? tr('Yozish juda uzun bo‘ldi')
              : tr('Lokal ovoz modeli ishga tushmadi'),
          );
        },
      });
    }
    return asrRef.current;
  };

  /** Start downloading the on-device model on intent (hover/focus) too. */
  const warmUp = () => {
    if (typeof Worker === 'undefined') return;
    void getAsr()
      .ensureModel()
      .catch(() => {});
  };

  const lockCapture = () => {
    const capture = captureRef.current;
    if (!capture || capture.mode === 'locked') return;
    capture.mode = 'locked';
    setLocked(true);
    suppressClickUntilRef.current = performance.now() + 600;
    try {
      navigator.vibrate?.(12);
    } catch {
      /* Haptics are optional. */
    }
  };

  const finishCapture = async () => {
    if (!captureRef.current) return;
    captureRef.current = null;
    setLocked(false);
    setRecording(false);
    setLoading(true);
    try {
      const finalText = (await asrRef.current?.stop()) ?? '';
      if (finalText.trim()) mergeText(finalText);
    } finally {
      setLoading(false);
    }
  };

  /** Discard the take and put back the value from before recording started. */
  const cancelCapture = () => {
    if (!captureRef.current) return;
    captureRef.current = null;
    setLocked(false);
    setRecording(false);
    setLoading(false);
    asrRef.current?.cancel();
    latestOnFill.current?.(baseValueRef.current);
  };

  const startHold = async (
    source: number | string,
    mode: 'hold' | 'locked' = 'hold',
    startX = 0,
    startY = 0,
  ) => {
    if (captureRef.current) return;
    if (typeof Worker === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(tr('Brauzer mikrofonni qo‘llab-quvvatlamaydi'));
      return;
    }
    captureRef.current = { source, startedAt: performance.now(), mode, startX, startY };
    if (mode === 'locked') suppressClickUntilRef.current = performance.now() + 600;
    setLocked(mode === 'locked');
    baseValueRef.current = ai.value;
    setError('');
    setRecording(true);
    try {
      await getAsr().start();
    } catch {
      captureRef.current = null;
      setLocked(false);
      setRecording(false);
      setLoading(false);
      setError(tr('Mikrofonga ruxsat berilmadi'));
    }
  };

  const endHold = (source: number | string) => {
    const capture = captureRef.current;
    if (!capture || capture.source !== source || capture.mode === 'locked') return;
    // Quick tap locks; a real hold stops and keeps the dictated text.
    if (performance.now() - capture.startedAt < VOICE_TAP_MAX_MS) {
      lockCapture();
      return;
    }
    void finishCapture();
  };

  const label = tr(
    locked
      ? 'Yozuv qulflangan — yuborish uchun bosing'
      : recording
        ? 'Yozilmoqda... qo‘yib yuboring yoki tepaga suring'
        : 'Mikrofonni tutib turib yoki tegib gapiring (lokal model)',
  );

  return (
    <div
      className={cn('ai-field', className)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && captureRef.current) {
          event.stopPropagation();
          cancelCapture();
        }
      }}
    >
      {children}
      <button
        type="button"
        className={cn('ai-field-button', (loading || recording) && 'is-busy', locked && 'is-locked')}
        data-recording={recording || undefined}
        data-locked={locked || undefined}
        onPointerDown={(event) => {
          if (locked || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          void startHold(event.pointerId, 'hold', event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          const capture = captureRef.current;
          if (!capture || capture.mode !== 'hold' || capture.source !== event.pointerId) return;
          const gesture = classifyVoiceGesture(
            event.clientX - capture.startX,
            event.clientY - capture.startY,
          );
          if (gesture === 'lock') lockCapture();
          else if (gesture === 'cancel') cancelCapture();
        }}
        onPointerUp={(event) => endHold(event.pointerId)}
        onPointerCancel={(event) => endHold(event.pointerId)}
        onLostPointerCapture={(event) => {
          if (captureRef.current?.source === event.pointerId && captureRef.current.mode === 'hold')
            void endHold(event.pointerId);
        }}
        onClick={() => {
          if (!locked || !captureRef.current) return;
          if (performance.now() < suppressClickUntilRef.current) return;
          void finishCapture();
        }}
        onPointerEnter={warmUp}
        onFocus={warmUp}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          if (locked) return; // Native activation sends.
          event.preventDefault();
          if (!event.repeat) void startHold(event.key, 'locked');
        }}
        onKeyUp={() => {
          /* Keyboard captures are locked toggles; release is a no-op. */
        }}
        onBlur={() => {
          const source = captureRef.current?.source;
          if (source === ' ' || source === 'Enter') cancelCapture();
        }}
        aria-label={label}
        title={label}
        aria-pressed={locked || undefined}
        aria-busy={loading || undefined}
      >
        {locked ? (
          <Lock size={14} aria-hidden="true" />
        ) : loading ? (
          <Loader2 size={14} className="ai-spin" aria-hidden="true" />
        ) : (
          <Mic size={14} aria-hidden="true" />
        )}
      </button>
      {error && (
        <p className="ai-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
