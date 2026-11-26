'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, LoaderCircle, Mic, MicOff, Radio, Volume2 } from 'lucide-react';
import type { EquipmentInput } from '@/lib/types';
import { GEMINI_LIVE_PROXY_PATH } from '@/lib/voice-assistant';
import {
  VOICE_SOUND_FILES,
  VOICE_SOUND_LABELS,
  promptSoundKeys,
  soundKeyForField,
  voiceSoundUrl,
  type VoiceSoundKey,
} from '@/lib/voice-sounds';
import { websocketMessageText } from '@/lib/live-socket-message';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';
import { Button } from '../ui/primitives';
import {
  useVoiceAssistantBridge,
  type HandoverVoiceDraft,
  type VoiceFlow,
  type VoiceToolEvent,
} from '../voice-assistant-provider';

type AssistantStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'processing';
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
type VoiceToolResponse = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  event?: VoiceToolEvent | { type: 'order_opened'; id: string; orderNumber: string; name: string };
};
type ToolCall = { id?: string; name?: string; args?: Record<string, unknown> };
type IntakeReview = {
  kind: 'intake';
  name: string;
  phone: string;
  district: string;
  organization: string;
  serialNumber: string;
  ownerName: string;
  issue: string;
  accessories: string[];
};
type HandoverReview = {
  kind: 'handover';
  orderNumber: string;
  name: string;
  condition: 'tuzatildi' | 'tuzatilmadi' | '';
  repairNote: string;
  returned: boolean | null;
  photoCount: number;
};
type ReviewSummary = IntakeReview | HandoverReview;

const TARGET_SAMPLE_RATE = 16_000;
const WAVE_BARS = [0.55, 0.92, 0.7, 1, 0.78, 0.64, 0.88];
// Shovqin filtri: kuchli bir kadr yoki ketma-ket ikki o'rtacha kadr bo'lmasa
// audio modelga yuborilmaydi. Qisqa shovqin va begona tovushlar o'tmaydi.
const SPEECH_RMS_STRONG = 0.06;
const SPEECH_RMS_WEAK = 0.02;
// Gap boshini yo'qotmaslik uchun oxirgi kadrlar zaxirada saqlanadi.
const PREROLL_FRAMES = 2;
// ~1.8s sukunat — server VAD (1.2s) dan uzun, gap bo'linib ketmaydi.
const SILENCE_FRAMES = 7;
const AWAIT_MODEL_TIMEOUT_MS = 8_000;
const ORDER_OPEN_TIMEOUT_MS = 8_000;
// Mikrofon kadrlari shu worklet'da qayta ishlanadi — asosiy oqim band
// bo'lganda ham ovoz yo'qolmaydi.
const CAPTURE_WORKLET_URL = '/voice-capture-worklet.js';
// Google bitta ulanishni ~10 daqiqada yopadi. Sessiya belgisi bilan
// qayta ulanib, oqim joyidan davom etadi.
const MAX_RECONNECT_ATTEMPTS = 4;
const RECONNECT_BASE_DELAY_MS = 700;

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

function socketUrl(config: LiveSessionConfiguration, resumeHandle = '') {
  if (config.transport === 'proxy') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const base = `${protocol}//${window.location.host}${GEMINI_LIVE_PROXY_PATH}`;
    return resumeHandle ? `${base}?resume=${encodeURIComponent(resumeHandle)}` : base;
  }
  if (!config.token) throw new Error('LIVE_TOKEN_MISSING');
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/?$/, '') + 'Constrained';
  url.searchParams.set('access_token', config.token);
  return url.toString();
}

