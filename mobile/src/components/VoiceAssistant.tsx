import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ensureTinyAsrModelPath, type OnDeviceAsrEngine } from '../asr';
import { streamVoiceFill } from '../fillClient';
import { theme } from '../theme';
import type { VoiceFillStreamEvent, VoiceToolEvent } from '../voiceFill';

type Status = 'idle' | 'permission' | 'loading' | 'recording' | 'processing';

const PARTIAL_DEBOUNCE_MS = 700;

/**
 * Mobile twin of the web `EquipmentVoiceAssistant`: same card, hold button
 * and live transcript. Hold the button and speak Uzbek — transcription runs
 * on-device (TinyASR; weights download once on first use, nothing is
 * bundled), only the transcript text streams to `/api/ai/fill`, and fields
 * fill live via `onToolEvent`. Every failure ends in a short visible
 * message; manual entry always remains available.
 */
export function VoiceAssistant({
  disabled,
  engine,
  selectedDistrictId,
  onToolEvent,
}: {
  disabled: boolean;
  engine: OnDeviceAsrEngine;
  selectedDistrictId: string | null;
  onToolEvent: (event: VoiceToolEvent) => void;
}) {
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [liveText, setLiveText] = useState('');

  const holdRef = useRef<{ started: number } | null>(null);
  const fillRef = useRef<{ cancel: () => void } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentRef = useRef('');
  const appliedRef = useRef(0);
  const needsReviewRef = useRef(false);
  const runRef = useRef(0);
  const loadedRef = useRef(false);

  const notify = (text: string, isError = false) => {
    setMessage(text);
    setFailed(isError);
  };

  useEffect(
    () => () => {
      runRef.current++;
      fillRef.current?.cancel();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      void engine.cancel().catch(() => {});
    },
    [engine],
  );

  useEffect(() => {
    if (disabled && holdRef.current) cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  function applyEvent(event: Extract<VoiceFillStreamEvent, { type: 'fields' }>) {
    // District first (it scopes the institution), same ordering as web.
    const ordered = [
      ...event.events.filter((item) => item.field === 'tuman'),
      ...event.events.filter((item) => item.field !== 'tuman'),
    ];
    for (const item of ordered) {
      onToolEvent(item);
      appliedRef.current++;
    }
    if (event.needsReview) needsReviewRef.current = true;
  }

  async function sendFill(transcript: string, partial: boolean, run: number): Promise<void> {
    const text = transcript.trim();
    if (!text || text === lastSentRef.current) return;
    lastSentRef.current = text;
    fillRef.current?.cancel();
    const handle = streamVoiceFill(
      { transcript: text, partial, selectedDistrictId },
      (event) => {
        if (runRef.current !== run) return;
        if (event.type === 'fields') applyEvent(event);
      },
    );
    fillRef.current = handle;
    try {
      await handle.done;
    } catch (error) {
      if (runRef.current !== run) return;
      notify(error instanceof Error ? error.message : 'AI javob bermadi.', true);
    }
  }

  function schedulePartial(text: string, run: number) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (text.trim().split(/\s+/).filter(Boolean).length < 2) return;
    debounceRef.current = setTimeout(() => {
      void sendFill(text, true, run);
    }, PARTIAL_DEBOUNCE_MS);
  }

  function cancel() {
    runRef.current++;
    holdRef.current = null;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    fillRef.current?.cancel();
    fillRef.current = null;
    void engine.cancel().catch(() => {});
    setLiveText('');
    lastSentRef.current = '';
    setStatus('idle');
  }

  async function start() {
    if (disabled || holdRef.current) return;
    const run = ++runRef.current;
    holdRef.current = { started: Date.now() };
    appliedRef.current = 0;
    needsReviewRef.current = false;
    lastSentRef.current = '';
    setLiveText('');
    notify('');
    setStatus('loading');
    try {
      if (!loadedRef.current) {
        const modelPath = await ensureTinyAsrModelPath((fraction) => {
          if (runRef.current === run) {
            notify(`Yuklanmoqda… ${Math.round(fraction * 100)}%`);
          }
        });
        await engine.load(modelPath);
        loadedRef.current = true;
      }
      if (runRef.current !== run || !holdRef.current) return;
      setStatus('recording');
      await engine.start({
        onPartial: (text) => {
          if (runRef.current !== run) return;
          setLiveText(text);
          schedulePartial(text, run);
        },
        onError: (detail) => {
          if (runRef.current === run) notify(detail, true);
        },
      });
    } catch (error) {
      if (runRef.current !== run) return;
      holdRef.current = null;
      setStatus('idle');
      const detail = error instanceof Error ? error.message : '';
      notify(
        detail.includes('MODEL_DOWNLOAD_FAILED')
          ? 'Ovoz modeli yuklanmadi. Internetga ulanib qayta urining.'
          : detail.includes('PERMISSION_DENIED')
            ? 'Mikrofon ruxsati berilmadi.'
            : detail.includes('TINYASR')
              ? 'Bu qurilmada ovoz ishlamaydi. Qo‘lda kiriting.'
              : 'Mikrofon ishlamadi. Qo‘lda kiriting.',
        true,
      );
    }
  }

  async function release() {
    const hold = holdRef.current;
    if (!hold) return;
    const run = runRef.current;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const heldMs = Date.now() - hold.started;
    setStatus('processing');
    let finalText = '';
    try {
      finalText = (await engine.stop()).trim();
    } catch {
      finalText = liveText.trim();
    }
    if (runRef.current !== run || !holdRef.current) return;
    holdRef.current = null;
    if (heldMs < 300 || !finalText) {
      setStatus('idle');
      setLiveText('');
      notify('Yozuv juda qisqa.', true);
      return;
    }
    await sendFill(finalText, false, run);
    if (runRef.current !== run) return;
    setStatus('idle');
    notify(
      needsReviewRef.current
        ? 'Ba’zi maydonlarni tekshiring.'
        : appliedRef.current
          ? 'Maydonlar to‘ldirildi.'
          : 'Yozuvdan qurilma topilmadi.',
      needsReviewRef.current,
    );
  }

  const recording = status === 'recording' || status === 'loading';
  const statusLine =
    status === 'loading'
      ? message || 'Yuklanmoqda…'
      : status === 'recording'
        ? 'Yozilmoqda…'
        : status === 'processing'
          ? 'To‘ldirilmoqda…'
          : message;

  return (
    <View style={styles.card} accessibilityLabel="Ovozli yordamchi">
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mikrofonni bosib turing"
          disabled={disabled || status === 'processing'}
          onPressIn={() => void start()}
          onPressOut={() => void release()}
          style={({ pressed }) => [
            styles.holdButton,
            recording && styles.holdButtonRecording,
            pressed && styles.holdButtonPressed,
          ]}
        >
          {status === 'processing' || status === 'loading' ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={styles.holdIcon}>🎤</Text>
          )}
          <Text style={styles.holdLabel}>Mikrofonni bosib turing</Text>
        </Pressable>
        {(recording || status === 'processing') && (
          <Pressable accessibilityRole="button" style={styles.cancelButton} onPress={cancel}>
            <Text style={styles.cancelLabel}>Bekor qilish</Text>
          </Pressable>
        )}
      </View>
      {liveText && recording ? (
        <View style={styles.liveBox}>
          <Text style={styles.liveText}>
            <Text style={styles.liveLabel}>Jonli yozuv:</Text> {liveText}
          </Text>
        </View>
      ) : null}
      {!!statusLine && (
        <Text style={[styles.status, failed && status === 'idle' && styles.statusError]} role="status">
          {statusLine}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: theme.spacing.cardPadding,
    marginBottom: theme.spacing.sectionGap,
    borderWidth: 1,
    borderColor: theme.colors.voiceCardBorder,
    borderRadius: theme.radii.card,
    backgroundColor: theme.colors.voiceCardBg,
  },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  holdButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: theme.sizes.holdButtonMinHeight,
    borderRadius: theme.radii.button,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: theme.colors.holdButton,
  },
  holdButtonRecording: { backgroundColor: theme.colors.holdButtonRecording },
  holdButtonPressed: { opacity: 0.85 },
  holdIcon: { fontSize: 16 },
  holdLabel: { color: '#fff', fontWeight: '700', fontSize: 14 },
  cancelButton: {
    justifyContent: 'center',
    minHeight: theme.sizes.holdButtonMinHeight,
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#a4b69e',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  cancelLabel: { fontWeight: '700', fontSize: 14, color: theme.colors.ink },
  liveBox: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.colors.voiceLiveBorder,
    borderRadius: theme.radii.liveTranscript,
    backgroundColor: '#fff',
  },
  liveText: { fontSize: 14, color: '#3d5a34' },
  liveLabel: { fontWeight: '700', color: '#5f7c47' },
  status: { marginTop: 7, fontSize: 14, color: theme.colors.ink },
  statusError: { color: theme.colors.error },
});
