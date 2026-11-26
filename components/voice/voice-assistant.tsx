'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, Radio, Sparkles, Volume2, X } from 'lucide-react';
import type { EquipmentStatus } from '@/lib/types';
import type { VoiceAssistantEvent } from '@/lib/voice-assistant';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';
import {
  useLiveVoice,
  VOICE_WAVE_BARS,
  type LiveToolCall,
  type LiveToolResponse,
} from './use-live-voice';

export function VoiceAssistant({
  activeEquipmentId,
  onOpenEquipment,
  onStageAdd,
  onStageUpdate,
}: {
  activeEquipmentId: string | null;
  onOpenEquipment: (id: string) => void;
  onStageAdd: (event: Extract<VoiceAssistantEvent, { type: 'add_device' }>) => void;
  onStageUpdate: (event: Extract<VoiceAssistantEvent, { type: 'update_equipment' }>) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);
  const activeOrderRef = useRef<{ equipmentId: string; token: string } | null>(null);
  const { status, error, muted, active, start, stop, toggleMute, waveRef } = useLiveVoice({
    onToolCall: useCallback(async (call: LiveToolCall): Promise<LiveToolResponse> => {
      if (!call.name) return { ok: false, error: 'TOOL_NAME_MISSING' };
      try {
        return await api<LiveToolResponse>('/api/ai/tools', {
          method: 'POST',
          body: JSON.stringify({
            callId: call.id ?? `${call.name}-${crypto.randomUUID()}`,
            name: call.name,
            args: call.args && typeof call.args === 'object' ? call.args : {},
            activeOrderToken: activeOrderRef.current?.token ?? null,
          }),
        });
      } catch (caught) {
        return { ok: false, error: errorMessage(caught) };
      }
    }, []),
    onToolResult: useCallback(
      (call: LiveToolCall, response: LiveToolResponse) => {
        if (!response.ok) {
          if (call.name === 'open_order') activeOrderRef.current = null;
          return;
        }
        const event = response.event as Partial<VoiceAssistantEvent> | undefined;
        if (!event || typeof event.eventId !== 'string') return;
        if (
          event.type === 'open_equipment' &&
          typeof event.equipmentId === 'string' &&
          typeof event.orderNo === 'string' &&
          typeof event.activeOrderToken === 'string'
        ) {
          activeOrderRef.current = {
            equipmentId: event.equipmentId,
            token: event.activeOrderToken,
          };
          onOpenEquipment(event.equipmentId);
          return;
        }
        if (
          event.type === 'update_equipment' &&
          typeof event.equipmentId === 'string' &&
          typeof event.orderNo === 'string' &&
          typeof event.repairNote === 'string' &&
          isEquipmentStatus(event.status) &&
          event.equipmentId === activeOrderRef.current?.equipmentId
        ) {
          onStageUpdate(event as Extract<VoiceAssistantEvent, { type: 'update_equipment' }>);
          return;
        }
        if (
          event.type === 'add_device' &&
          event.device &&
          typeof event.device === 'object' &&
          typeof event.device.name === 'string' &&
          typeof event.device.phone === 'string'
        ) {
          activeOrderRef.current = null;
          onStageAdd(event as Extract<VoiceAssistantEvent, { type: 'add_device' }>);
        }
      },
      [onOpenEquipment, onStageAdd, onStageUpdate],
    ),
  });

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (activeOrderRef.current && activeOrderRef.current.equipmentId !== activeEquipmentId)
      activeOrderRef.current = null;
  }, [activeEquipmentId]);

  const begin = () => {
    activeOrderRef.current = null;
    setExpanded(true);
    void start();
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
          : status === 'thinking'
            ? t('voiceThinking')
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
  const panel = (
    <section
      className={`voice-assistant voice-assistant-${status}${active ? ' is-active' : ''}${expanded ? ' is-expanded' : ''}`}
      data-testid="voice-assistant"
      aria-label={t('voiceAssistantTitle')}
    >
      {expanded ? (
        <div className="voice-assistant-sheet" role="region" aria-label={t('voiceAssistantTitle')}>
          <div className="voice-assistant-head">
            <span className={`voice-assistant-icon${status === 'listening' ? ' is-pulsing' : ''}`}>
              <Indicator size={18} aria-hidden="true" />
            </span>
            <div className="voice-assistant-copy">
              <strong>{t('voiceAssistantTitle')}</strong>
              <span aria-live="polite">{statusText}</span>
            </div>
            {wave}
            {active && status === 'listening' && (
              <button
                type="button"
                className={`voice-assistant-icon-button${muted ? ' is-muted' : ''}`}
                onClick={toggleMute}
                aria-label={muted ? t('voiceUnmute') : t('voiceMute')}
                title={muted ? t('voiceUnmute') : t('voiceMute')}
                aria-pressed={muted}
              >
                {muted ? (
                  <MicOff size={16} aria-hidden="true" />
                ) : (
                  <Mic size={16} aria-hidden="true" />
                )}
              </button>
            )}
            {active ? (
              <button type="button" className="voice-assistant-stop" onClick={stop}>
                <MicOff size={15} aria-hidden="true" />
                <span>{t('voiceStop')}</span>
              </button>
            ) : (
              <button type="button" className="voice-assistant-start" onClick={begin}>
                <Mic size={15} aria-hidden="true" />
                <span>{t('voiceStart')}</span>
              </button>
            )}
            <button
              type="button"
              className="voice-assistant-icon-button"
              onClick={close}
              aria-label={t('close')}
              title={t('close')}
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
          {error && (
            <p className="voice-assistant-error" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="voice-assistant-pill">
          <button type="button" className="voice-assistant-start" onClick={begin}>
            <Mic size={16} aria-hidden="true" />
            <span>{t('voiceStart')}</span>
          </button>
        </div>
      )}
    </section>
  );

  if (!mounted || typeof document === 'undefined') return panel;
  return createPortal(panel, document.body);
}

function isEquipmentStatus(value: unknown): value is EquipmentStatus {
  return (
    value === 'repairing' || value === 'ready' || value === 'unrepaired' || value === 'returned'
  );
}
