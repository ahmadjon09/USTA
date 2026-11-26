'use client';
import { useCallback, useEffect, useRef } from 'react';
import { api, errorMessage } from '@/lib/client/api';
import type { AiPrintPayload } from '@/lib/ai-print';
import { printAiLabel } from '@/lib/client/ai-print';
import { useToast } from '../providers';
import { useLiveVoice, type LiveToolCall, type LiveToolResponse } from './use-live-voice';
import { useWakeWord } from './use-wake-word';

/**
 * Optional low-cost background session: no microphone audio is streamed until
 * the user says the assistant's name. Browser speech recognition spots the
 * wake word; Gemini receives only the short typed question that follows.
 */
export function AlwaysOnAssistant({
  enabled,
  onOpenEquipment,
}: {
  enabled: boolean;
  onOpenEquipment: (id: string) => void;
}) {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const pendingRef = useRef('');
  const { status, active, start, ask, stop } = useLiveVoice({
    mode: 'workspace',
    disabled: !enabled,
    textOnly: true,
    onToolCall: useCallback(async (call: LiveToolCall): Promise<LiveToolResponse> => {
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
    }, []),
    onToolResult: useCallback(
      (_call: LiveToolCall, response: LiveToolResponse) => {
        const equipmentId = response.result?.equipment_id;
        if (typeof equipmentId === 'string') onOpenEquipment(equipmentId);
        const print = response.result?.print;
        if (print && typeof print === 'object')
          void printAiLabel(print as AiPrintPayload).catch((caught) =>
            toastRef.current(errorMessage(caught), true),
          );
      },
      [onOpenEquipment],
    ),
  });

  useEffect(() => {
    if (enabled && status === 'idle') void start();
    if (!enabled) stop();
  }, [enabled, start, status, stop]);

  useEffect(() => {
    if (status === 'listening' && pendingRef.current) {
      const question = pendingRef.current;
      pendingRef.current = '';
      ask(question);
    }
  }, [ask, status]);

  const onWake = useCallback(
    (heard: string) => {
      const question =
        heard.replace(/(usta\s*xona|ustaxona|asta\s*xona)/gi, '').trim() || 'Ustaxona';
      if (active && status === 'listening') ask(question);
      else {
        pendingRef.current = question;
        if (!active) void start();
      }
    },
    [active, ask, start, status],
  );

  useWakeWord({ enabled, paused: status === 'speaking' || status === 'connecting', onWake });

  return null;
}
