'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GEMINI_LIVE_PROXY_PATH } from '@/lib/voice-assistant';
import { websocketMessageText } from '@/lib/live-socket-message';
import { liveToolCallKey } from '@/lib/live-tool-key';
import { SpeechGate } from '@/lib/client/speech-gate';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';

export type LiveStatus = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
export type LiveToolCall = { id?: string; name?: string; args?: Record<string, unknown> };
export type LiveToolResponse = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  /** UI-only command; never forwarded to Gemini. */
  event?: Record<string, unknown>;
};
type LiveSessionConfiguration = {
  transport: 'proxy' | 'token';
  model: string;
  endpoint: string;
  setup: {
    setup: {
      generationConfig: { responseModalities: string[] };
      sessionResumption?: { handle?: string };
      [key: string]: unknown;
    };
  };
  token?: string;
};

export const VOICE_WAVE_BARS = [0.55, 0.92, 0.7, 1, 0.78, 0.64, 0.88];
const TARGET_SAMPLE_RATE = 16_000;
const OUTPUT_SAMPLE_RATE = 24_000;
const IDLE_TIMEOUT_MS = 50_000;
const RESUME_LIMIT = 2;
const SESSION_TOOL_LIMIT = 30;
const TOOLS_PER_USER_TURN = 1;
const DUPLICATE_TOOL_WINDOW_MS = 3_000;
const SESSION_TOKEN_BUDGET = 50_000;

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
  const Constructor = window.AudioContext ?? browser.webkitAudioContext;
  if (!Constructor) throw new Error('AUDIO_CONTEXT_UNAVAILABLE');
  try {
    return new Constructor({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    return new Constructor();
  }
}

function socketUrl(config: LiveSessionConfiguration) {
  if (config.transport === 'proxy') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = new URL(`${protocol}//${window.location.host}${GEMINI_LIVE_PROXY_PATH}`);
    const handle = config.setup.setup.sessionResumption?.handle;
    if (handle) url.searchParams.set('resumptionHandle', handle);
    return url.toString();
  }
  if (!config.token) throw new Error('LIVE_TOKEN_MISSING');
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/?$/, '') + 'Constrained';
  url.searchParams.set('access_token', config.token);
  return url.toString();
}

function compactUsage(value: unknown, prefix = '', depth = 0): Record<string, number> {
  if (!value || typeof value !== 'object' || depth > 3) return {};
  const result: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof item === 'number' && Number.isFinite(item) && /token|audio|text/i.test(path))
      result[path] = Math.max(0, Math.floor(item));
    else if (item && typeof item === 'object')
      Object.assign(result, compactUsage(item, path, depth + 1));
  }
  return result;
}

/**
 * One explicit, half-duplex Gemini Live session. No wake-word listener,
 * background start, periodic polling, or automatic text turns.
 */
