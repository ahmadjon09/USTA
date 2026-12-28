'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, Mic } from 'lucide-react';
import { OnDeviceAsr } from '@/lib/client/on-device-asr';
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
 * text directly — zero Gemini API cost.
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
  const [error, setError] = useState('');

  const asrRef = useRef<OnDeviceAsr | null>(null);
  const holdRef = useRef<number | string | null>(null);
  const baseValueRef = useRef('');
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
            setLoading(true);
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

  const startHold = async (source: number | string) => {
    if (holdRef.current !== null) return;
    if (typeof Worker === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(tr('Brauzer mikrofonni qo‘llab-quvvatlamaydi'));
      return;
    }
    holdRef.current = source;
    baseValueRef.current = ai.value;
    setError('');
    setRecording(true);
    try {
      await getAsr().start();
    } catch {
      holdRef.current = null;
      setRecording(false);
      setLoading(false);
      setError(tr('Mikrofonga ruxsat berilmadi'));
    }
  };

  const endHold = async (source: number | string) => {
    if (holdRef.current !== source) return;
    holdRef.current = null;
    setRecording(false);
    setLoading(true);
    try {
      const finalText = (await asrRef.current?.stop()) ?? '';
      if (finalText.trim()) mergeText(finalText);
    } finally {
      setLoading(false);
    }
  };

  const label = tr(
    recording
      ? 'Yozilmoqda... qo‘yib yuboring'
      : 'Mikrofonni tutib turib gapiring (lokal model)',
  );

  return (
    <div className={cn('ai-field', className)}>
      {children}
      <button
        type="button"
        className={cn('ai-field-button', (loading || recording) && 'is-busy')}
        data-recording={recording || undefined}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          void startHold(event.pointerId);
        }}
        onPointerUp={(event) => void endHold(event.pointerId)}
        onPointerCancel={(event) => void endHold(event.pointerId)}
        onLostPointerCapture={(event) => {
          if (holdRef.current === event.pointerId) void endHold(event.pointerId);
        }}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          if (!event.repeat) void startHold(event.key);
        }}
        onKeyUp={(event) => void endHold(event.key)}
        aria-label={label}
        title={label}
        aria-pressed={recording || undefined}
        aria-busy={loading || undefined}
      >
        {loading ? (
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
