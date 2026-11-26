'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSWRConfig } from 'swr';
import { AlertCircle, CheckCircle2, LoaderCircle, Mic, MicOff, Move, X } from 'lucide-react';
import { VOICE_API_PATH, VOICE_MAX_AUDIO_BYTES, type VoiceCommandResponse } from '@/lib/voice-assistant';
import { api, errorMessage } from '@/lib/client/api';
import { useLocationParams } from '@/lib/client/navigation';
import { currentVoiceDraft, queueVoiceDraft } from '@/lib/client/voice-draft';
import { readLocal, writeLocal } from '@/lib/client/storage';
import { useI18n, useToast } from './providers';

type Phase = 'idle' | 'requesting' | 'recording' | 'sending';
type Point = { x: number; y: number };
type BubbleResult = { reply: string; transcript: string; ok: boolean };

const POSITION_KEY = 'usta:voice-bubble-position';
const BUBBLE_SIZE = 60;
const EDGE = 12;

function clampPosition(point: Point): Point {
  if (typeof window === 'undefined') return point;
  return {
    x: Math.min(Math.max(EDGE, point.x), Math.max(EDGE, window.innerWidth - BUBBLE_SIZE - EDGE)),
    y: Math.min(Math.max(EDGE, point.y), Math.max(EDGE, window.innerHeight - BUBBLE_SIZE - EDGE)),
  };
}

function defaultPosition(): Point {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  // On phones, start below the top bar instead of over the bottom-sheet form.
  if (window.innerWidth <= 760)
    return clampPosition({ x: window.innerWidth - BUBBLE_SIZE - 16, y: 86 });
  return clampPosition({
    x: window.innerWidth - BUBBLE_SIZE - 24,
    y: window.innerHeight - BUBBLE_SIZE - 104,
  });
}

/** Base64 without btoa's per-call string-length limit. */
function encodeAudio(bytes: Uint8Array) {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  return btoa(binary);
}

function recorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const type of [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ])
    if (MediaRecorder.isTypeSupported?.(type)) return type;
  return '';
}

/**
 * Always-visible push-to-talk assistant. Hold (mouse, touch, pen, Space or
 * Enter) to record; release to transcribe, fill the open form or apply a status
 * change. The bubble can be dragged anywhere and never blocks a modal.
 */