export function useLiveVoice({
  disabled = false,
  onToolCall,
  onToolStart,
  onToolResult,
}: {
  disabled?: boolean;
  onToolCall: (call: LiveToolCall) => Promise<LiveToolResponse>;
  onToolStart?: (call: LiveToolCall) => void;
  onToolResult?: (call: LiveToolCall, response: LiveToolResponse) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const inputMuteRef = useRef<GainNode | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSilenceRef = useRef<GainNode | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const playbackSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  const playbackCursorRef = useRef(0);
  const speechGateRef = useRef<SpeechGate | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const setupTimerRef = useRef<number | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const resumeWaitTimerRef = useRef<number | null>(null);
  const playbackTailTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const inputLevelRef = useRef(0);
  const mountedRef = useRef(false);
  const disabledRef = useRef(disabled);
  const statusRef = useRef(status);
  const startingRef = useRef(false);
  const closingByUserRef = useRef(false);
  const captureStartedRef = useRef(false);
  const micTransmissionRef = useRef(false);
  const mutedRef = useRef(false);
  const greetedRef = useRef(false);
  const turnCompleteRef = useRef(false);
  const sessionVersionRef = useRef(0);
  const sessionToolCountRef = useRef(0);
  const turnToolCountRef = useRef(0);
  const resumptionHandleRef = useRef('');
  const resumeAttemptsRef = useRef(0);
  const reconnectingRef = useRef(false);
  const resumeStateRef = useRef<LiveStatus>('listening');
  const expectedCloseRef = useRef(new WeakSet<WebSocket>());
  const onlineListenerRef = useRef<(() => void) | null>(null);
  const toolResultsRef = useRef(new Map<string, { at: number; response: LiveToolResponse }>());
  const usageRef = useRef<Record<string, number>>({});
  const usageLoggedRef = useRef(false);
  const sessionModelRef = useRef('gemini-3.8-live');
  const connectSocketRef = useRef<(version: number, resuming: boolean) => Promise<void>>(
    async () => {},
  );
  const resumeRef = useRef<(version: number, socket: WebSocket | null) => void>(() => {});
  const onToolCallRef = useRef(onToolCall);
  const onToolStartRef = useRef(onToolStart);
  const onToolResultRef = useRef(onToolResult);
  statusRef.current = status;
  disabledRef.current = disabled;
  onToolCallRef.current = onToolCall;
  onToolStartRef.current = onToolStart;
  onToolResultRef.current = onToolResult;

  const setVoiceStatus = (next: LiveStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  };

  const clearTimer = (ref: { current: number | null }) => {
    if (ref.current !== null) window.clearTimeout(ref.current);
    ref.current = null;
  };

  const logUsage = () => {
    if (usageLoggedRef.current) return;
    usageLoggedRef.current = true;
    const usage = usageRef.current;
    if (Object.keys(usage).length)
      console.info(
        '[gemini-live-usage]',
        JSON.stringify({ model: sessionModelRef.current, ...usage }),
      );
  };

  const closeMicrophone = (socket = socketRef.current) => {
    micTransmissionRef.current = false;
    const track = streamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = false;
    const gate = speechGateRef.current;
    if (gate?.isOpen && socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      } catch {}
    }
    gate?.reset();
  };

  const openMicrophone = (version: number) => {
    if (version !== sessionVersionRef.current || closingByUserRef.current) return;
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    speechGateRef.current?.reset();
    const enabled = !mutedRef.current;
    track.enabled = enabled;
    micTransmissionRef.current = enabled;
    setVoiceStatus('listening');
    resetIdleTimer(version);
  };

  const stopCapture = () => {
    micTransmissionRef.current = false;
    captureStartedRef.current = false;
    inputLevelRef.current = 0;
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {}
    }
    processorRef.current = null;
    try {
      inputSourceRef.current?.disconnect();
      inputMuteRef.current?.disconnect();
    } catch {}
    inputSourceRef.current = null;
    inputMuteRef.current = null;
    speechGateRef.current?.reset();
    speechGateRef.current = null;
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
    clearTimer(playbackTailTimerRef);
  };

  const closeMedia = () => {
    stopCapture();
    stopPlayback();
    try {
      playbackAnalyserRef.current?.disconnect();
      playbackSilenceRef.current?.disconnect();
    } catch {}
    playbackAnalyserRef.current = null;
    playbackSilenceRef.current = null;
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  };

  const closeSocket = () => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      expectedCloseRef.current.add(socket);
      try {
        socket.close(1000, 'Assistant stopped');
      } catch {}
    }
  };

  const endSessionRef = useRef<(message?: string) => void>(() => {});
  endSessionRef.current = (message) => {
    sessionVersionRef.current++;
    startingRef.current = false;
    closingByUserRef.current = true;
    reconnectingRef.current = false;
    clearTimer(idleTimerRef);
    clearTimer(setupTimerRef);
    clearTimer(resumeTimerRef);
    clearTimer(resumeWaitTimerRef);
    clearTimer(playbackTailTimerRef);
    if (onlineListenerRef.current) {
      window.removeEventListener('online', onlineListenerRef.current);
      onlineListenerRef.current = null;
    }
    logUsage();
    closeMedia();
    closeSocket();
    resumptionHandleRef.current = '';
    resumeAttemptsRef.current = 0;
    greetedRef.current = false;
    turnCompleteRef.current = false;
    sessionToolCountRef.current = 0;
    turnToolCountRef.current = 0;
    toolResultsRef.current.clear();
    if (mountedRef.current) {
      setVoiceStatus('idle');
      setMuted(false);
      mutedRef.current = false;
      setError(message ?? '');
    }
  };

  const stop = useCallback(() => endSessionRef.current(), []);
  const failSession = (message: string) => endSessionRef.current(message);

  const resetIdleTimer = (version: number) => {
    clearTimer(idleTimerRef);
    idleTimerRef.current = window.setTimeout(() => {
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      endSessionRef.current('Uzoq vaqt faollik bo‘lmadi. Ovozli yordamchini qayta yoqing.');
    }, IDLE_TIMEOUT_MS);
  };

  const finishPlaybackIfReady = (version: number) => {
    if (
      version !== sessionVersionRef.current ||
      !turnCompleteRef.current ||
      playbackSourcesRef.current.size > 0
    )
      return;
    clearTimer(playbackTailTimerRef);
    playbackTailTimerRef.current = window.setTimeout(() => {
      playbackTailTimerRef.current = null;
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      turnCompleteRef.current = false;
      openMicrophone(version);
    }, 400);
  };

  const enterSpeaking = (socket: WebSocket) => {
    clearTimer(playbackTailTimerRef);
    turnCompleteRef.current = false;
    closeMicrophone(socket);
    setVoiceStatus('speaking');
  };

  const playPcm = (encoded: string, mimeType: string | undefined, version: number) => {
    const context = contextRef.current;
    const socket = socketRef.current;
    if (!context || !encoded || version !== sessionVersionRef.current) return;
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
    if (playbackAnalyserRef.current) source.connect(playbackAnalyserRef.current);
    const startAt = Math.max(context.currentTime + 0.025, playbackCursorRef.current);
    source.start(startAt);
    playbackCursorRef.current = startAt + buffer.duration;
    playbackSourcesRef.current.add(source);
    if (socket) enterSpeaking(socket);
    source.onended = () => {
      playbackSourcesRef.current.delete(source);
      finishPlaybackIfReady(version);
    };
  };

  const sendToolResponse = (socket: WebSocket, call: LiveToolCall, response: LiveToolResponse) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    const functionResponse = {
      id: call.id ?? `${call.name ?? 'tool'}-${crypto.randomUUID()}`,
      name: call.name ?? 'unknown_tool',
      response: response.ok
        ? { result: response.result ?? { ok: true } }
        : { error: response.error ?? 'TOOL_FAILED' },
    };
    try {
      socket.send(JSON.stringify({ toolResponse: { functionResponses: [functionResponse] } }));
    } catch {
      failSession(t('voiceConnectionError'));
    }
  };

  const runTool = async (socket: WebSocket, call: LiveToolCall, version: number) => {
    const name = typeof call.name === 'string' ? call.name : '';
    const normalized: LiveToolCall = {
      ...call,
      id: call.id ?? `${name || 'tool'}-${crypto.randomUUID()}`,
      name,
    };
    const key = liveToolCallKey(normalized);
    const now = Date.now();
    for (const [oldKey, cached] of toolResultsRef.current)
      if (now - cached.at > DUPLICATE_TOOL_WINDOW_MS) toolResultsRef.current.delete(oldKey);
    const duplicate = toolResultsRef.current.get(key);
    if (duplicate && now - duplicate.at <= DUPLICATE_TOOL_WINDOW_MS) {
      sendToolResponse(socket, normalized, duplicate.response);
      return;
    }
    if (turnToolCountRef.current >= TOOLS_PER_USER_TURN) {
      sendToolResponse(socket, normalized, { ok: false, error: 'ONE_TOOL_PER_TURN' });
      return;
    }
    if (sessionToolCountRef.current >= SESSION_TOOL_LIMIT) {
      sendToolResponse(socket, normalized, { ok: false, error: 'SESSION_TOOL_LIMIT' });
      failSession('Ovozli amal limiti tugadi. Yordamchini qayta yoqing.');
      return;
    }

    turnToolCountRef.current++;
    sessionToolCountRef.current++;
    turnCompleteRef.current = false;
    closeMicrophone(socket);
    setVoiceStatus('thinking');
    onToolStartRef.current?.(normalized);
    let response: LiveToolResponse;
    try {
      response = await onToolCallRef.current(normalized);
    } catch (caught) {
      response = { ok: false, error: errorMessage(caught) };
    }
    if (version !== sessionVersionRef.current || !mountedRef.current) return;
    toolResultsRef.current.set(key, { at: Date.now(), response });
    onToolResultRef.current?.(normalized, response);
    sendToolResponse(socket, normalized, response);
  };

  const beginCapture = (socket: WebSocket, version: number) => {
    if (captureStartedRef.current || !streamRef.current || !contextRef.current) return;
    try {
      const context = contextRef.current;
      const source = context.createMediaStreamSource(streamRef.current);
      // ~32 ms at 16 kHz and ~21–23 ms at 44.1/48 kHz.
      const frameSize = context.sampleRate >= 32_000 ? 1024 : 512;
      const processor = context.createScriptProcessor(frameSize, 1, 1);
      const mute = context.createGain();
      mute.gain.value = 0;
      const gate = new SpeechGate({
        threshold: 0.015,
        holdMs: 700,
        preRollChunks: 8,
        minSpeechMs: 300,
      });
      processor.onaudioprocess = (event) => {
        if (
          version !== sessionVersionRef.current ||
          socketRef.current !== socket ||
          socket.readyState !== WebSocket.OPEN ||
          !micTransmissionRef.current ||
          mutedRef.current ||
          statusRef.current !== 'listening' ||
          socket.bufferedAmount > 1_000_000
        )
          return;
        const input = event.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let index = 0; index < input.length; index++) sum += (input[index] ?? 0) ** 2;
        const rms = Math.sqrt(sum / input.length);
        const durationMs = (input.length / context.sampleRate) * 1000;
        const gated = gate.push(
          resampleToPcm16(input, context.sampleRate),
          rms,
          performance.now(),
          durationMs,
        );
        if (gated.started) {
          turnToolCountRef.current = 0;
          resetIdleTimer(version);
        } else if (gate.isOpen && rms >= 0.015) {
          resetIdleTimer(version);
        }
        try {
          for (const chunk of gated.send)
            socket.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    data: toBase64(chunk),
                    mimeType: `audio/pcm;rate=${TARGET_SAMPLE_RATE}`,
                  },
                },
              }),
            );
          if (gated.end) socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        } catch {
          failSession(t('voiceConnectionError'));
        }
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      inputSourceRef.current = source;
      processorRef.current = processor;
      inputMuteRef.current = mute;
      speechGateRef.current = gate;
      captureStartedRef.current = true;
      const track = streamRef.current.getAudioTracks()[0];
      if (track) track.enabled = false;
      micTransmissionRef.current = false;
    } catch {
      failSession(t('voiceUnsupported'));
    }
  };

  const handleServerMessage = async (
    socket: WebSocket,
    message: Record<string, any>,
    version: number,
  ) => {
    if (version !== sessionVersionRef.current || socket !== socketRef.current) return;
    if (message.error) {
      failSession(t('voiceProviderRejected'));
      return;
    }

    const resumption = message.sessionResumptionUpdate;
    if (resumption && typeof resumption === 'object') {
      if (typeof resumption.newHandle === 'string' && resumption.newHandle)
        resumptionHandleRef.current = resumption.newHandle.slice(0, 4096);
      else if (resumption.resumable === false) resumptionHandleRef.current = '';
    }
    if (message.goAway && typeof message.goAway === 'object') {
      const raw = message.goAway.timeLeft;
      let timeLeftMs = 1000;
      if (typeof raw === 'number' && Number.isFinite(raw))
        timeLeftMs = raw < 1000 ? raw * 1000 : raw;
      else if (typeof raw === 'string') {
        const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m)$/i);
        if (match) {
          const amount = Number(match[1]);
          timeLeftMs =
            match[2].toLowerCase() === 'm'
              ? amount * 60_000
              : match[2].toLowerCase() === 's'
                ? amount * 1000
                : amount;
        }
      }
      if (resumptionHandleRef.current)
        scheduleResume(version, socket, Math.max(0, Math.min(30_000, timeLeftMs - 500)));
    }

    const usage = compactUsage(message.usageMetadata);
    for (const [key, value] of Object.entries(usage))
      usageRef.current[key] = Math.max(usageRef.current[key] ?? 0, value);
    if ((usageRef.current['totalTokenCount'] ?? 0) >= SESSION_TOKEN_BUDGET) {
      failSession('Ovozli yordamchi sessiyasi token chegarasiga yetdi. Qayta boshlang.');
      return;
    }

    const content = message.serverContent;
    if (content && typeof content === 'object') {
      if (content.interrupted) {
        stopPlayback();
        turnCompleteRef.current = true;
        setVoiceStatus('thinking');
        finishPlaybackIfReady(version);
      }
      const parts = content.modelTurn?.parts;
      if (Array.isArray(parts))
        for (const part of parts)
          if (part?.inlineData?.data)
            playPcm(part.inlineData.data, part.inlineData.mimeType, version);
      if (content.turnComplete && content.interactionStatus !== 'IN_PROGRESS') {
        turnCompleteRef.current = true;
        finishPlaybackIfReady(version);
      }
    }

    const calls = message.toolCall?.functionCalls;
    if (Array.isArray(calls))
      for (const call of calls as LiveToolCall[]) {
        if (version !== sessionVersionRef.current || socket.readyState !== WebSocket.OPEN) return;
        await runTool(socket, call, version);
      }
  };

  const onSetupComplete = (socket: WebSocket, version: number, resuming: boolean) => {
    if (version !== sessionVersionRef.current || socket !== socketRef.current) return;
    clearTimer(setupTimerRef);
    beginCapture(socket, version);
    startingRef.current = false;

    if (resuming) {
      reconnectingRef.current = false;
      const previous = resumeStateRef.current;
      if (previous === 'listening') {
        turnCompleteRef.current = true;
        setVoiceStatus('thinking');
        finishPlaybackIfReady(version);
      } else {
        setVoiceStatus(previous === 'idle' || previous === 'connecting' ? 'thinking' : previous);
        finishPlaybackIfReady(version);
      }
      return;
    }

    if (greetedRef.current) return;
    greetedRef.current = true;
    turnToolCountRef.current = 0;
    turnCompleteRef.current = false;
    closeMicrophone(socket);
    setVoiceStatus('thinking');
    try {
      socket.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: 'Suhbatni boshlang va yangi qurilma qo‘shish yoki mavjud buyurtma holatini yangilashni so‘rang.',
                  },
                ],
              },
            ],
            turnComplete: true,
          },
        }),
      );
    } catch {
      failSession(t('voiceConnectionError'));
    }
  };

  const connectSocket = async (version: number, resuming: boolean) => {
    const handle = resuming ? resumptionHandleRef.current : '';
    const config = await api<LiveSessionConfiguration>('/api/ai/live/session', {
      method: 'POST',
      body: JSON.stringify(handle ? { resumptionHandle: handle } : {}),
    });
    if (version !== sessionVersionRef.current || !mountedRef.current) return;
    sessionModelRef.current = config.model;
    const socket = new WebSocket(socketUrl(config));
    socket.binaryType = 'arraybuffer';
    socketRef.current = socket;
    let setupComplete = false;
    clearTimer(setupTimerRef);
    setupTimerRef.current = window.setTimeout(() => {
      if (version !== sessionVersionRef.current || socketRef.current !== socket || setupComplete)
        return;
      if (resuming) failSession('Qayta ulanish muddati tugadi. Yordamchini qayta yoqing.');
      else failSession(t('voiceConnectionError'));
    }, 20_000);

    socket.onopen = () => {
      if (version !== sessionVersionRef.current || socketRef.current !== socket) return;
      if (config.transport === 'token') {
        try {
          socket.send(JSON.stringify(config.setup));
        } catch {
          failSession(t('voiceConnectionError'));
        }
      }
    };
    let incoming = Promise.resolve();
    socket.onmessage = (event) => {
      incoming = incoming
        .then(async () => {
          if (version !== sessionVersionRef.current || socketRef.current !== socket) return;
          const text = await websocketMessageText(event.data);
          if (text === null) throw new Error('LIVE_MESSAGE_INVALID');
          let message: Record<string, any>;
          try {
            message = JSON.parse(text);
          } catch {
            throw new Error('LIVE_MESSAGE_INVALID');
          }
          if (message.setupComplete) {
            setupComplete = true;
            onSetupComplete(socket, version, resuming);
          }
          await handleServerMessage(socket, message, version);
        })
        .catch(() => {
          if (version !== sessionVersionRef.current || socketRef.current !== socket) return;
          if (resuming) failSession('Qayta ulanish bajarilmadi. Yordamchini qayta yoqing.');
          else failSession(t('voiceSessionFailed'));
        });
    };
    const disconnected = () => {
      if (expectedCloseRef.current.has(socket)) {
        expectedCloseRef.current.delete(socket);
        return;
      }
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      if (socketRef.current === socket) socketRef.current = null;
      if (resumptionHandleRef.current) scheduleResume(version, socket, 0);
      else failSession(t('voiceConnectionError'));
    };
    socket.onerror = disconnected;
    socket.onclose = disconnected;
  };
  connectSocketRef.current = connectSocket;

  const beginResume = (version: number, previousSocket: WebSocket | null) => {
    if (
      version !== sessionVersionRef.current ||
      closingByUserRef.current ||
      reconnectingRef.current
    )
      return;
    clearTimer(resumeTimerRef);
    if (!resumptionHandleRef.current || resumeAttemptsRef.current >= RESUME_LIMIT) {
      failSession('Ovozli ulanish uzildi. Yordamchini qayta yoqing.');
      return;
    }
    reconnectingRef.current = true;
    resumeAttemptsRef.current++;
    resumeStateRef.current = statusRef.current;
    closeMicrophone(previousSocket);
    setVoiceStatus('connecting');
    if (previousSocket) {
      expectedCloseRef.current.add(previousSocket);
      try {
        previousSocket.close(1012, 'Resume Live session');
      } catch {}
    }
    if (socketRef.current === previousSocket) socketRef.current = null;

    const reconnect = () => {
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      clearTimer(resumeWaitTimerRef);
      if (onlineListenerRef.current) {
        window.removeEventListener('online', onlineListenerRef.current);
        onlineListenerRef.current = null;
      }
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null;
        void connectSocketRef
          .current(version, true)
          .catch(() => failSession('Qayta ulanish bajarilmadi. Yordamchini qayta yoqing.'));
      }, 150);
    };

    if (!navigator.onLine) {
      const onOnline = () => reconnect();
      onlineListenerRef.current = onOnline;
      window.addEventListener('online', onOnline, { once: true });
      resumeWaitTimerRef.current = window.setTimeout(
        () => failSession('Tarmoq tiklanmadi. Yordamchini qayta yoqing.'),
        30_000,
      );
    } else reconnect();
  };
  resumeRef.current = beginResume;

  const scheduleResume = (version: number, socket: WebSocket | null, delayMs: number) => {
    if (resumeTimerRef.current !== null || reconnectingRef.current) return;
    resumeTimerRef.current = window.setTimeout(() => {
      resumeTimerRef.current = null;
      resumeRef.current(version, socket);
    }, delayMs);
  };

  const start = useCallback(async () => {
    if (startingRef.current || disabledRef.current) return;
    startingRef.current = true;
    closingByUserRef.current = false;
    reconnectingRef.current = false;
    sessionToolCountRef.current = 0;
    turnToolCountRef.current = 0;
    resumeAttemptsRef.current = 0;
    greetedRef.current = false;
    turnCompleteRef.current = false;
    resumptionHandleRef.current = '';
    toolResultsRef.current.clear();
    usageRef.current = {};
    usageLoggedRef.current = false;
    mutedRef.current = false;
    setMuted(false);
    setError('');
    setVoiceStatus('connecting');
    const version = ++sessionVersionRef.current;
    resetIdleTimer(version);

    if (!navigator.mediaDevices?.getUserMedia) {
      failSession(t('voiceUnsupported'));
      return;
    }
    try {
      const context = makeAudioContext();
      contextRef.current = context;
      await context.resume();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      const silence = context.createGain();
      silence.gain.value = 0;
      analyser.connect(silence);
      silence.connect(context.destination);
      playbackAnalyserRef.current = analyser;
      playbackSilenceRef.current = silence;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (version !== sessionVersionRef.current || !mountedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      if (track) track.enabled = false;
      await connectSocketRef.current(version, false);
    } catch (caught) {
      const name = (caught as { name?: string; message?: string })?.name;
      failSession(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? t('voicePermissionDenied')
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? t('voiceNoMicrophone')
            : (caught as { message?: string })?.message === 'AUDIO_CONTEXT_UNAVAILABLE'
              ? t('voiceUnsupported')
              : errorMessage(caught),
      );
    }
  }, [t]);

  const toggleMute = useCallback(() => {
    if (statusRef.current !== 'listening') return;
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) closeMicrophone();
    else openMicrophone(sessionVersionRef.current);
  }, []);

  const toggle = useCallback(() => {
    if (statusRef.current !== 'idle' || startingRef.current) stop();
    else void start();
  }, [start, stop]);

  const animateWaveRef = useRef(() => {});
  animateWaveRef.current = () => {
    let outputLevel = 0;
    const analyser = playbackAnalyserRef.current;
    if (analyser && contextRef.current) {
      const data = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let index = 0; index < data.length; index++) {
        const sample = (data[index] - 128) / 128;
        sum += sample * sample;
      }
      outputLevel = Math.sqrt(sum / data.length) * 3.5;
    }
    const level = Math.min(1, Math.max(inputLevelRef.current, outputLevel));
    inputLevelRef.current *= 0.82;
    barsRef.current.forEach((bar, index) => {
      if (!bar) return;
      const shape = VOICE_WAVE_BARS[index % VOICE_WAVE_BARS.length];
      bar.style.height = `${14 + Math.min(86, level * 86 * shape)}%`;
    });
    frameRef.current = window.requestAnimationFrame(animateWaveRef.current);
  };
  const waveRef = (index: number) => (node: HTMLSpanElement | null) => {
    barsRef.current[index] = node;
  };

  const cleanupRef = useRef(() => {});
  cleanupRef.current = () => endSessionRef.current();
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupRef.current();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    };
  }, []);
  useEffect(() => {
    if (status === 'idle') {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      barsRef.current.forEach((bar) => bar?.style.setProperty('height', '14%'));
    } else if (frameRef.current === null)
      frameRef.current = window.requestAnimationFrame(animateWaveRef.current);
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [status]);

  return {
    status,
    error,
    muted,
    active: status !== 'idle' || startingRef.current,
    start,
    stop,
    toggle,
    toggleMute,
    waveRef,
  };
}
