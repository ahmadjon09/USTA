'use client';
import { useState, type ReactNode } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import type { AiTextResponse } from '@/lib/ai-text';
import { toCyrillic } from '@/lib/i18n';
import { useI18n } from '@/components/providers';
import { cn } from '@/lib/utils';

export interface AiFieldSpec {
  /** Human name of the field, sent to the model as the prompt subject. */
  field: string;
  /** `long` for notes and descriptions; the answer is a few sentences. */
  mode?: 'short' | 'long';
  /** Current value. A non-empty value is improved, not replaced from scratch. */
  value: string;
  /** Other filled form values, so the draft matches the record. */
  context?: () => Record<string, string>;
  onFill: (text: string) => void;
}

/**
 * Wraps one form field and places a small AI button in the top-right corner of
 * its label row. The button sits outside the <label>, so the field's accessible
 * name is unchanged and clicking it never moves focus into the input.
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!ai) return <div className={className}>{children}</div>;
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const context = Object.fromEntries(
        Object.entries(ai.context?.() ?? {}).filter(([, value]) => value.trim()),
      );
      const result = await api<AiTextResponse>('/api/ai/text', {
        method: 'POST',
        body: JSON.stringify({
          field: ai.field,
          mode: ai.mode ?? 'short',
          draft: ai.value.trim() || undefined,
          context,
        }),
      });
      ai.onFill(result.text);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const label = tr(ai.value.trim() ? 'AI bilan yaxshilash' : 'AI bilan to‘ldirish');
  return (
    <div className={cn('ai-field', className)}>
      {children}
      <button
        type="button"
        className={cn('ai-field-button', busy && 'is-busy')}
        onClick={() => void run()}
        aria-label={label}
        title={label}
        aria-busy={busy || undefined}
      >
        {busy ? (
          <Loader2 size={14} className="ai-spin" aria-hidden="true" />
        ) : (
          <Sparkles size={14} aria-hidden="true" />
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
