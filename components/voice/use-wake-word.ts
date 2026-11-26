'use client';
import { useEffect, useRef } from 'react';
import { normalizeSearch } from '@/lib/search-normalize';

interface SpeechResultItem {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResultItem> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionConstructor = new () => SpeechRecognitionLike;

function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const WAKE = ['ustaxona', 'usta xona', 'asta xona'];

/** Low-cost wake word: browser speech recognition stays local to the page, so
 * Gemini only receives a short typed turn after the name is spoken. */
export function useWakeWord({
  enabled,
  paused,
  onWake,
}: {
  enabled: boolean;
  paused: boolean;
  onWake: (heard: string) => void;
}) {
  const callbackRef = useRef(onWake);
  callbackRef.current = onWake;

  useEffect(() => {
    if (!enabled || paused) return;
    const Constructor = getRecognitionConstructor();
    if (!Constructor) return;
    const recognition = new Constructor();
    recognition.lang = 'uz-UZ';
    recognition.continuous = true;
    recognition.interimResults = false;
    let lastWake = 0;
    recognition.onresult = (event) => {
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index];
        if (!result?.isFinal) continue;
        const heard = result[0].transcript.trim();
        const normalized = normalizeSearch(heard);
        const mentioned = WAKE.some((word) => normalized.includes(normalizeSearch(word)));
        if (mentioned && Date.now() - lastWake > 4000) {
          lastWake = Date.now();
          callbackRef.current(heard);
        }
      }
    };
    recognition.onerror = () => {};
    recognition.onend = () => {};
    try {
      recognition.start();
    } catch {
      return;
    }
    return () => {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {}
    };
  }, [enabled, paused]);
}
