'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, Mic, MicOff, Radio, Sparkles, Volume2, X } from 'lucide-react';
import type { EquipmentInput } from '@/lib/types';
import { formatAiText } from '@/lib/ai-text';
import type { AiPrintPayload } from '@/lib/ai-print';
import { printAiLabel } from '@/lib/client/ai-print';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n, useToast } from '../providers';
import { Button } from '../ui/primitives';
import { AiMarkdown } from '../voice/ai-markdown';
import {
  useLiveVoice,
  VOICE_WAVE_BARS,
  type LiveToolCall,
  type LiveToolResponse,
} from '../voice/use-live-voice';

export type VoiceToolEvent = {
  type: 'field_filled';
  field: string;
  value: string | string[];
  optionId?: string;
  districtId?: string | null;
  resetOrganization?: boolean;
};

/** Live review card: built from the current form draft on every render. */
type ReviewSummary = {
  name: string;
  phone: string;
  district: string;
  organization: string;
  serialNumber: string;
  ownerName: string;
  issue: string;
  accessories: string[];
};

export function EquipmentVoiceAssistant({
  disabled = false,
  isUploading = false,
  getDraft,
  districtName,
  onToolEvent,
  onConfirm,
}: {
  disabled?: boolean;
  isUploading?: boolean;
  getDraft: () => EquipmentInput;
  districtName: (id: string | null) => string;
  onToolEvent: (event: VoiceToolEvent) => void;
  /** Saves via the ordinary form submit path; resolves true only after a real save. */
  onConfirm: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [mounted, setMounted] = useState(false);
  const mountedRef = useRef(false);
  const getDraftRef = useRef(getDraft);
  const districtNameRef = useRef(districtName);
  const onToolEventRef = useRef(onToolEvent);
  const onConfirmRef = useRef(onConfirm);
  const isUploadingRef = useRef(isUploading);
  const confirmingRef = useRef(false);
  const setVoiceErrorRef = useRef<(message: string) => void>(() => {});
  const toastRef = useRef(toast);
  toastRef.current = toast;
  getDraftRef.current = getDraft;
  districtNameRef.current = districtName;
  onToolEventRef.current = onToolEvent;
  onConfirmRef.current = onConfirm;
  isUploadingRef.current = isUploading;

  const { status, error, heard, reply, muted, active, start, stop, toggleMute, setError, waveRef } =
    useLiveVoice({
      mode: 'intake',
      disabled,
      onToolCall: useCallback(async (call: LiveToolCall): Promise<LiveToolResponse> => {
        if (!call.name) return { ok: false, error: 'Tool nomi topilmadi.' };
        if (call.name === 'confirm_and_submit' && isUploadingRef.current)
          return {
            ok: false,
            error: 'Rasm yuklanishi tugamaguncha kuting, keyin tasdiqlayman.',
          };
        try {
          return await api<{ ok: boolean; error?: string; result?: Record<string, unknown> }>(
            '/api/ai/tools',
            {
              method: 'POST',
              body: JSON.stringify({
                callId: call.id ?? `${call.name}-${crypto.randomUUID()}`,
                name: call.name,
                args: call.args && typeof call.args === 'object' ? call.args : {},
                draft: getDraftRef.current(),
              }),
            },
          );
        } catch (caught) {
          return { ok: false, error: errorMessage(caught) };
        }
      }, []),
      onToolResult: useCallback((call: LiveToolCall, response: LiveToolResponse) => {
        const print = response.result?.print;
        if (print && typeof print === 'object')
          void printAiLabel(print as AiPrintPayload).catch((caught) =>
            toastRef.current(errorMessage(caught), true),
          );
        if (response.event) onToolEventRef.current(response.event as VoiceToolEvent);
        if (response.result?.requiresConfirmation === true) {
          setReviewing(true);
          setExpanded(true);
        } else if (call.name === 'confirm_and_submit' && !response.ok && response.error)
          setVoiceErrorRef.current(response.error);
      }, []),
    });
  setVoiceErrorRef.current = setError;

  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The review card is derived from the live draft, so voice or manual edits
  // made after it opens are reflected immediately.
  const review: ReviewSummary | null = reviewing
    ? (() => {
        const draft = getDraftRef.current();
        return {
          name: draft.name.trim(),
          phone: draft.phone.trim(),
          district: districtNameRef.current(draft.organizationDistrictId ?? null),
          organization: draft.organizationName.trim(),
          serialNumber: draft.serialNumber?.trim() ?? '',
          ownerName: draft.ownerName?.trim() ?? '',
          issue: draft.issue.trim(),
          accessories: draft.accessories ?? [],
        };
      })()
    : null;

  const endSession = () => {
    stop();
    setReviewing(false);
    setConfirming(false);
    confirmingRef.current = false;
    setExpanded(false);
  };
  const toggle = () => {
    if (active) endSession();
    else {
      setExpanded(true);
      void start();
    }
  };
  const acceptReview = async () => {
    if (!review || confirmingRef.current || disabled) return;
    if (!review.name || !review.phone) {
      setError(t('voiceConfirmFailed'));
      return;
    }
    confirmingRef.current = true;
    setConfirming(true);
    let saved = false;
    try {
      saved = await onConfirmRef.current();
    } catch {
      saved = false;
    }
    confirmingRef.current = false;
    setConfirming(false);
    if (!mountedRef.current) return;
    if (saved) endSession();
    else setError(t('voiceConfirmFailed'));
  };

  const statusText =
    muted && active
      ? t('voiceMuted')
      : status === 'connecting'
        ? t('voiceConnecting')
        : status === 'listening'
          ? t('voiceListening')
          : status === 'speaking'
            ? t('voiceSpeaking')
            : t('voiceAssistantHint');
  const Indicator =
    status === 'listening'
      ? Radio
      : status === 'speaking'
        ? Volume2
        : status === 'connecting'
          ? Radio
          : Sparkles;
  const wave = (
    <span className="voice-wave" aria-hidden="true">
      {VOICE_WAVE_BARS.map((_, index) => (
        <span key={index} ref={waveRef(index)} />
      ))}
    </span>
  );
  const muteButton = (
    <button
      type="button"
      className={`voice-assistant-icon-button${muted ? ' is-muted' : ''}`}
      onClick={toggleMute}
      aria-label={muted ? t('voiceUnmute') : t('voiceMute')}
      title={muted ? t('voiceUnmute') : t('voiceMute')}
      aria-pressed={muted}
    >
      {muted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
    </button>
  );
  const transcript = (heard || reply) && (
    <div className="voice-assistant-transcript" aria-live="polite">
      {heard && (
        <p>
          <b>{t('voiceYouSaid')}:</b> {heard}
        </p>
      )}
      {reply && (
        <div>
          <b>AI:</b> <AiMarkdown text={formatAiText(reply)} />
        </div>
      )}
    </div>
  );
  const stopButton = (
    <button
      type="button"
      className="voice-assistant-stop"
      onClick={toggle}
      aria-label={t('voiceStop')}
    >
      <MicOff size={15} aria-hidden="true" />
      <span>{t('voiceStop')}</span>
    </button>
  );

  // Render once in place for SSR/first paint, then move to <body> so the
  // widget stays above the drawer and is never clipped by its scroll area.
  const panel = (
    <section
      className={`voice-assistant voice-assistant-${status}${active ? ' is-active' : ''}${expanded ? ' is-expanded' : ''}${review ? ' has-review' : ''}`}
      data-testid="voice-assistant"
      aria-label={t('voiceAssistantTitle')}
    >
      {expanded ? (
        <div className="voice-assistant-sheet" role="dialog" aria-label={t('voiceAssistantTitle')}>
          <div className="voice-assistant-head">
            <span className={`voice-assistant-icon${status === 'listening' ? ' is-pulsing' : ''}`}>
              <Indicator size={18} aria-hidden="true" />
            </span>
            <div className="voice-assistant-copy">
              <strong>{t('voiceAssistantTitle')}</strong>
              <span aria-live="polite">{statusText}</span>
            </div>
            {wave}
            {muteButton}
            <button
              type="button"
              className="voice-assistant-icon-button"
              onClick={endSession}
              aria-label={t('close')}
              title={t('close')}
            >
              <X size={17} aria-hidden="true" />
            </button>
            {stopButton}
          </div>
          <div className="voice-assistant-sheet-body">
            {transcript}
            {review && (
              <div className="voice-assistant-review">
                <div className="voice-assistant-review-heading">
                  <strong>{t('voiceReadyTitle')}</strong>
                  <span>{t('voiceReadyHint')}</span>
                </div>
                <dl className="voice-assistant-review-grid">
                  <div>
                    <dt>{t('equipmentName')}</dt>
                    <dd>{review.name || '—'}</dd>
                  </div>
                  <div>
                    <dt>{t('phone')}</dt>
                    <dd>{review.phone || '—'}</dd>
                  </div>
                  {review.district && (
                    <div>
                      <dt>{t('district')}</dt>
                      <dd>{review.district}</dd>
                    </div>
                  )}
                  {review.organization && (
                    <div>
                      <dt>{t('institution')}</dt>
                      <dd>{review.organization}</dd>
                    </div>
                  )}
                  {review.serialNumber && (
                    <div>
                      <dt>{t('serialNumber')}</dt>
                      <dd>{review.serialNumber}</dd>
                    </div>
                  )}
                  {review.ownerName && (
                    <div>
                      <dt>{t('ownerName')}</dt>
                      <dd>{review.ownerName}</dd>
                    </div>
                  )}
                  {review.issue && (
                    <div className="span-2">
                      <dt>{t('issue')}</dt>
                      <dd>{review.issue}</dd>
                    </div>
                  )}
                  {review.accessories.length > 0 && (
                    <div className="span-2">
                      <dt>{t('accessories')}</dt>
                      <dd>{review.accessories.join(', ')}</dd>
                    </div>
                  )}
                </dl>
                <div className="voice-assistant-review-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setReviewing(false)}
                    disabled={confirming}
                  >
                    {t('voiceKeepEditing')}
                  </Button>
                  <Button type="button" onClick={acceptReview} loading={confirming}>
                    {t('voiceAccept')}
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <p className="voice-assistant-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="voice-assistant-pill">
          {active ? (
            <>
              <span
                className={`voice-assistant-icon${status === 'listening' ? ' is-pulsing' : ''}`}
              >
                <Indicator size={16} aria-hidden="true" />
              </span>
              {wave}
              {muteButton}
              <span className="voice-assistant-pill-status" aria-live="polite">
                {statusText}
              </span>
              <button
                type="button"
                className="voice-assistant-icon-button"
                onClick={() => setExpanded(true)}
                aria-label={t('voiceExpand')}
                title={t('voiceExpand')}
              >
                <ChevronUp size={17} aria-hidden="true" />
              </button>
              {stopButton}
            </>
          ) : (
            <button
              type="button"
              className="voice-assistant-start"
              onClick={toggle}
              disabled={disabled}
            >
              <Sparkles size={16} aria-hidden="true" />
              {t('voiceStart')}
            </button>
          )}
          {error && (
            <p className="voice-assistant-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
  return mounted ? createPortal(panel, document.body) : panel;
}