export function VoiceAssistantBubble({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState<Point>(defaultPosition);
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<BubbleResult | null>(null);
  const [level, setLevel] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const frameRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const sendOnStopRef = useRef(false);
  const heldRef = useRef(false);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number; moved: boolean } | null>(
    null,
  );
  const busyRef = useRef(false);
  const positionRef = useRef(position);
  positionRef.current = position;
  const modal = useLocationParams().get('modal');
  const modalOpen = Boolean(modal && modal !== 'menu');
  const wasModalOpenRef = useRef(false);
  const positionBeforeModalRef = useRef<Point | null>(null);

  useEffect(() => {
    setMounted(true);
    const stored = readLocal(POSITION_KEY) ?? '';
    if (stored) {
      const [x, y] = stored.split(',').map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) setPosition(clampPosition({ x, y }));
    }
    const resize = () => setPosition((current) => clampPosition(current));
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      void audioContextRef.current?.close().catch(() => {});
    };
  }, []);

  const persist = useCallback((next: Point) => {
    positionRef.current = next;
    setPosition(next);
    writeLocal(POSITION_KEY, `${Math.round(next.x)},${Math.round(next.y)}`);
  }, []);

  // A dialog must never be covered by the bubble. Park it in the top-left
  // corner while any modal is open, then return it to the user's spot.
  const dockForModal = useCallback(() => {
    if (!wasModalOpenRef.current) {
      positionBeforeModalRef.current = positionRef.current;
      wasModalOpenRef.current = true;
    }
    const docked = clampPosition({ x: EDGE, y: EDGE });
    positionRef.current = docked;
    setPosition(docked);
    setResult(null);
  }, []);

  useEffect(() => {
    if (modalOpen) {
      if (!wasModalOpenRef.current) dockForModal();
    } else if (wasModalOpenRef.current) {
      const restore = positionBeforeModalRef.current;
      if (restore) {
        positionRef.current = restore;
        setPosition(restore);
      }
      positionBeforeModalRef.current = null;
      wasModalOpenRef.current = false;
    }
  }, [modalOpen, dockForModal]);

  const stopMeter = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    analyserRef.current = null;
    setLevel(0);
    void audioContextRef.current?.close().catch(() => {});
    audioContextRef.current = null;
  }, []);

  const startMeter = useCallback(async (stream: MediaStream) => {
    try {
      const AudioCtor =
        window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      const context = new AudioCtor();
      await context.resume();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      audioContextRef.current = context;
      analyserRef.current = analyser;
      const sample = () => {
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const average = data.reduce((sum, value) => sum + value, 0) / data.length / 255;
        setLevel(Math.min(1, average * 3));
        frameRef.current = requestAnimationFrame(sample);
      };
      sample();
    } catch {
      // Metering is cosmetic; recording itself must still work.
    }
  }, []);

  const stopRecording = useCallback((send: boolean) => {
    sendOnStopRef.current = send;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
      return;
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    stopMeter();
    setPhase('idle');
  }, [stopMeter]);

  const startRecording = useCallback(async () => {
    if (!enabled || busyRef.current || recorderRef.current) return;
    heldRef.current = true;
    setResult(null);
    setPhase('requesting');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      heldRef.current = false;
      setPhase('idle');
      toast(t('voiceUnsupported'), true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (!heldRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        setPhase('idle');
        return;
      }
      const mimeType = recorderMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const shouldSend = sendOnStopRef.current;
        const duration = Date.now() - startedAtRef.current;
        const chunks = chunksRef.current;
        chunksRef.current = [];
        recorderRef.current = null;
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        stopMeter();
        heldRef.current = false;
        if (!shouldSend || duration < 300 || !chunks.length) {
          setPhase('idle');
          return;
        }
        void submit(chunks, recorder.mimeType || mimeType || 'audio/webm');
      };
      recorderRef.current = recorder;
      streamRef.current = stream;
      startedAtRef.current = Date.now();
      recorder.start(200);
      void startMeter(stream);
      setPhase('recording');
    } catch (error) {
      heldRef.current = false;
      setPhase('idle');
      const denied = (error as { name?: string })?.name === 'NotAllowedError';
      toast(denied ? t('voicePermissionDenied') : t('voiceNoMicrophone'), true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, startMeter, stopMeter, toast, t]);

  const submit = useCallback(
    async (chunks: Blob[], mimeType: string) => {
      if (busyRef.current) return;
      const blob = new Blob(chunks, { type: mimeType });
      if (!blob.size || blob.size > VOICE_MAX_AUDIO_BYTES) {
        setPhase('idle');
        toast(t('voiceTooLarge'), true);
        return;
      }
      busyRef.current = true;
      setPhase('sending');
      try {
        const response = await api<VoiceCommandResponse>(VOICE_API_PATH, {
          method: 'POST',
          body: JSON.stringify({
            audio: encodeAudio(new Uint8Array(await blob.arrayBuffer())),
            mimeType: blob.type,
            screen: window.location.search,
            draft: currentVoiceDraft(),
          }),
        });
        setResult({ reply: response.reply, transcript: response.transcript, ok: response.ok });
        if (modalOpen) toast(response.reply, !response.ok);
        if (response.type === 'form' && response.formDraft) {
          queueVoiceDraft(response.formDraft);
          // The shell owns modal routing; dispatching also works while AppModals
          // is still being loaded dynamically after a cold start.
          dockForModal();
          window.dispatchEvent(new Event('xolt:voice-open-add'));
          return;
        }
        if (response.type === 'status' || response.type === 'query') {
          void mutate(() => true).catch(() => {});
          window.dispatchEvent(new Event('xolt:voice-data-changed'));
        }
        if (!response.ok) toast(response.reply || errorMessage(response), true);
      } catch (error) {
        const message = errorMessage(error);
        setResult({ reply: message, transcript: '', ok: false });
        toast(message, true);
      } finally {
        busyRef.current = false;
        setPhase('idle');
      }
    },
    [dockForModal, modalOpen, mutate, toast, t],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || phase === 'sending' || phase === 'requesting') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      moved: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {}
    void startRecording();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = clampPosition({
      x: event.clientX - drag.offsetX,
      y: event.clientY - drag.offsetY,
    });
    if (
      Math.abs(next.x - positionRef.current.x) + Math.abs(next.y - positionRef.current.y) > 3
    )
      drag.moved = true;
    positionRef.current = next;
    setPosition(next);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (dragRef.current.moved) {
      persist(positionRef.current);
      heldRef.current = false;
      if (recorderRef.current) stopRecording(false);
    } else {
      heldRef.current = false;
      if (recorderRef.current) stopRecording(true);
      else setPhase('idle');
    }
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {}
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    heldRef.current = false;
    if (recorderRef.current) stopRecording(false);
    else setPhase('idle');
  };

  if (!enabled || !mounted) return null;
  const active = phase === 'recording' || phase === 'requesting' || phase === 'sending';
  const popoverLeft = Math.min(
    Math.max(EDGE, position.x - 238),
    Math.max(EDGE, window.innerWidth - 320),
  );
  const popoverTop =
    position.y > 250 ? position.y - 12 : Math.min(window.innerHeight - 170, position.y + BUBBLE_SIZE + 8);

  return createPortal(
    <>
      <button
        type="button"
        className={`ai-bubble ai-bubble-${phase}${active ? ' is-active' : ''}${modalOpen ? ' is-docked' : ''}`}
        style={{ left: position.x, top: position.y }}
        aria-label={
          phase === 'recording'
            ? t('voiceBubbleRelease')
            : phase === 'sending'
              ? t('voiceThinking')
              : t('voiceBubbleHint')
        }
        title={t('voiceBubbleHint')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.code !== 'Space' && event.code !== 'Enter') return;
          event.preventDefault();
          if (!event.repeat && phase === 'idle') void startRecording();
        }}
        onKeyUp={(event) => {
          if (event.code !== 'Space' && event.code !== 'Enter') return;
          event.preventDefault();
          heldRef.current = false;
          if (recorderRef.current) stopRecording(true);
        }}
      >
        {phase === 'sending' ? (
          <LoaderCircle size={24} className="spin" />
        ) : phase === 'recording' ? (
          <MicOff size={24} />
        ) : (
          <Mic size={24} />
        )}
        {phase === 'recording' && (
          <span className="ai-bubble-pulse" style={{ transform: `scale(${1 + level * 0.5})` }} />
        )}
        <span className="ai-bubble-drag" aria-hidden="true">
          <Move size={11} />
        </span>
      </button>
      {result && !modalOpen && (
        <div
          className="ai-bubble-card"
          style={{ left: popoverLeft, top: popoverTop }}
          role="status"
          aria-live="polite"
        >
          <div className="ai-bubble-card-head">
            <strong>
              {result.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              {t('voiceAssistantTitle')}
            </strong>
            <button
              type="button"
              className="icon-button"
              onClick={() => setResult(null)}
              aria-label={t('close')}
            >
              <X size={14} />
            </button>
          </div>
          {result.transcript && <p className="ai-bubble-transcript">{result.transcript}</p>}
          <p className="ai-bubble-reply">{result.reply}</p>
          <div className="ai-bubble-card-foot">{t('voiceBubbleHint')}</div>
        </div>
      )}
    </>,
    document.body,
  );
}
