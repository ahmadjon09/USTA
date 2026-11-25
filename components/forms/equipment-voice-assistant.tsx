'use client';
import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio, Volume2 } from 'lucide-react';
import type { Equipment, EquipmentInput } from '@/lib/types';
import { GEMINI_LIVE_PROXY_PATH } from '@/lib/voice-assistant';
import { websocketMessageText } from '@/lib/live-socket-message';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';
import { Button } from '../ui/primitives';

type AssistantStatus = 'idle' | 'connecting' | 'listening' | 'speaking';
type LiveSessionConfiguration = {
  transport: 'proxy' | 'token';
  model: string;
  endpoint: string;
  setup: {
    setup: {
      generationConfig: { responseModalities: string[] };
      [key: string]: unknown;
    };
  };
  token?: string;
};
export type VoiceToolEvent = {
  type: 'field_filled';
  field: string;
  value: string | string[];
  optionId?: string;
  districtId?: string | null;
  resetOrganization?: boolean;
};
type VoiceToolResponse = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  event?: VoiceToolEvent;
  record?: Equipment;
};
type ToolCall = { id?: string; name?: string; args?: Record<string, unknown> };

const TARGET_SAMPLE_RATE = 16_000;
const OUTPUT_SAMPLE_RATE = 24_000;

function resampleToPcm16(input: Float32Array, sampleRate: number) {
  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const bytes = new Uint8Array(outputLength * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < outputLength; index++) {
    const start = Math.floor(index * ratio);
    const end = Math.max(start + 1, Math.min(input.length, Math.floor((index + 1) * ratio)));
    let sum = 0;
    for (let sample = start; sample < end; sample++) sum += input[sample] ?? 0;
    const scaled = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(index * 2, scaled < 0 ? scaled * 0x8000 : scaled * 0x7fff, true);
  }
  return bytes;
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function makeAudioContext() {
  const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
  const AudioContextConstructor = window.AudioContext ?? browser.webkitAudioContext;
  if (!AudioContextConstructor) throw new Error('AUDIO_CONTEXT_UNAVAILABLE');
  try {
    return new AudioContextConstructor({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    return new AudioContextConstructor();
  }
}

function socketUrl(config: LiveSessionConfiguration) {
  if (config.transport === 'proxy') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${GEMINI_LIVE_PROXY_PATH}`;
  }
  if (!config.token) throw new Error('LIVE_TOKEN_MISSING');
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/?$/, '') + 'Constrained';
  url.searchParams.set('access_token', config.token);
  return url.toString();
}

export function EquipmentVoiceAssistant({
  disabled = false,
  isUploading = false,
  getDraft,
  onToolEvent,
  onSaved,
}: {
  disabled?: boolean;
  isUploading?: boolean;
  getDraft: () => EquipmentInput;
  onToolEvent: (event: VoiceToolEvent) => void;
  onSaved: (record: Equipment) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<AssistantStatus>('idle');
  const [error, setError] = useState('');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteRef = useRef<GainNode | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const playbackSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  const playbackCursorRef = useRef(0);
  const setupTimeoutRef = useRef<number | null>(null);
  const saveTimeoutRef = useRef<number | null>(null);
  const statusTimeoutRef = useRef<number | null>(null);
  const pendingRecordRef = useRef<Equipment | null>(null);
  const submissionInFlightRef = useRef(false);
  const mountedRef = useRef(false);
  const closingByUserRef = useRef(false);
  const captureStartedRef = useRef(false);
  const sessionVersionRef = useRef(0);
  const startingRef = useRef(false);
  const diagnosingSocketFailureRef = useRef(false);
  const getDraftRef = useRef(getDraft);
  const onToolEventRef = useRef(onToolEvent);
  const onSavedRef = useRef(onSaved);
  const statusRef = useRef(status);
  const isUploadingRef = useRef(isUploading);
  getDraftRef.current = getDraft;
  onToolEventRef.current = onToolEvent;
  onSavedRef.current = onSaved;
  statusRef.current = status;
  isUploadingRef.current = isUploading;

  const clearTimeouts = () => {
    if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
    if (saveTimeoutRef.current !== null) window.clearTimeout(saveTimeoutRef.current);
    if (statusTimeoutRef.current !== null) window.clearTimeout(statusTimeoutRef.current);
    setupTimeoutRef.current = null;
    saveTimeoutRef.current = null;
    statusTimeoutRef.current = null;
  };

  const stopCapture = () => {
    captureStartedRef.current = false;
    const processor = processorRef.current;
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {}
    }
    processorRef.current = null;
    try {
      inputSourceRef.current?.disconnect();
    } catch {}
    inputSourceRef.current = null;
    try {
      muteRef.current?.disconnect();
    } catch {}
    muteRef.current = null;
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  };

  const stopPlayback = () => {
    for (const source of playbackSourcesRef.current) {
      try {
        source.stop();
      } catch {}
    }
    playbackSourcesRef.current.clear();
    playbackCursorRef.current = 0;
  };

  const closeMedia = () => {
    stopCapture();
    stopPlayback();
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  };

  const finishPendingSave = () => {
    clearTimeouts();
    const record = pendingRecordRef.current;
    if (!record) return;
    pendingRecordRef.current = null;
    submissionInFlightRef.current = false;
    onSavedRef.current(record);
  };

  const closeSocket = () => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      try {
        socket.close(1000, 'Assistant stopped');
      } catch {}
    }
  };

  const stopSession = () => {
    sessionVersionRef.current++;
    startingRef.current = false;
    closingByUserRef.current = true;
    clearTimeouts();
    closeMedia();
    closeSocket();
    setStatus('idle');
    setError('');
    finishPendingSave();
  };

  const failSession = (message: string) => {
    sessionVersionRef.current++;
    startingRef.current = false;
    closingByUserRef.current = true;
    clearTimeouts();
    closeMedia();
    closeSocket();
    if (mountedRef.current) {
      setStatus('idle');
      setError(message);
    }
    finishPendingSave();
  };

  const diagnoseSocketFailure = async (version: number, config: LiveSessionConfiguration) => {
    if (
      diagnosingSocketFailureRef.current ||
      version !== sessionVersionRef.current ||
      closingByUserRef.current
    )
      return;
    const sessionWasListening = captureStartedRef.current;
    diagnosingSocketFailureRef.current = true;
    let message =
      config.transport === 'proxy' ? t('voiceConnectionError') : t('voiceSessionFailed');
    try {
      if (config.transport === 'proxy') {
        const result = await api<{ ok: boolean }>('/api/ai/live/diagnostics', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        if (result.ok) message = t('voiceRelayReadyButSocketFailed');
      }
    } catch (caught) {
      message = errorMessage(caught);
    } finally {
      diagnosingSocketFailureRef.current = false;
    }
    // A slow setup may complete while the diagnostic request is running. Do
    // not tear down a session that began listening during that race.
    if (
      version === sessionVersionRef.current &&
      !closingByUserRef.current &&
      (sessionWasListening || !captureStartedRef.current)
    )
      failSession(message);
  };

  const scheduleSaveAfterSpeech = () => {
    if (!pendingRecordRef.current) return;
    clearTimeouts();
    const context = contextRef.current;
    const delay = context
      ? Math.max(0, playbackCursorRef.current - context.currentTime) * 1000 + 300
      : 300;
    saveTimeoutRef.current = window.setTimeout(finishPendingSave, Math.min(delay, 7000));
  };

  const playPcm = (encoded: string, mimeType?: string) => {
    const context = contextRef.current;
    if (!context || !encoded) return;
    const bytes = fromBase64(encoded);
    if (bytes.byteLength < 2) return;
    const sampleRate = Number(mimeType?.match(/rate=(\d+)/i)?.[1] ?? OUTPUT_SAMPLE_RATE);
    const count = Math.floor(bytes.byteLength / 2);
    const samples = new Float32Array(count);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let index = 0; index < count; index++)
      samples[index] = view.getInt16(index * 2, true) / 32768;
    const buffer = context.createBuffer(1, count, sampleRate || OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime + 0.025, playbackCursorRef.current);
    source.start(startAt);
    playbackCursorRef.current = startAt + buffer.duration;
    playbackSourcesRef.current.add(source);
    source.onended = () => playbackSourcesRef.current.delete(source);
    setStatus('speaking');
  };

  const sendToolResponse = (socket: WebSocket, call: ToolCall, response: VoiceToolResponse) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    const functionResponse = {
      id: call.id ?? `${call.name ?? 'tool'}-${Date.now()}`,
      name: call.name ?? 'unknown_tool',
      response: response.ok
        ? { result: response.result ?? { ok: true } }
        : { error: response.error ?? 'Amal bajarilmadi.', ...(response.result ?? {}) },
    };
    try {
      socket.send(JSON.stringify({ toolResponse: { functionResponses: [functionResponse] } }));
    } catch {
      failSession(t('voiceConnectionError'));
    }
  };

  const runTool = async (socket: WebSocket, call: ToolCall, version: number) => {
    const name = typeof call.name === 'string' ? call.name : '';
    if (!name) {
      sendToolResponse(socket, call, { ok: false, error: 'Tool nomi topilmadi.' });
      return;
    }
    const normalizedCall = {
      ...call,
      id: call.id ?? `${name}-${crypto.randomUUID()}`,
      name,
    };
    if (pendingRecordRef.current || submissionInFlightRef.current) {
      sendToolResponse(socket, normalizedCall, {
        ok: false,
        error: 'Forma saqlanmoqda. Boshqa maydonni o‘zgartirmang.',
      });
      return;
    }

    if (name === 'confirm_and_submit' && isUploadingRef.current) {
      sendToolResponse(socket, normalizedCall, {
        ok: false,
        error: 'Rasm yuklanishi tugamaguncha kuting, keyin saqlayman.',
      });
      return;
    }

    if (name === 'confirm_and_submit') submissionInFlightRef.current = true;
    setStatus('speaking');
    let response: VoiceToolResponse;
    try {
      response = await api<VoiceToolResponse>('/api/ai/tools', {
        method: 'POST',
        body: JSON.stringify({
          callId: normalizedCall.id,
          name,
          args: call.args && typeof call.args === 'object' ? call.args : {},
          draft: getDraftRef.current(),
        }),
      });
    } catch (caught) {
      response = { ok: false, error: errorMessage(caught) };
    }

    if (version !== sessionVersionRef.current || !mountedRef.current) {
      if (response.record) onSavedRef.current(response.record);
      return;
    }
    if (name === 'confirm_and_submit' && !response.record) submissionInFlightRef.current = false;
    if (response.event) onToolEventRef.current(response.event);
    if (response.record) {
      pendingRecordRef.current = response.record;
      stopCapture();
      setStatus('speaking');
      saveTimeoutRef.current = window.setTimeout(finishPendingSave, 20_000);
    }
    sendToolResponse(socket, normalizedCall, response);
  };

  const beginCapture = (socket: WebSocket, version: number) => {
    if (captureStartedRef.current || !streamRef.current || !contextRef.current) return;
    try {
      const context = contextRef.current;
      const source = context.createMediaStreamSource(streamRef.current);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const mute = context.createGain();
      mute.gain.value = 0;
      processor.onaudioprocess = (event) => {
        if (
          version !== sessionVersionRef.current ||
          socket.readyState !== WebSocket.OPEN ||
          socket.bufferedAmount > 1_000_000
        )
          return;
        try {
          const pcm = resampleToPcm16(event.inputBuffer.getChannelData(0), context.sampleRate);
          socket.send(
            JSON.stringify({
              realtimeInput: {
                audio: { data: toBase64(pcm), mimeType: `audio/pcm;rate=${TARGET_SAMPLE_RATE}` },
              },
            }),
          );
        } catch {
          failSession(t('voiceConnectionError'));
        }
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      inputSourceRef.current = source;
      processorRef.current = processor;
      muteRef.current = mute;
      captureStartedRef.current = true;
      startingRef.current = false;
      setStatus('listening');
    } catch {
      failSession(t('voiceUnsupported'));
    }
  };

  const handleServerMessage = async (
    socket: WebSocket,
    message: Record<string, any>,
    version: number,
    config: LiveSessionConfiguration,
  ) => {
    if (message.error) {
      if (config.transport === 'proxy') void diagnoseSocketFailure(version, config);
      else failSession(t('voiceProviderRejected'));
      return;
    }
    if (message.setupComplete) {
      if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
      setupTimeoutRef.current = null;
      if (version === sessionVersionRef.current) beginCapture(socket, version);
      return;
    }

    const content = message.serverContent;
    if (content && typeof content === 'object') {
      const heardText = content.interimInputTranscription?.text ?? content.inputTranscription?.text;
      if (typeof heardText === 'string' && heardText.trim()) setHeard(heardText.trim().slice(-320));
      const responseText = content.outputTranscription?.text;
      if (typeof responseText === 'string' && responseText.trim())
        setReply(responseText.trim().slice(-320));
      if (content.interrupted) {
        stopPlayback();
        if (!pendingRecordRef.current) setStatus('listening');
      }
      const parts = content.modelTurn?.parts;
      if (Array.isArray(parts))
        for (const part of parts) {
          if (part?.inlineData?.data) playPcm(part.inlineData.data, part.inlineData.mimeType);
        }
      if (content.turnComplete && content.interactionStatus !== 'IN_PROGRESS') {
        if (pendingRecordRef.current) scheduleSaveAfterSpeech();
        else {
          const contextAudio = contextRef.current;
          const wait = contextAudio
            ? Math.max(0, playbackCursorRef.current - contextAudio.currentTime) * 1000 + 100
            : 100;
          if (statusTimeoutRef.current !== null) window.clearTimeout(statusTimeoutRef.current);
          statusTimeoutRef.current = window.setTimeout(
            () => {
              statusTimeoutRef.current = null;
              if (
                mountedRef.current &&
                version === sessionVersionRef.current &&
                statusRef.current === 'speaking'
              )
                setStatus('listening');
            },
            Math.min(wait, 7000),
          );
        }
      }
    }

    const calls = message.toolCall?.functionCalls;
    if (Array.isArray(calls))
      for (const call of calls as ToolCall[]) {
        if (version !== sessionVersionRef.current || socket.readyState !== WebSocket.OPEN) return;
        await runTool(socket, call, version);
      }
  };

  const startSession = async () => {
    if (startingRef.current || disabled) return;
    startingRef.current = true;
    closingByUserRef.current = false;
    submissionInFlightRef.current = false;
    pendingRecordRef.current = null;
    setError('');
    setHeard('');
    setReply('');
    setStatus('connecting');
    const version = ++sessionVersionRef.current;

    if (!navigator.mediaDevices?.getUserMedia) {
      failSession(t('voiceUnsupported'));
      return;
    }

    // Create/resume audio during the click gesture so mobile Safari can play replies.
    try {
      const context = makeAudioContext();
      contextRef.current = context;
      await context.resume();
    } catch {
      failSession(t('voiceUnsupported'));
      return;
    }
    if (version !== sessionVersionRef.current || !mountedRef.current) {
      closeMedia();
      startingRef.current = false;
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (caught) {
      if (version !== sessionVersionRef.current || !mountedRef.current) return;
      const name = (caught as { name?: string })?.name;
      failSession(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? t('voicePermissionDenied')
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? t('voiceNoMicrophone')
            : errorMessage(caught),
      );
      return;
    }
    if (version !== sessionVersionRef.current || !mountedRef.current) {
      for (const track of stream.getTracks()) track.stop();
      startingRef.current = false;
      return;
    }
    streamRef.current = stream;

    try {
      const config = await api<LiveSessionConfiguration>('/api/ai/live/session', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (version !== sessionVersionRef.current || !mountedRef.current) return;
      const socket = new WebSocket(socketUrl(config));
      socket.binaryType = 'arraybuffer';
      socketRef.current = socket;
      setupTimeoutRef.current = window.setTimeout(() => {
        if (version !== sessionVersionRef.current || captureStartedRef.current) return;
        void diagnoseSocketFailure(version, config);
      }, 20_000);

      socket.onopen = () => {
        if (version !== sessionVersionRef.current) return;
        try {
          if (config.transport === 'token') socket.send(JSON.stringify(config.setup));
        } catch {
          failSession(t('voiceConnectionError'));
        }
      };
      let incomingMessages = Promise.resolve();
      socket.onmessage = (event) => {
        incomingMessages = incomingMessages
          .then(async () => {
            if (version !== sessionVersionRef.current) return;
            const text = await websocketMessageText(event.data);
            if (text === null) {
              void diagnoseSocketFailure(version, config);
              return;
            }
            let message: Record<string, any>;
            try {
              message = JSON.parse(text);
            } catch {
              void diagnoseSocketFailure(version, config);
              return;
            }
            await handleServerMessage(socket, message, version, config);
          })
          .catch(() => {
            if (version !== sessionVersionRef.current) return;
            if (config.transport === 'proxy') void diagnoseSocketFailure(version, config);
            else failSession(t('voiceSessionFailed'));
          });
      };
      socket.onerror = () => {
        if (version !== sessionVersionRef.current || closingByUserRef.current) return;
        if (pendingRecordRef.current) finishPendingSave();
        else void diagnoseSocketFailure(version, config);
      };
      socket.onclose = () => {
        if (version !== sessionVersionRef.current || closingByUserRef.current) return;
        if (pendingRecordRef.current) finishPendingSave();
        else void diagnoseSocketFailure(version, config);
      };
    } catch (caught) {
      if (version === sessionVersionRef.current)
        failSession(
          (caught as { message?: string })?.message === 'AUDIO_CONTEXT_UNAVAILABLE'
            ? t('voiceUnsupported')
            : errorMessage(caught),
        );
    }
  };

  const toggle = () => {
    if (status !== 'idle' || startingRef.current) stopSession();
    else void startSession();
  };

  const cleanupRef = useRef(() => {});
  cleanupRef.current = () => {
    sessionVersionRef.current++;
    closingByUserRef.current = true;
    clearTimeouts();
    closeMedia();
    closeSocket();
  };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupRef.current();
    };
  }, []);

  const active = status !== 'idle' || startingRef.current;
  const statusText =
    status === 'connecting'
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
          : Mic;

  return (
    <section
      className={`voice-assistant voice-assistant-${status}`}
      aria-label={t('voiceAssistantTitle')}
    >
      <div className="voice-assistant-main">
        <span className={`voice-assistant-icon${status === 'listening' ? ' is-pulsing' : ''}`}>
          <Indicator size={18} aria-hidden="true" />
        </span>
        <div className="voice-assistant-copy">
          <strong>{t('voiceAssistantTitle')}</strong>
          <span aria-live="polite">{statusText}</span>
        </div>
        <Button
          type="button"
          variant={active ? 'danger' : 'secondary'}
          className="voice-assistant-button"
          onClick={toggle}
          disabled={disabled && !active}
          aria-pressed={active}
        >
          {active ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
          {active ? t('voiceStop') : t('voiceStart')}
        </Button>
      </div>
      {(heard || reply) && (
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
      )}
      {error && (
        <p className="voice-assistant-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
