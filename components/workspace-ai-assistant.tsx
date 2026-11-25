'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Mic,
  MicOff,
  Radio,
  Sparkles,
  Volume2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from './providers';
import { useLiveVoice, VOICE_WAVE_BARS } from './voice/use-live-voice';

/** Workshop-wide spoken statistics assistant, separate from intake filling. */
export function WorkspaceAiAssistant({ enabled = true }: { enabled?: boolean }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);

  const { status, error, heard, reply, muted, active, start, stop, toggleMute, waveRef, ask } =
    useLiveVoice({
      mode: 'workspace',
      disabled: !enabled,
      onToolCall: async (call) => {
        if (!call.name) return { ok: false, error: 'Tool nomi topilmadi.' };
        try {
          return await api<{ ok: boolean; error?: string; result?: Record<string, unknown> }>(
            '/api/ai/workspace-tools',
            {
              method: 'POST',
              body: JSON.stringify({
                callId: call.id ?? `${call.name}-${crypto.randomUUID()}`,
                name: call.name,
                args: call.args && typeof call.args === 'object' ? call.args : {},
              }),
            },
          );
        } catch (caught) {
          return { ok: false, error: errorMessage(caught) };
        }
      },
    });

  useEffect(() => setMounted(true), []);

  const open = () => {
    setExpanded(true);
    if (!active) void start();
  };
  const close = () => {
    stop();
    setExpanded(false);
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
            : t('workspaceAiHint');
  const Indicator =
    status === 'listening'
      ? Radio
      : status === 'speaking'
        ? Volume2
        : status === 'connecting'
          ? Radio
          : BarChart3;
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
        <p>
          <b>AI:</b> {reply}
        </p>
      )}
    </div>
  );
  const questions = [
    'workspaceAiExample1',
    'workspaceAiExample2',
    'workspaceAiExample3',
    'workspaceAiExample4',
  ];

  const panel = (
    <section
      className={`voice-assistant workspace-ai voice-assistant-${status}${active ? ' is-active' : ''}${expanded ? ' is-expanded' : ''}`}
      data-testid="workspace-ai"
      aria-label={t('workspaceAiTitle')}
    >
      {expanded ? (
        <div className="voice-assistant-sheet" role="dialog" aria-label={t('workspaceAiTitle')}>
          <div className="voice-assistant-head">
            <span className={`voice-assistant-icon${status === 'listening' ? ' is-pulsing' : ''}`}>
              <Indicator size={18} aria-hidden="true" />
            </span>
            <div className="voice-assistant-copy">
              <strong>{t('workspaceAiTitle')}</strong>
              <span aria-live="polite">{statusText}</span>
            </div>
            {wave}
            {muteButton}
            <button
              type="button"
              className="voice-assistant-icon-button"
              onClick={() => setExpanded(false)}
              aria-label={t('voiceMinimize')}
              title={t('voiceMinimize')}
            >
              <ChevronDown size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="voice-assistant-stop"
              onClick={close}
              aria-label={t('voiceStop')}
            >
              <MicOff size={15} aria-hidden="true" />
              <span>{t('voiceStop')}</span>
            </button>
          </div>
          <div className="voice-assistant-sheet-body">
            {transcript}
            <div className="workspace-ai-questions">
              <span className="workspace-ai-questions-label">
                <Sparkles size={12} aria-hidden="true" />
                {t('workspaceAiHint')}
              </span>
              <div className="workspace-ai-question-list">
                {questions.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="workspace-ai-question"
                    onClick={() => ask(t(key))}
                    disabled={!active}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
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
              <button
                type="button"
                className="voice-assistant-stop"
                onClick={close}
                aria-label={t('voiceStop')}
              >
                <MicOff size={15} aria-hidden="true" />
                <span>{t('voiceStop')}</span>
              </button>
            </>
          ) : !enabled ? (
            <div className="voice-assistant-disabled" title={t('workspaceAiDisabledHint')}>
              <button type="button" className="voice-assistant-start" disabled>
                <MicOff size={16} aria-hidden="true" />
                {t('workspaceAiStart')}
              </button>
              <span className="voice-assistant-pill-status">{t('workspaceAiDisabledHint')}</span>
            </div>
          ) : (
            <button type="button" className="voice-assistant-start" onClick={open}>
              <Mic size={16} aria-hidden="true" />
              {t('workspaceAiStart')}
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
