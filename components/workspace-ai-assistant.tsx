'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Mic, MicOff, Radio, Send, Sparkles, Volume2, Wrench, X } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { formatAiText } from '@/lib/ai-text';
import { useI18n } from './providers';
import { useLiveVoice, type LiveToolCall, type LiveToolResponse } from './voice/use-live-voice';

type ChatMessage =
  | { id: string; role: 'user' | 'assistant'; text: string; at: string }
  | {
      id: string;
      role: 'tool';
      name: string;
      args?: Record<string, unknown>;
      result?: Record<string, unknown>;
      error?: string;
      at: string;
    };

const uid = () => (typeof crypto !== 'undefined' ? crypto.randomUUID() : String(Date.now()));

/** Full workspace AI chat page: spoken and typed questions with visible tools. */
export function WorkspaceAiPage({
  enabled,
  onClose,
  onOpenEquipment,
}: {
  enabled: boolean;
  onClose: () => void;
  onOpenEquipment: (id: string) => void;
}) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [localError, setLocalError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const { status, error, muted, active, start, stop, toggleMute, ask } = useLiveVoice({
    mode: 'workspace',
    disabled: !enabled,
    onToolCall: async (call: LiveToolCall): Promise<LiveToolResponse> => {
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
    onToolStart: (call: LiveToolCall) => {
      setMessages((current) => [
        ...current,
        {
          id: `tool-${call.id ?? uid()}`,
          role: 'tool',
          name: call.name ?? 'tool',
          args: call.args,
          at: new Date().toISOString(),
        },
      ]);
    },
    onToolResult: (call: LiveToolCall, response: LiveToolResponse) => {
      const equipmentId = response.result?.equipment_id;
      if (typeof equipmentId === 'string') onOpenEquipment(equipmentId);
      const id = `tool-${call.id ?? ''}`;
      setMessages((current) =>
        current.map((message) =>
          message.role === 'tool' && message.id === id
            ? {
                ...message,
                result: response.result,
                error: response.ok ? undefined : response.error,
              }
            : message,
        ),
      );
    },
    onFinalReply: (text: string) => {
      setMessages((current) => [
        ...current,
        { id: uid(), role: 'assistant', text: formatAiText(text), at: new Date().toISOString() },
      ]);
    },
  });

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = (text: string) => {
    const clean = text.trim();
    if (!clean || !active || !enabled) return;
    setMessages((current) => [
      ...current,
      { id: uid(), role: 'user', text: clean, at: new Date().toISOString() },
    ]);
    setInput('');
    setLocalError('');
    ask(clean);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!active) {
      setLocalError(t('aiStart'));
      return;
    }
    send(input);
  };
  const close = () => {
    stop();
    onClose();
  };
  const statusText =
    status === 'connecting'
      ? t('voiceConnecting')
      : status === 'listening'
        ? t('voiceListening')
        : status === 'speaking'
          ? t('voiceSpeaking')
          : muted
            ? t('voiceMuted')
            : t('workspaceAiHint');
  const questions = [
    'workspaceAiExample1',
    'workspaceAiExample2',
    'workspaceAiExample3',
    'workspaceAiExample4',
  ];

  return (
    <section className="ai-page" data-testid="workspace-ai-page" aria-label={t('workspaceAiTitle')}>
      <div className="panel ai-chat-panel">
        <div className="ai-chat-head">
          <span className="ai-chat-icon">
            <Sparkles size={19} aria-hidden="true" />
          </span>
          <div className="ai-chat-heading">
            <strong>{t('workspaceAiTitle')}</strong>
            <span aria-live="polite">{active ? statusText : t('aiStart')}</span>
          </div>
          <button
            type="button"
            className={`icon-button ai-chat-mic${muted ? ' is-muted' : ''}`}
            onClick={toggleMute}
            disabled={!active}
            aria-label={muted ? t('voiceUnmute') : t('voiceMute')}
            title={muted ? t('voiceUnmute') : t('voiceMute')}
          >
            {muted ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={close}
            aria-label={t('close')}
            title={t('close')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="ai-chat-messages" ref={listRef}>
          {!enabled ? (
            <div className="ai-empty-state">
              <Sparkles size={26} aria-hidden="true" />
              <p>{t('workspaceAiDisabledHint')}</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="ai-empty-state">
              <Sparkles size={26} aria-hidden="true" />
              <p>{t('aiEmptyChat')}</p>
              <div className="workspace-ai-question-list">
                {questions.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="workspace-ai-question"
                    onClick={() => send(t(key))}
                    disabled={!active}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message) =>
              message.role === 'tool' ? (
                <div className="ai-tool-card" key={message.id}>
                  <span className="ai-tool-label">
                    <Wrench size={13} aria-hidden="true" />
                    {t('aiToolUsed')}
                  </span>
                  <code>{message.name}</code>
                  {message.args && Object.keys(message.args).length > 0 && (
                    <pre>{JSON.stringify(message.args).slice(0, 400)}</pre>
                  )}
                  {message.result && (
                    <>
                      <span className="ai-tool-label ai-tool-done">{t('aiToolDone')}</span>
                      <pre>{JSON.stringify(message.result).slice(0, 900)}</pre>
                    </>
                  )}
                  {message.error && <p className="ai-tool-error">{message.error}</p>}
                </div>
              ) : (
                <div
                  className={`ai-message ai-message-${message.role}`}
                  key={message.id}
                  aria-live="polite"
                >
                  {message.role === 'assistant' && (
                    <Volume2 size={13} aria-hidden="true" className="ai-message-icon" />
                  )}
                  <span>{message.text}</span>
                </div>
              ),
            )
          )}
          {(error || localError) && (
            <p className="voice-assistant-error" role="alert">
              {localError || error}
            </p>
          )}
        </div>

        <form className="ai-chat-form" onSubmit={submit}>
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={t('aiChatPlaceholder')}
            aria-label={t('aiChatPlaceholder')}
            maxLength={400}
            disabled={!active || !enabled}
          />
          {active ? (
            <button type="submit" className="button button-primary" disabled={!input.trim()}>
              <Send size={15} aria-hidden="true" />
              {t('aiSend')}
            </button>
          ) : (
            <button
              type="button"
              className="button button-primary"
              onClick={() => void start()}
              disabled={!enabled || status === 'connecting'}
            >
              <Radio size={15} aria-hidden="true" />
              {t('aiStart')}
            </button>
          )}
        </form>
      </div>
      <button type="button" className="ai-back-link" onClick={close}>
        <ArrowLeft size={14} aria-hidden="true" />
        {t('overview')}
      </button>
    </section>
  );
}
