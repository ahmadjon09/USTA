'use client';
import { useState } from 'react';
import { AlignLeft, Ban, CheckCircle2, Clock3, LoaderCircle, Sparkles, Tags } from 'lucide-react';
import type { AiStatus } from '@/lib/ai-fields';
import { AI_DESCRIPTION_MAX, AI_MODEL_MAX, hasAiDraft } from '@/lib/ai-fields';
import type { Equipment, EquipmentAiApproveResult } from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n, useToast } from '@/components/providers';

/**
 * The AI/MCP suggestion block (white card, subtle border, no emoji).
 *
 * It only shows when a draft exists. The two actions are the whole human review
 * loop for the Remote MCP server: "Asosiyga ko‘chirish" merges the draft into the
 * real record, "Rad etish" discards it. The card is read-only for archived
 * devices, because an archived record cannot be edited until it is restored.
 */

const STATUS_STYLES: Record<AiStatus, string> = {
  draft: 'border-amber-200 bg-amber-50 text-amber-700',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  rejected: 'border-slate-200 bg-slate-100 text-slate-500',
  none: 'border-slate-200 bg-slate-50 text-slate-500',
};

const STATUS_LABEL_KEY: Record<AiStatus, string> = {
  draft: 'aiStatusDraft',
  approved: 'aiStatusApproved',
  rejected: 'aiStatusRejected',
  none: 'aiStatusDraft',
};

export function AiSuggestionCard({
  equipment,
  onUpdated,
  readOnly = false,
  className = '',
}: {
  equipment: Equipment;
  /** Called with the saved record, so the parent can seed its cache. */
  onUpdated?: (equipment: Equipment) => void;
  readOnly?: boolean;
  className?: string;
}) {
  const { t, date } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);

  if (!hasAiDraft(equipment)) return null;

  const status: AiStatus = equipment.aiStatus ?? 'draft';
  const model = (equipment.modelAi ?? '').trim();
  const description = (equipment.descriptionAi ?? '').trim();
  const decided = status === 'approved' || readOnly;

  const approve = async () => {
    if (busy) return;
    setBusy('approve');
    try {
      const result = await api<EquipmentAiApproveResult>(
        `/api/equipment/${equipment.id}/ai/approve`,
        { method: 'POST' },
      );
      onUpdated?.(result.equipment);
      toast(
        result.applied.issue || !description
          ? t('aiApprovedToast')
          : `${t('aiApprovedToast')} ${t('aiIssueKept')}`,
      );
    } catch (caught) {
      toast(errorMessage(caught), true);
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (busy) return;
    setBusy('reject');
    try {
      const result = await api<EquipmentAiApproveResult>(
        `/api/equipment/${equipment.id}/ai/reject`,
        { method: 'POST' },
      );
      onUpdated?.(result.equipment);
      toast(t('aiRejectedToast'));
    } catch (caught) {
      toast(errorMessage(caught), true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      className={`rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(20_30_20_/_0.06)] ${className}`}
      aria-label={t('aiSuggestion')}
      data-testid="ai-suggestion-card"
    >
      <header className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="text-slate-500" aria-hidden="true" />
        <h4 className="text-sm font-semibold text-slate-900">{t('aiSuggestion')}</h4>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[status]}`}
        >
          {t(STATUS_LABEL_KEY[status])}
        </span>
        {equipment.aiSource && (
          <span className="text-[11px] text-slate-400">{equipment.aiSource}</span>
        )}
      </header>

      <p className="mt-1 text-xs leading-5 text-slate-500">{t('aiSuggestionHint')}</p>

      <div className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
        {model && (
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              <Tags size={12} aria-hidden="true" />
              {t('aiModelLabel')}
            </div>
            <p className="mt-0.5 break-words text-sm font-medium text-slate-900">{model}</p>
            <p className="sr-only">
              {model.length}/{AI_MODEL_MAX}
            </p>
          </div>
        )}
        {description && (
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              <AlignLeft size={12} aria-hidden="true" />
              {t('aiDescriptionLabel')}
            </div>
            <p className="mt-0.5 break-words whitespace-pre-line text-sm leading-6 text-slate-700">
              {description}
            </p>
            <p className="sr-only">
              {description.length}/{AI_DESCRIPTION_MAX}
            </p>
          </div>
        )}
      </div>

      {equipment.aiUpdatedAt && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
          <Clock3 size={12} aria-hidden="true" />
          {t('aiUpdatedAt')}: {date(equipment.aiUpdatedAt, true)}
        </p>
      )}

      {!decided && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={approve}
            disabled={!!busy}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {busy === 'approve' ? (
              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={14} aria-hidden="true" />
            )}
            {t('aiApprove')}
          </button>
          <button
            type="button"
            onClick={reject}
            disabled={!!busy}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {busy === 'reject' ? (
              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <Ban size={14} aria-hidden="true" />
            )}
            {t('aiReject')}
          </button>
        </div>
      )}
    </section>
  );
}