export function EquipmentVoiceAssistant({
  onOpenModal,
}: {
  /** Modal router: assistant oqimga qarab kerakli oynani ochadi. */
  onOpenModal: (modal: 'add' | 'equipment', id?: string) => void;
}) {
  const { t } = useI18n();
  const bridge = useVoiceAssistantBridge();
  const [status, setStatus] = useState<AssistantStatus>('idle');
  const [flow, setFlow] = useState<VoiceFlow>('activation');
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
  const workletRef = useRef<AudioWorkletNode | null>(null);
  // AudioWorklet ishlamagan eski brauzerlar uchun zaxira yo'l.
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteRef = useRef<GainNode | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSilenceRef = useRef<GainNode | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const playbackSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  const playbackCursorRef = useRef(0);
  const setupTimeoutRef = useRef<number | null>(null);
  const awaitModelTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  // Sessiya uzilsa, shu belgi bilan kontekstni yo'qotmay qayta ulanadi.
  const resumeHandleRef = useRef('');
  const reconnectAttemptsRef = useRef(0);
  const reconnectingRef = useRef(false);
  const configRef = useRef<LiveSessionConfiguration | null>(null);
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
  const statusRef = useRef(status);
  const flowRef = useRef<VoiceFlow>('activation');
  const onOpenModalRef = useRef(onOpenModal);
  const orderInfoRef = useRef<{ orderNumber: string; name: string } | null>(null);
  // Audio navbati va mikrofon darvozasi — holat shu ref'lardan yasaladi.
  const soundCacheRef = useRef(new Map<VoiceSoundKey, AudioBuffer>());
  const promptQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSoundsRef = useRef(0);
  const playingPromptRef = useRef(false);
  const promptCountRef = useRef(0);
  const modelTurnActiveRef = useRef(false);
  const pendingWorkRef = useRef(0);
  const awaitingModelRef = useRef(false);
  const micGateOpenRef = useRef(false);
  const speechLatchRef = useRef({
    inSpeech: false,
    weakRun: 0,
    silenceRun: 0,
    preroll: [] as Uint8Array[],
  });
  onOpenModalRef.current = onOpenModal;
  statusRef.current = status;
  flowRef.current = flow;

  const clearTimeouts = () => {
    if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
    if (awaitModelTimerRef.current !== null) window.clearTimeout(awaitModelTimerRef.current);
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    setupTimeoutRef.current = null;
    awaitModelTimerRef.current = null;
    reconnectTimerRef.current = null;
  };

  const stopCapture = () => {
    captureStartedRef.current = false;
    inputLevelRef.current = 0;
    const worklet = workletRef.current;
    if (worklet) {
      worklet.port.onmessage = null;
      try {
        worklet.port.postMessage('stop');
        worklet.disconnect();
      } catch {}
    }
    workletRef.current = null;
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
    soundCacheRef.current.clear();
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

  const resetInteraction = () => {
    reconnectingRef.current = false;
    modelTurnActiveRef.current = false;
    pendingWorkRef.current = 0;
    awaitingModelRef.current = false;
    playingPromptRef.current = false;
    pendingSoundsRef.current = 0;
    promptQueueRef.current = Promise.resolve();
    micGateOpenRef.current = false;
    speechLatchRef.current = { inSpeech: false, weakRun: 0, silenceRun: 0, preroll: [] };
  };

  const stopSession = () => {
    sessionVersionRef.current++;
    startingRef.current = false;
    closingByUserRef.current = true;
    configRef.current = null;
    clearTimeouts();
    resetInteraction();
    closeMedia();
    closeSocket();
    setStatus('idle');
    statusRef.current = 'idle';
    setFlow('activation');
    flowRef.current = 'activation';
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
    configRef.current = null;
    clearTimeouts();
    resetInteraction();
    closeMedia();
    closeSocket();
    if (mountedRef.current) {
      setStatus('idle');
      statusRef.current = 'idle';
      setError(message);
      setConfirming(false);
      confirmingRef.current = false;
    }
  };

  // Mikrofon va UI bitta joydan boshqariladi: savol o'qilayotganda yoki AI
  // ishlayotganda mikrofon o'chadi, ish tugagach qayta ochiladi.
  const refreshInteraction = () => {
    if (!mountedRef.current || closingByUserRef.current) return;
    const busy =
      modelTurnActiveRef.current || pendingWorkRef.current > 0 || awaitingModelRef.current;
    const next: AssistantStatus = reconnectingRef.current
      ? 'connecting'
      : playingPromptRef.current
        ? 'speaking'
        : busy
          ? 'processing'
          : captureStartedRef.current
            ? 'listening'
            : 'connecting';
    const open = next === 'listening';
    micGateOpenRef.current = open;
    for (const track of streamRef.current?.getAudioTracks() ?? []) track.enabled = open;
    if (!open) speechLatchRef.current = { inSpeech: false, weakRun: 0, silenceRun: 0, preroll: [] };
    if (statusRef.current !== next) {
      statusRef.current = next;
      setStatus(next);
    }
  };

  // Ulanish uzilganda sessiyani o'ldirmasdan qayta ulanadi. Mikrofon va
  // forma holati joyida qoladi, Google'ga sessiya belgisi beriladi.
  const scheduleReconnect = (version: number, graceful = false) => {
    if (
      version !== sessionVersionRef.current ||
      closingByUserRef.current ||
      reconnectingRef.current ||
      !configRef.current
    )
      return;
    if (reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS) {
      const config = configRef.current;
      void diagnoseSocketFailure(version, config);
      return;
    }
    reconnectingRef.current = true;
    reconnectAttemptsRef.current += 1;
    // Yarim qolgan model javobi endi kelmaydi — mikrofon qayta ochilishi kerak.
    modelTurnActiveRef.current = false;
    awaitingModelRef.current = false;
    if (awaitModelTimerRef.current !== null) window.clearTimeout(awaitModelTimerRef.current);
    awaitModelTimerRef.current = null;
    if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
    setupTimeoutRef.current = null;
    // goAway ogohlantirishida eskisini darhol yopmaymiz: javob yuborilayotgan
    // tool uzilmasin. Yangi ulanish ochilganda eskisi o'zi almashtiriladi.
    if (!graceful) closeSocket();
    refreshInteraction();
    const delay = graceful
      ? RECONNECT_BASE_DELAY_MS
      : RECONNECT_BASE_DELAY_MS * reconnectAttemptsRef.current;
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      const config = configRef.current;
      if (!config) return;
      reconnectingRef.current = false;
      closeSocket();
      openSocket(config, version, resumeHandleRef.current);
    }, delay);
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

  // Drive the small waveform from real PCM levels (microphone + prompt audio).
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

  const loadSound = async (key: VoiceSoundKey): Promise<AudioBuffer> => {
    const cached = soundCacheRef.current.get(key);
    if (cached) return cached;
    const context = contextRef.current;
    if (!context) throw new Error('AUDIO_CONTEXT_UNAVAILABLE');
    const response = await fetch(voiceSoundUrl(key), { cache: 'force-cache' });
    if (!response.ok) throw new Error('SOUND_FETCH_FAILED');
    const bytes = await response.arrayBuffer();
    const buffer = await context.decodeAudioData(bytes);
    soundCacheRef.current.set(key, buffer);
    return buffer;
  };

  // Sessiya boshida barcha savollar oldindan yuklanadi — har bir savol
  // kechikishsiz o'qiladi, fayllar brauzer keshida qoladi.
  const prefetchSounds = () => {
    for (const key of Object.keys(VOICE_SOUND_FILES) as VoiceSoundKey[])
      void loadSound(key).catch(() => {});
  };

  const playBuffer = (buffer: AudioBuffer, version: number, gap = 0) =>
    new Promise<void>((resolve) => {
      const context = contextRef.current;
      if (!context || version !== sessionVersionRef.current) {
        resolve();
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      if (playbackAnalyserRef.current) source.connect(playbackAnalyserRef.current);
      const startAt = Math.max(context.currentTime + 0.03, playbackCursorRef.current + gap);
      source.start(startAt);
      playbackCursorRef.current = startAt + buffer.duration;
      playbackSourcesRef.current.add(source);
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        playbackSourcesRef.current.delete(source);
        resolve();
      };
      source.onended = finish;
      // Konteks yopilsa onended kelmasligi mumkin — zaxira taymer.
      window.setTimeout(finish, (startAt - context.currentTime + buffer.duration) * 1000 + 300);
    });

  // Savollar ketma-ket o'qiladi; bir vaqtning o'zida ikkita audio chalinmaydi.
  const enqueueSounds = (keys: VoiceSoundKey[], version: number) => {
    if (!keys.length) return;
    pendingSoundsRef.current += keys.length;
    playingPromptRef.current = true;
    refreshInteraction();
    promptQueueRef.current = promptQueueRef.current
      .then(async () => {
        for (let index = 0; index < keys.length; index++) {
          const key = keys[index];
          if (version !== sessionVersionRef.current || closingByUserRef.current) {
            pendingSoundsRef.current = Math.max(
              0,
              pendingSoundsRef.current - (keys.length - index),
            );
            break;
          }
          try {
            const buffer = await loadSound(key);
            await playBuffer(buffer, version, index > 0 ? 0.14 : 0);
          } catch {
            // Audio o'qilmasa, savol matni ekranga chiqadi — oqim to'xtamaydi.
            if (version === sessionVersionRef.current && !closingByUserRef.current)
              setReply(VOICE_SOUND_LABELS[key]);
          } finally {
            pendingSoundsRef.current = Math.max(0, pendingSoundsRef.current - 1);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (pendingSoundsRef.current === 0 && playingPromptRef.current) {
          playingPromptRef.current = false;
          refreshInteraction();
        }
      });
  };

  // Maydon savoli: birinchi savoldan keyin oldiga "endi" qo'shib o'qiladi.
  const askPrompt = (key: VoiceSoundKey, version: number) => {
    const withNext = promptCountRef.current > 0;
    promptCountRef.current += 1;
    setReply(VOICE_SOUND_LABELS[key]);
    enqueueSounds(promptSoundKeys(key, withNext), version);
  };

  const sendToolResponse = (socket: WebSocket, call: ToolCall, response: VoiceToolResponse) => {
    // Tool bajarilayotganda ulanish yangilangan bo'lsa, javob yangi soketga
    // yuboriladi — sessiya belgisi kontekstni saqlab qolgan.
    const live = socket.readyState === WebSocket.OPEN ? socket : socketRef.current;
    if (!live || live.readyState !== WebSocket.OPEN) return;
    const functionResponse = {
      id: call.id ?? `${call.name ?? 'tool'}-${Date.now()}`,
      name: call.name ?? 'unknown_tool',
      response: response.ok
        ? { result: response.result ?? { ok: true } }
        : { error: response.error ?? 'Amal bajarilmadi.', ...(response.result ?? {}) },
    };
    try {
      live.send(JSON.stringify({ toolResponse: { functionResponses: [functionResponse] } }));
    } catch {
      // Ulanish yopilgan — forma qiymatlari joyida, qayta ulanamiz.
      scheduleReconnect(sessionVersionRef.current);
    }
  };

  // Buyurtma oynasi to'liq ochilguncha kutiladi — keyingi savol allaqachon
  // tayyor turgan formaga tushadi.
  const waitForTarget = (
    targetFlow: 'intake' | 'handover',
    equipmentId: string | undefined,
    version: number,
  ) =>
    new Promise<boolean>((resolve) => {
      const startedAt = Date.now();
      const check = () => {
        if (version !== sessionVersionRef.current || closingByUserRef.current) {
          resolve(false);
          return;
        }
        const target = bridge?.targetRef.current;
        if (
          target &&
          target.flow === targetFlow &&
          (targetFlow !== 'handover' || target.equipmentId === equipmentId)
        ) {
          resolve(true);
          return;
        }
        if (Date.now() - startedAt >= ORDER_OPEN_TIMEOUT_MS) {
          resolve(false);
          return;
        }
        window.setTimeout(check, 120);
      };
      check();
    });

  const buildReview = () => {
    const target = bridge?.targetRef.current;
    if (!target) return;
    if (target.flow === 'handover') {
      const draft = target.getDraft() as HandoverVoiceDraft;
      setReview({
        kind: 'handover',
        orderNumber: orderInfoRef.current?.orderNumber ?? '',
        name: orderInfoRef.current?.name ?? '',
        condition: draft.repaired ? 'tuzatildi' : draft.unrepaired ? 'tuzatilmadi' : '',
        repairNote: draft.repairNote.trim(),
        returned: draft.returnedAnswered ? draft.returned : null,
        photoCount: draft.receiptIds.length,
      });
    } else {
      const draft = target.getDraft() as EquipmentInput;
      setReview({
        kind: 'intake',
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        district: target.districtName(draft.organizationDistrictId ?? null),
        organization: draft.organizationName.trim(),
        serialNumber: draft.serialNumber?.trim() ?? '',
        ownerName: draft.ownerName?.trim() ?? '',
        issue: draft.issue.trim(),
        accessories: draft.accessories ?? [],
      });
    }
    setExpanded(true);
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
    const args = call.args && typeof call.args === 'object' ? call.args : {};

    // Sof UI amallari serverga bormaydi — javob darhol qaytadi, xarajat yo'q.
    if (name === 'choose_flow') {
      const choice =
        args.flow === 'yangi_qurilma'
          ? 'yangi_qurilma'
          : args.flow === 'topshirish'
            ? 'topshirish'
            : null;
      if (!choice) {
        sendToolResponse(socket, normalizedCall, {
          ok: false,
          error: 'flow: yangi_qurilma yoki topshirish bo‘lishi kerak.',
        });
        return;
      }
      if (choice === 'yangi_qurilma') {
        flowRef.current = 'intake';
        setFlow('intake');
        onOpenModalRef.current('add');
        // Forma ro'yxatdan o'tguncha modelga javob bermaymiz — birinchi
        // savol allaqachon tayyor turgan maydonga tushadi.
        const ready = await waitForTarget('intake', undefined, version);
        if (version !== sessionVersionRef.current || !mountedRef.current) return;
        if (!ready) {
          sendToolResponse(socket, normalizedCall, {
            ok: false,
            error: 'Qabul formasi ochilmadi. Qayta urinib ko‘ring.',
          });
          return;
        }
      } else {
        flowRef.current = 'handover';
        setFlow('handover');
      }
      sendToolResponse(socket, normalizedCall, { ok: true, result: { flow: choice } });
      return;
    }
    if (name === 'ask_field') {
      const key = typeof args.field_name === 'string' ? soundKeyForField(args.field_name) : null;
      if (!key) {
        sendToolResponse(socket, normalizedCall, {
          ok: false,
          error: 'Noma’lum maydon nomi. Mavjud nomlardan foydalaning.',
        });
        return;
      }
      askPrompt(key, version);
      sendToolResponse(socket, normalizedCall, { ok: true, result: { field: args.field_name } });
      return;
    }

    const target = bridge?.targetRef.current ?? null;
    const currentFlow = flowRef.current === 'handover' ? 'handover' : 'intake';
    if (name !== 'open_order' && (!target || target.flow !== currentFlow)) {
      sendToolResponse(socket, normalizedCall, {
        ok: false,
        error:
          currentFlow === 'handover'
            ? 'Buyurtma oynasi hali ochilmadi. open_order natijasini kuting.'
            : 'Forma ochilmagan. Avval choose_flow bilan oqimni tanlang.',
      });
      return;
    }
    if (name === 'confirm_and_submit' && target?.isUploading()) {
      sendToolResponse(socket, normalizedCall, {
        ok: false,
        error: 'Rasm yuklanishi tugamaguncha kuting, keyin tasdiqlayman.',
      });
      return;
    }

    let response: VoiceToolResponse;
    try {
      response = await api<VoiceToolResponse>('/api/ai/tools', {
        method: 'POST',
        body: JSON.stringify({
          callId: normalizedCall.id,
          name,
          args,
          flow: currentFlow,
          draft: target ? target.getDraft() : {},
        }),
      });
    } catch (caught) {
      response = { ok: false, error: errorMessage(caught) };
    }

    if (version !== sessionVersionRef.current || !mountedRef.current) return;

    if (name === 'open_order') {
      const event = response.event;
      if (response.ok && event && event.type === 'order_opened') {
        orderInfoRef.current = { orderNumber: event.orderNumber, name: event.name };
        flowRef.current = 'handover';
        setFlow('handover');
        onOpenModalRef.current('equipment', event.id);
        const ready = await waitForTarget('handover', event.id, version);
        if (version !== sessionVersionRef.current || !mountedRef.current) return;
        if (!ready) {
          sendToolResponse(socket, normalizedCall, {
            ok: false,
            error: 'Buyurtma oynasi ochilmadi. Raqamni qayta so‘rab ko‘ring.',
          });
          return;
        }
      }
      sendToolResponse(socket, normalizedCall, response);
      return;
    }

    if (response.event && response.event.type === 'field_filled')
      target?.applyEvent(response.event);
    // Muassasa ro'yxati bo'sh yoki tanlov muvaffaqiyatsiz — tayyor audio xabari.
    const organizations = response.result?.tashkilotlar;
    if (
      (name === 'get_tashkilotlar' &&
        response.ok &&
        Array.isArray(organizations) &&
        organizations.length === 0) ||
      (name === 'select_option' && args.field_name === 'tashkilot' && !response.ok)
    )
      enqueueSounds(['organizationMissing'], version);

    if (response.result?.requiresConfirmation === true) {
      buildReview();
      enqueueSounds(['done'], version);
    } else if (name === 'confirm_and_submit' && !response.ok && response.error)
      setError(response.error);
    sendToolResponse(socket, normalizedCall, response);
  };

  // Bitta kadr: shovqin filtri va gap chegarasi. Worklet ham, zaxira
  // ScriptProcessor ham shu funksiyani chaqiradi — xatti-harakat bir xil.
  const consumeFrame = (rms: number, pcm: Uint8Array, version: number) => {
    const socket = socketRef.current;
    if (
      version !== sessionVersionRef.current ||
      !socket ||
      socket.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount > 1_000_000
    )
      return;
    inputLevelRef.current = Math.min(1, rms * 5);
    // Darvoza yopiq: AI ishlayapti yoki savol o'qilyapti — hech narsa yuborilmaydi.
    if (!micGateOpenRef.current) return;
    const latch = speechLatchRef.current;
    const sendFrame = (frame: Uint8Array) => {
      try {
        socket.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                data: toBase64(frame),
                mimeType: `audio/pcm;rate=${TARGET_SAMPLE_RATE}`,
              },
            },
          }),
        );
      } catch {
        // Ulanish yopildi — qayta ulanish o'zi hal qiladi, sessiya o'lmaydi.
        scheduleReconnect(version);
      }
    };
    if (!latch.inSpeech) {
      // Qisqa shovqin o'tib ketmasligi uchun: kuchli bir kadr yoki
      // ketma-ket ikki o'rtacha kadr kerak. Zaxira gap boshini saqlaydi.
      const strong = rms >= SPEECH_RMS_STRONG;
      latch.weakRun = rms >= SPEECH_RMS_WEAK ? latch.weakRun + 1 : 0;
      latch.preroll.push(pcm);
      if (latch.preroll.length > PREROLL_FRAMES) latch.preroll.shift();
      if (strong || latch.weakRun >= 2) {
        latch.inSpeech = true;
        for (const frame of latch.preroll) sendFrame(frame);
        latch.preroll = [];
      }
      return;
    }
    sendFrame(pcm);
    latch.silenceRun = rms < SPEECH_RMS_WEAK ? latch.silenceRun + 1 : 0;
    if (latch.silenceRun >= SILENCE_FRAMES) {
      // Foydalanuvchi gapini tugatdi: javob kutilmoqda, mikrofon o'chadi.
      latch.inSpeech = false;
      latch.silenceRun = 0;
      latch.weakRun = 0;
      awaitingModelRef.current = true;
      refreshInteraction();
      if (awaitModelTimerRef.current !== null) window.clearTimeout(awaitModelTimerRef.current);
      awaitModelTimerRef.current = window.setTimeout(() => {
        awaitModelTimerRef.current = null;
        if (version !== sessionVersionRef.current) return;
        // Model javob bermasa (shovqin rad etilgan) mikrofon qayta ochiladi.
        awaitingModelRef.current = false;
        refreshInteraction();
      }, AWAIT_MODEL_TIMEOUT_MS);
    }
  };

  const beginCapture = async (version: number) => {
    if (captureStartedRef.current || !streamRef.current || !contextRef.current) return;
    const context = contextRef.current;
    try {
      const source = context.createMediaStreamSource(streamRef.current);
      const mute = context.createGain();
      mute.gain.value = 0;
      inputSourceRef.current = source;
      muteRef.current = mute;

      // Asosiy yo'l: kadr hisobi audio oqimida, asosiy oqim band bo'lsa ham
      // ovoz uzilmaydi. Modul oddiy fayl — CSP nonce talab qilmaydi.
      let attached = false;
      if (typeof context.audioWorklet?.addModule === 'function') {
        try {
          await context.audioWorklet.addModule(CAPTURE_WORKLET_URL);
          if (version !== sessionVersionRef.current || contextRef.current !== context) {
            source.disconnect();
            return;
          }
          const worklet = new AudioWorkletNode(context, 'voice-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          worklet.port.onmessage = (event: MessageEvent<{ rms: number; pcm: ArrayBuffer }>) => {
            consumeFrame(event.data.rms, new Uint8Array(event.data.pcm), version);
          };
          source.connect(worklet);
          worklet.connect(mute);
          workletRef.current = worklet;
          attached = true;
        } catch {
          // Worklet yuklanmasa eski usulga o'tamiz — ovoz baribir ishlaydi.
        }
      }
      if (!attached) {
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let index = 0; index < input.length; index++) sum += (input[index] ?? 0) ** 2;
          const rms = Math.sqrt(sum / input.length);
          consumeFrame(rms, resampleToPcm16(input, context.sampleRate), version);
        };
        source.connect(processor);
        processor.connect(mute);
        processorRef.current = processor;
      }
      mute.connect(context.destination);
      if (version !== sessionVersionRef.current) return;
      captureStartedRef.current = true;
      startingRef.current = false;
      refreshInteraction();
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
    // Google yangi belgi berganida saqlab qo'yiladi — uzilishda shu bilan
    // qayta ulanadi. Faqat resumable belgi ishonchli.
    const resumption = message.sessionResumptionUpdate;
    if (resumption?.resumable && typeof resumption.newHandle === 'string' && resumption.newHandle)
      resumeHandleRef.current = resumption.newHandle;

    // Server ulanishni yopishidan oldin ogohlantiradi. Kutmasdan, o'zimiz
    // qayta ulanamiz — foydalanuvchi uzilishni sezmaydi.
    if (message.goAway) {
      scheduleReconnect(version, true);
      return;
    }

    if (message.setupComplete) {
      if (setupTimeoutRef.current !== null) window.clearTimeout(setupTimeoutRef.current);
      setupTimeoutRef.current = null;
      if (version === sessionVersionRef.current) {
        reconnectAttemptsRef.current = 0;
        reconnectingRef.current = false;
        // Faollashtirish savoli faqat birinchi ulanishda beriladi; qayta
        // ulanishda oqim joyidan davom etadi.
        if (!captureStartedRef.current) askPrompt('activation', version);
        void beginCapture(version);
        // Mikrofon grafigi qayta ulanishda saqlanadi — holatni yangilab,
        // darvozani ochamiz, aks holda status 'connecting' da qolib ketadi.
        refreshInteraction();
      }
      return;
    }

    const content = message.serverContent;
    if (content && typeof content === 'object') {
      const heardText = content.interimInputTranscription?.text ?? content.inputTranscription?.text;
      if (typeof heardText === 'string' && heardText.trim()) setHeard(heardText.trim().slice(-320));
      if (content.modelTurn) {
        modelTurnActiveRef.current = true;
        awaitingModelRef.current = false;
        if (awaitModelTimerRef.current !== null) {
          window.clearTimeout(awaitModelTimerRef.current);
          awaitModelTimerRef.current = null;
        }
        refreshInteraction();
        // Model faqat matn qaytaradi; audio qismlar endi kelmaydi.
        const parts = content.modelTurn.parts;
        if (Array.isArray(parts)) {
          const text = parts
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .join(' ')
            .trim();
          if (text) setReply(text.slice(-320));
        }
      }
      if (content.turnComplete) {
        modelTurnActiveRef.current = false;
        awaitingModelRef.current = false;
        if (awaitModelTimerRef.current !== null) {
          window.clearTimeout(awaitModelTimerRef.current);
          awaitModelTimerRef.current = null;
        }
        refreshInteraction();
      }
    }

    const calls = message.toolCall?.functionCalls;
    if (Array.isArray(calls)) {
      // Tool sikli ham model turnining bir qismi: javob yuborilgach model
      // davom etadi, shuning uchun turnComplete gacha mikrofon yopiq turadi.
      modelTurnActiveRef.current = true;
      awaitingModelRef.current = false;
      if (awaitModelTimerRef.current !== null) {
        window.clearTimeout(awaitModelTimerRef.current);
        awaitModelTimerRef.current = null;
      }
      refreshInteraction();
      for (const call of calls as ToolCall[]) {
        if (version !== sessionVersionRef.current || socket.readyState !== WebSocket.OPEN) return;
        pendingWorkRef.current += 1;
        refreshInteraction();
        try {
          await runTool(socket, call, version);
        } finally {
          pendingWorkRef.current = Math.max(0, pendingWorkRef.current - 1);
          refreshInteraction();
        }
      }
    }
  };

  // Ulanishni ochish va kuzatish. Birinchi ulanish ham, qayta ulanish ham
  // shu yerdan o'tadi.
  const openSocket = (config: LiveSessionConfiguration, version: number, resumeHandle = '') => {
    const socket = new WebSocket(socketUrl(config, resumeHandle));
    socket.binaryType = 'arraybuffer';
    socketRef.current = socket;
    setupTimeoutRef.current = window.setTimeout(() => {
      setupTimeoutRef.current = null;
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      // Setup kelmadi: bir necha marta qayta urinib, keyin xato ko'rsatiladi.
      scheduleReconnect(version);
    }, 20_000);

    socket.onopen = () => {
      if (version !== sessionVersionRef.current) return;
      try {
        if (config.transport === 'token') {
          const setup = resumeHandle
            ? {
                setup: {
                  ...config.setup.setup,
                  sessionResumption: { handle: resumeHandle },
                },
              }
            : config.setup;
          socket.send(JSON.stringify(setup));
        }
      } catch {
        scheduleReconnect(version);
      }
    };
    let incomingMessages = Promise.resolve();
    socket.onmessage = (event) => {
      incomingMessages = incomingMessages
        .then(async () => {
          if (version !== sessionVersionRef.current || socketRef.current !== socket) return;
          const text = await websocketMessageText(event.data);
          if (text === null) return;
          let message: Record<string, any>;
          try {
            message = JSON.parse(text);
          } catch {
            return;
          }
          await handleServerMessage(socket, message, version, config);
        })
        .catch(() => {
          if (version !== sessionVersionRef.current || closingByUserRef.current) return;
          scheduleReconnect(version);
        });
    };
    socket.onerror = () => {
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      scheduleReconnect(version);
    };
    socket.onclose = () => {
      if (version !== sessionVersionRef.current || closingByUserRef.current) return;
      if (socketRef.current !== socket) return;
      scheduleReconnect(version);
    };
  };

  const startSession = async () => {
    if (startingRef.current) return;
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
    statusRef.current = 'connecting';
    setFlow('activation');
    flowRef.current = 'activation';
    orderInfoRef.current = null;
    promptCountRef.current = 0;
    resumeHandleRef.current = '';
    reconnectAttemptsRef.current = 0;
    configRef.current = null;
    resetInteraction();
    const version = ++sessionVersionRef.current;

    if (!navigator.mediaDevices?.getUserMedia) {
      failSession(t('voiceUnsupported'));
      return;
    }

    // Create/resume audio during the click gesture so mobile Safari can play prompts.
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
      prefetchSounds();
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
    // Sessiya ochilishi bilan mikrofon o'chiq turadi — faollashtirish
    // savoli o'qilib bo'lgachgina ochiladi.
    for (const track of stream.getAudioTracks()) track.enabled = false;

    try {
      const config = await api<LiveSessionConfiguration>('/api/ai/live/session', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (version !== sessionVersionRef.current || !mountedRef.current) return;
      configRef.current = config;
      openSocket(config, version);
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
    const target = bridge?.targetRef.current;
    if (!review || !target || confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    let saved = false;
    try {
      saved = await target.confirm();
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
    configRef.current = null;
    clearTimeouts();
    resetInteraction();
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
          : status === 'processing'
            ? t('voiceProcessing')
            : t('voiceAssistantHint');
  const Indicator =
    status === 'listening'
      ? Radio
      : status === 'speaking'
        ? Volume2
        : status === 'processing'
          ? LoaderCircle
          : status === 'connecting'
            ? Radio
            : Mic;
  const micOpen = status === 'listening';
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
  const micBadge = active && (
    <span
      className={`voice-assistant-mic${micOpen ? ' is-on' : ' is-off'}`}
      title={t(micOpen ? 'voiceMicOn' : 'voiceMicOff')}
      aria-label={t(micOpen ? 'voiceMicOn' : 'voiceMicOff')}
      role="img"
    >
      {micOpen ? <Mic size={13} aria-hidden="true" /> : <MicOff size={13} aria-hidden="true" />}
    </span>
  );
  const flowChip = active && flow !== 'activation' && (
    <span className="voice-assistant-flow">
      {t(flow === 'intake' ? 'voiceFlowIntake' : 'voiceFlowHandover')}
    </span>
  );
  const reviewCard = review && (
    <div className="voice-assistant-review">
      <div className="voice-assistant-review-heading">
        <strong>
          {t(review.kind === 'intake' ? 'voiceReadyTitle' : 'voiceHandoverReadyTitle')}
        </strong>
        <span>{t(review.kind === 'intake' ? 'voiceReadyHint' : 'voiceHandoverReadyHint')}</span>
      </div>
      {review.kind === 'intake' ? (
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
      ) : (
        <dl className="voice-assistant-review-grid">
          <div>
            <dt>{t('voiceOrderNumber')}</dt>
            <dd>#{review.orderNumber || '—'}</dd>
          </div>
          <div>
            <dt>{t('equipmentName')}</dt>
            <dd>{review.name || '—'}</dd>
          </div>
          <div>
            <dt>{t('voiceCondition')}</dt>
            <dd>
              {review.condition
                ? t(
                    review.condition === 'tuzatildi'
                      ? 'voiceConditionFixed'
                      : 'voiceConditionUnfixed',
                  )
                : '—'}
            </dd>
          </div>
          <div>
            <dt>{t('voiceReturnedLabel')}</dt>
            <dd>
              {review.returned === null
                ? t('voiceNotAnswered')
                : t(review.returned ? 'voiceYes' : 'voiceNo')}
            </dd>
          </div>
          {review.repairNote && (
            <div className="span-2">
              <dt>{t('repairNote')}</dt>
              <dd>{review.repairNote}</dd>
            </div>
          )}
          <div className="span-2">
            <dt>{t('handoverPhoto')}</dt>
            <dd>{review.photoCount > 0 ? `${review.photoCount} ${t('voicePhotos')}` : '—'}</dd>
          </div>
        </dl>
      )}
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
              <Indicator
                size={18}
                aria-hidden="true"
                className={status === 'processing' ? 'spin' : undefined}
              />
            </span>
            <div className="voice-assistant-copy">
              <strong>{t('voiceAssistantTitle')}</strong>
              <span aria-live="polite">{statusText}</span>
              {flowChip}
            </div>
            {wave}
            {micBadge}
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
            {reviewCard}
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
                <Indicator
                  size={16}
                  aria-hidden="true"
                  className={status === 'processing' ? 'spin' : undefined}
                />
              </span>
              {wave}
              <span className="voice-assistant-pill-status" aria-live="polite">
                {statusText}
              </span>
              {micBadge}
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
            <button type="button" className="voice-assistant-start" onClick={toggle}>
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
