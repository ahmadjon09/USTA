'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, Mic, MicOff, Radio, Volume2 } from 'lucide-react';
import type { EquipmentInput } from '@/lib/types';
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
};
type ToolCall = { id?: string; name?: string; args?: Record<string, unknown> };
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

const TARGET_SAMPLE_RATE = 16_000;
const OUTPUT_SAMPLE_RATE = 24_000;
const WAVE_BARS = [0.55, 0.92, 0.7, 1, 0.78, 0.64, 0.88];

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
  const [status, setStatus] = useState<AssistantStatus>('idle');
  const [error, setError] = useState('');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [review, setReview] = useState<ReviewSummary | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [mounted, setMounted] = useState(false);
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
  const confirmingRef = useRef(false);
  const diagnosingSocketFailureRef = useRef(false);
  const getDraftRef = useRef(getDraft);
  const districtNameRef = useRef(districtName);
  const onToolEventRef = useRef(onToolEvent);
  const onConfirmRef = useRef(onConfirm);
  const statusRef = useRef(status);
  const isUploadingRef = useRef(isUploading);
  getDraftRef.current = getDraft;
  districtNameRef.current = districtName;
  onToolEventRef.current = onToolEvent;
  onConfirmRef.current = onConfirm;
  statusRef.current = status;
  isUploadingRef.current = isUploading;

  const clearTimeouts = () => {
    if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
    if (statusTimeoutRef.current !== null) window.clearTimeout(statusTimeoutRef.current);
    setupTimeoutRef.current = null;
    statusTimeoutRef.current = null;
  };

  const stopCapture = () => {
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
    setReview(null);
    setConfirming(false);
    confirmingRef.current = false;
    setExpanded(false);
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
      setConfirming(false);
      confirmingRef.current = false;
    }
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

  // Drive the small waveform from real PCM levels (microphone + AI playback).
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
      const shape = WAVE_BARS[index % WAVE_BARS.length];
      const height = 14 + Math.min(86, level * 86 * shape);
      bar.style.height = `${height}%`;
    });
    frameRef.current = window.requestAnimationFrame(animateWaveRef.current);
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
    if (playbackAnalyserRef.current) source.connect(playbackAnalyserRef.current);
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
    if (name === 'confirm_and_submit' && isUploadingRef.current) {
      sendToolResponse(socket, normalizedCall, {
        ok: false,
        error: 'Rasm yuklanishi tugamaguncha kuting, keyin tasdiqlayman.',
      });
      return;
    }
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

    if (version !== sessionVersionRef.current || !mountedRef.current) return;
    if (response.event) onToolEventRef.current(response.event);
    if (response.result?.requiresConfirmation === true) {
      const draft = getDraftRef.current();
      setReview({
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        district: districtNameRef.current(draft.organizationDistrictId ?? null),
        organization: draft.organizationName.trim(),
        serialNumber: draft.serialNumber?.trim() ?? '',
        ownerName: draft.ownerName?.trim() ?? '',
        issue: draft.issue.trim(),
        accessories: draft.accessories ?? [],
      });
      setExpanded(true);
    } else if (name === 'confirm_and_submit' && !response.ok && response.error)
      setError(response.error);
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
        const input = event.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let index = 0; index < input.length; index++) sum += (input[index] ?? 0) ** 2;
        inputLevelRef.current = Math.min(1, Math.sqrt(sum / input.length) * 5);
        try {
          const pcm = resampleToPcm16(input, context.sampleRate);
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
        setStatus('listening');
      }
      const parts = content.modelTurn?.parts;
      if (Array.isArray(parts))
        for (const part of parts) {
          if (part?.inlineData?.data) playPcm(part.inlineData.data, part.inlineData.mimeType);
        }
      if (content.turnComplete && content.interactionStatus !== 'IN_PROGRESS') {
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
    setError('');
    setHeard('');
    setReply('');
    setReview(null);
    setConfirming(false);
    confirmingRef.current = false;
    setExpanded(true);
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
  };

  const toggle = () => {
    if (status !== 'idle' || startingRef.current) stopSession();
    else void startSession();
  };

  const acceptReview = async () => {
    if (!review || confirmingRef.current || disabled) return;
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
    if (saved) stopSession();
    else setError(t('voiceConfirmFailed'));
  };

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
    setMounted(true);
    return () => {
      mountedRef.current = false;
      cleanupRef.current();
    };
  }, []);
  useEffect(() => {
    if (!mounted) return;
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
  }, [status, mounted]);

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
  const wave = (
    <span className="voice-wave" aria-hidden="true">
      {WAVE_BARS.map((_, index) => (
        <span
          key={index}
          ref={(node) => {
            barsRef.current[index] = node;
          }}
        />
      ))}
    </span>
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
            <button
              type="button"
              className="voice-assistant-icon-button"
              onClick={() => setExpanded(false)}
              aria-label={t('voiceMinimize')}
              title={t('voiceMinimize')}
            >
              <ChevronDown size={17} aria-hidden="true" />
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
                    onClick={() => setReview(null)}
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
              <Mic size={16} aria-hidden="true" />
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
