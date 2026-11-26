'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GEMINI_LIVE_PROXY_PATH } from '@/lib/voice-assistant';
import { websocketMessageText } from '@/lib/live-socket-message';
import { liveToolCallKey } from '@/lib/live-tool-key';
import { SpeechGate } from '@/lib/client/speech-gate';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';

export type LiveStatus = 'idle' | 'connecting' | 'listening' | 'speaking';
export type LiveToolCall = { id?: string; name?: string; args?: Record<string, unknown> };
export type LiveToolResponse = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  event?: Record<string, unknown>;
};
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

export const VOICE_WAVE_BARS = [0.55, 0.92, 0.7, 1, 0.78, 0.64, 0.88];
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
  const Constructor = window.AudioContext ?? browser.webkitAudioContext;
  if (!Constructor) throw new Error('AUDIO_CONTEXT_UNAVAILABLE');
  try {
    return new Constructor({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    return new Constructor();
  }
}

function socketUrl(mode: 'intake' | 'workspace', config: LiveSessionConfiguration) {
  if (config.transport === 'proxy') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${GEMINI_LIVE_PROXY_PATH}?mode=${mode}`;
  }
  if (!config.token) throw new Error('LIVE_TOKEN_MISSING');
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/?$/, '') + 'Constrained';
  url.searchParams.set('access_token', config.token);
  return url.toString();
}

/**
 * Shared Gemini Live engine: microphone capture, speech playback, waveform
 * levels, transcripts and function-call dispatch. Both voice personas (intake
 * and workshop analytics) use this so their runtime behaviour stays identical.
 */
export function useLiveVoice({
  mode,
  disabled = false,
  textOnly = false,
  onToolCall,
  onToolStart,
  onToolResult,
  onFinalReply,
}: {
  mode: 'intake' | 'workspace';
  disabled?: boolean;
  /** Keep the session open for typed/wake-word questions without streaming mic audio. */
  textOnly?: boolean;
  onToolCall: (call: LiveToolCall) => Promise<LiveToolResponse>;
  onToolStart?: (call: LiveToolCall) => void;
  onToolResult?: (call: LiveToolCall, response: LiveToolResponse) => void;
  onFinalReply?: (text: string) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [error, setError] = useState('');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [muted, setMuted] = useState(false);
  const replyBufferRef = useRef('');
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteRef = useRef<GainNode | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSilenceRef = useRef<GainNode | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const playbackSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  const playbackCursorRef = useRef(0);
  const setupTimeoutRef = useRef<number | null>(null);
  const statusTimeoutRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const inputLevelRef = useRef(0);
  const mountedRef = useRef(false);
  const closingByUserRef = useRef(false);
  const captureStartedRef = useRef(false);
  const sessionVersionRef = useRef(0);
  const startingRef = useRef(false);
  const diagnosingRef = useRef(false);
  const mutedRef = useRef(false);
  /** An explicit mic choice wins over automatic muting during playback. */
  const micChoiceRef = useRef<'auto' | 'muted' | 'unmuted'>('auto');
  const handledCallsRef = useRef(new Set<string>());
  const statusRef = useRef(status);
  const disabledRef = useRef(disabled);
  const textOnlyRef = useRef(textOnly);
  const onToolCallRef = useRef(onToolCall);
  const onToolStartRef = useRef(onToolStart);
  const onToolResultRef = useRef(onToolResult);
  const onFinalReplyRef = useRef(onFinalReply);
  statusRef.current = status;
  disabledRef.current = disabled;
  textOnlyRef.current = textOnly;
  onToolCallRef.current = onToolCall;
  onToolStartRef.current = onToolStart;
  onToolResultRef.current = onToolResult;
  onFinalReplyRef.current = onFinalReply;

  /** Auto-mute only when the user has not explicitly chosen a mic state. */
  const setAutoMute = (value: boolean) => {
    if (micChoiceRef.current !== 'auto') return;
    mutedRef.current = value;
    setMuted(value);
  };

  const clearTimeouts = useCallback(() => {
    if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
    if (statusTimeoutRef.current !== null) window.clearTimeout(statusTimeoutRef.current);
    setupTimeoutRef.current = null;
    statusTimeoutRef.current = null;
  }, []);

  const stopCapture = useCallback(() => {
    captureStartedRef.current = false;
    inputLevelRef.current = 0;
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
  }, []);

  const stopPlayback = useCallback(() => {
    for (const source of playbackSourcesRef.current) {
      try {
        source.stop();
      } catch {}
    }
    playbackSourcesRef.current.clear();
    playbackCursorRef.current = 0;
  }, []);

  const closeMedia = useCallback(() => {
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
  }, [stopCapture, stopPlayback]);

  const closeSocket = useCallback(() => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      try {
        socket.close(1000, 'Assistant stopped');
      } catch {}
    }
  }, []);

  const stop = useCallback(() => {
    sessionVersionRef.current++;
    startingRef.current = false;
    closingByUserRef.current = true;
    clearTimeouts();
    closeMedia();
    closeSocket();
    if (mountedRef.current) {
      setStatus('idle');
      setError('');
    }
  }, [clearTimeouts, closeMedia, closeSocket]);

  const failSession = useCallback(
    (message: string) => {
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
    },
    [clearTimeouts, closeMedia, closeSocket],
  );

  const diagnoseSocketFailure = useCallback(
    async (version: number, config: LiveSessionConfiguration) => {
      if (
        diagnosingRef.current ||
        version !== sessionVersionRef.current ||
        closingByUserRef.current
      )
        return;
      const wasListening = captureStartedRef.current;
      diagnosingRef.current = true;
      let message =
        config.transport === 'proxy' ? t('voiceConnectionError') : t('voiceSessionFailed');
      try {
        if (config.transport === 'proxy') {
          const result = await api<{ ok: boolean }>(`/api/ai/live/diagnostics?mode=${mode}`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          if (result.ok) message = t('voiceRelayReadyButSocketFailed');
        }
      } catch (caught) {
        message = errorMessage(caught);
      } finally {
        diagnosingRef.current = false;
      }
      if (
        version === sessionVersionRef.current &&
        !closingByUserRef.current &&
        (wasListening || !captureStartedRef.current)
      )
        failSession(message);
    },
    [failSession, mode, t],
  );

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

  const playPcm = useCallback((encoded: string, mimeType?: string) => {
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
    if (playbackAnalyserRef.current) source.connect(playbackAnalyserRef.current);
    const startAt = Math.max(context.currentTime + 0.025, playbackCursorRef.current);
    source.start(startAt);
    playbackCursorRef.current = startAt + buffer.duration;
    playbackSourcesRef.current.add(source);
    source.onended = () => playbackSourcesRef.current.delete(source);
    setAutoMute(true);
    setStatus('speaking');
  }, []);

  const sendToolResponse = useCallback(
    (socket: WebSocket, call: LiveToolCall, response: LiveToolResponse) => {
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
    },
    [failSession, t],
  );

  const runTool = useCallback(
    async (socket: WebSocket, call: LiveToolCall, version: number) => {
      const name = typeof call.name === 'string' ? call.name : '';
      const normalized: LiveToolCall = {
        ...call,
        id: call.id ?? `${name || 'tool'}-${crypto.randomUUID()}`,
        name,
      };
      // Gemini can stream the same tool call more than once. Answering twice
      // makes the model repeat its spoken reply, so execute each call once.
      const callKey = liveToolCallKey(normalized);
      if (handledCallsRef.current.has(callKey)) return;
      handledCallsRef.current.add(callKey);
      onToolStartRef.current?.(normalized);
      setStatus('speaking');
      let response: LiveToolResponse;
      try {
        response = await onToolCallRef.current(normalized);
      } catch (caught) {
        response = { ok: false, error: errorMessage(caught) };
      }
      if (version !== sessionVersionRef.current || !mountedRef.current) return;
      onToolResultRef.current?.(normalized, response);
      sendToolResponse(socket, normalized, response);
    },
    [sendToolResponse],
  );

  const beginCapture = useCallback(
    (socket: WebSocket, version: number) => {
      if (captureStartedRef.current || !streamRef.current || !contextRef.current) return;
      try {
        const context = contextRef.current;
        const source = context.createMediaStreamSource(streamRef.current);
        const processor = context.createScriptProcessor(4096, 1, 1);
        const mute = context.createGain();
        mute.gain.value = 0;
        // Silence and room noise are not streamed: Gemini bills audio by
        // duration, so the gate only forwards speech (plus a short pre-roll).
        const gate = new SpeechGate();
        processor.onaudioprocess = (event) => {
          if (
            version !== sessionVersionRef.current ||
            socket.readyState !== WebSocket.OPEN ||
            socket.bufferedAmount > 1_000_000
          )
            return;
          const input = event.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let index = 0; index < input.length; index++) sum += (input[index] ?? 0) ** 2;
          const rms = Math.sqrt(sum / input.length);
          inputLevelRef.current = mutedRef.current ? 0 : Math.min(1, rms * 5);
          // A muted mic counts as silence, so an open gate closes and flushes.
          const gated = gate.push(
            resampleToPcm16(input, context.sampleRate),
            mutedRef.current ? 0 : rms,
            performance.now(),
          );
          try {
            for (const chunk of gated.send) {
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
            }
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
        muteRef.current = mute;
        captureStartedRef.current = true;
        startingRef.current = false;
        setStatus('listening');
      } catch {
        failSession(t('voiceUnsupported'));
      }
    },
    [failSession, t],
  );

  const handleServerMessage = useCallback(
    async (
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
        if (version !== sessionVersionRef.current) return;
        if (textOnlyRef.current) {
          startingRef.current = false;
          setStatus('listening');
        } else {
          beginCapture(socket, version);
        }
        return;
      }
      const content = message.serverContent;
      if (content && typeof content === 'object') {
        const heardText =
          content.interimInputTranscription?.text ?? content.inputTranscription?.text;
        if (typeof heardText === 'string' && heardText.trim())
          setHeard(heardText.trim().slice(-320));
        const responseText = content.outputTranscription?.text;
        if (typeof responseText === 'string' && responseText.trim()) {
          const chunk = responseText.trim();
          replyBufferRef.current = `${replyBufferRef.current} ${chunk}`.trim().slice(-2000);
          setReply(replyBufferRef.current);
        }
        if (content.interrupted) {
          stopPlayback();
          setAutoMute(false);
          setStatus('listening');
        }
        const parts = content.modelTurn?.parts;
        if (Array.isArray(parts))
          for (const part of parts) {
            if (part?.inlineData?.data) playPcm(part.inlineData.data, part.inlineData.mimeType);
          }
        if (content.turnComplete && content.interactionStatus !== 'IN_PROGRESS') {
          const finalReply = replyBufferRef.current.trim();
          if (finalReply) onFinalReplyRef.current?.(finalReply);
          replyBufferRef.current = '';
          const context = contextRef.current;
          const wait = context
            ? Math.max(0, playbackCursorRef.current - context.currentTime) * 1000 + 100
            : 100;
          if (statusTimeoutRef.current !== null) window.clearTimeout(statusTimeoutRef.current);
          statusTimeoutRef.current = window.setTimeout(
            () => {
              statusTimeoutRef.current = null;
              if (
                mountedRef.current &&
                version === sessionVersionRef.current &&
                statusRef.current === 'speaking'
              ) {
                setAutoMute(false);
                setStatus('listening');
              }
            },
            Math.min(wait, 7000),
          );
        }
      }
      const calls = message.toolCall?.functionCalls;
      if (Array.isArray(calls))
        for (const call of calls as LiveToolCall[]) {
          if (version !== sessionVersionRef.current || socket.readyState !== WebSocket.OPEN) return;
          await runTool(socket, call, version);
        }
    },
    [beginCapture, diagnoseSocketFailure, failSession, playPcm, runTool, stopPlayback, t],
  );

  const start = useCallback(async () => {
    if (startingRef.current || disabledRef.current) return;
    startingRef.current = true;
    closingByUserRef.current = false;
    handledCallsRef.current.clear();
    micChoiceRef.current = 'auto';
    mutedRef.current = false;
    setMuted(false);
    setError('');
    setHeard('');
    setReply('');
    replyBufferRef.current = '';
    setStatus('connecting');
    const version = ++sessionVersionRef.current;

    if (!textOnlyRef.current && !navigator.mediaDevices?.getUserMedia) {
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
    } catch {
      failSession(t('voiceUnsupported'));
      return;
    }
    if (version !== sessionVersionRef.current || !mountedRef.current) {
      closeMedia();
      startingRef.current = false;
      return;
    }

    let stream: MediaStream | null = null;
    if (!textOnlyRef.current)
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
      for (const track of stream?.getTracks() ?? []) track.stop();
      startingRef.current = false;
      return;
    }
    streamRef.current = stream;

    try {
      const config = await api<LiveSessionConfiguration>(`/api/ai/live/session?mode=${mode}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (version !== sessionVersionRef.current || !mountedRef.current) return;
      const socket = new WebSocket(socketUrl(mode, config));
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
      let incoming = Promise.resolve();
      socket.onmessage = (event) => {
        incoming = incoming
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
        void diagnoseSocketFailure(version, config);
      };
      socket.onclose = () => {
        if (version !== sessionVersionRef.current || closingByUserRef.current) return;
        void diagnoseSocketFailure(version, config);
      };
    } catch (caught) {
      if (version === sessionVersionRef.current)
        failSession(
          (caught as { message?: string })?.message === 'AUDIO_CONTEXT_UNAVAILABLE'
            ? t('voiceUnsupported')
            : errorMessage(caught),
        );
    }
  }, [closeMedia, diagnoseSocketFailure, failSession, handleServerMessage, mode, t]);

  const ask = useCallback((text: string) => {
    const socket = socketRef.current;
    const clean = text.trim().slice(0, 400);
    if (!socket || socket.readyState !== WebSocket.OPEN || !clean) return;
    setHeard(clean);
    replyBufferRef.current = '';
    setReply('');
    try {
      socket.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text: clean }] }],
            turnComplete: true,
          },
        }),
      );
    } catch {
      setError('Savol yuborilmadi. Ovozli ulanishni qayta boshlang.');
    }
  }, []);

  const toggle = useCallback(() => {
    if (status !== 'idle' || startingRef.current) stop();
    else void start();
  }, [start, status, stop]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      mutedRef.current = next;
      micChoiceRef.current = next ? 'muted' : 'unmuted';
      return next;
    });
  }, []);

  const cleanupRef = useRef(() => {});
  cleanupRef.current = () => {
    sessionVersionRef.current++;
    closingByUserRef.current = true;
    clearTimeouts();
    closeMedia();
    closeSocket();
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupRef.current();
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
    heard,
    reply,
    muted,
    active: status !== 'idle' || startingRef.current,
    start,
    stop,
    toggle,
    toggleMute,
    setError,
    waveRef,
    ask,
  };
}
