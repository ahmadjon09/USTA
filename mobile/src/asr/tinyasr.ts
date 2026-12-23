import { PermissionsAndroid, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { requireNativeModule, type EventSubscription } from 'expo-modules-core';
import type { AsrCallbacks, OnDeviceAsrEngine } from './types';
import { mergeTranscript } from '../voiceFill';

/**
 * TinyASR (pure C99) native module — the primary engine.
 *
 * The native side (`modules/usta-tinyasr`) captures 16 kHz mono PCM with
 * AudioRecord, feeds 320–640 ms chunks to the C engine (built with the NDK
 * from the inspirebek/tinyasr-uz-c99 sources fetched by
 * `scripts/fetch-asr-assets.sh` in CI), and emits partial/final *text* only:
 * raw audio never crosses the JS bridge, keeping bridge traffic tiny and
 * avoiding base64 overhead. Engine RAM is ~7 MB, so it stays smooth on
 * 2–4 GB budget phones; VAD pause-cutting and a bounded chunk queue (oldest
 * dropped under backpressure) are handled natively.
 *
 * Native API: loadModel(path), start(), stop() → final text, unload(),
 * events onPartial {text}, onFinal {text}, onError {code, message}.
 */

interface TinyAsrNative {
  loadModel(path: string): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<string>;
  unload(): Promise<void>;
  addListener(
    event: 'onPartial' | 'onFinal' | 'onError',
    listener: (event: { text?: string; code?: string; message?: string }) => void,
  ): EventSubscription;
}

function loadNativeModule(): TinyAsrNative | null {
  try {
    return requireNativeModule<TinyAsrNative>('UstaTinyAsr');
  } catch {
    return null;
  }
}

export class TinyAsrEngine implements OnDeviceAsrEngine {
  readonly name = 'tinyasr';
  private native: TinyAsrNative | null = null;
  private subscriptions: EventSubscription[] = [];
  private committed = '';
  private callbacks: AsrCallbacks | null = null;

  /** True when the native module is linked into this build. */
  isAvailable(): boolean {
    this.native ??= loadNativeModule();
    return this.native !== null;
  }

  async load(path: string): Promise<void> {
    this.native ??= loadNativeModule();
    if (!this.native) throw new Error('TINYASR_NATIVE_MISSING');
    await this.native.loadModel(path);
    this.committed = '';
  }

  async start(callbacks: AsrCallbacks): Promise<void> {
    if (!this.native) throw new Error('TINYASR_NATIVE_MISSING');
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: 'Mikrofon ruxsati',
          message: 'Ovoz qurilmada yozuvga aylantiriladi va forma maydonlari to‘ldiriladi.',
          buttonPositive: 'Ruxsat berish',
        },
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('PERMISSION_DENIED');
      }
    }
    this.callbacks = callbacks;
    this.committed = '';
    this.subscriptions = [
      this.native.addListener('onPartial', (event) => {
        const text = (event.text ?? '').trim();
        if (!text) return;
        // Native partials are cumulative for the open utterance; merge for
        // safety so a window-style engine cannot duplicate words either.
        const merged = mergeTranscript(this.committed, text);
        callbacks.onPartial(merged);
      }),
      this.native.addListener('onFinal', (event) => {
        const text = (event.text ?? '').trim();
        if (text) this.committed = mergeTranscript(this.committed, text);
      }),
      this.native.addListener('onError', (event) => {
        callbacks.onError?.(event.message ?? event.code ?? 'TINYASR_ERROR');
      }),
    ];
    await this.native.start();
  }

  async stop(): Promise<string> {
    this.teardownListeners();
    this.callbacks = null;
    if (!this.native) return this.committed;
    const finalText = (await this.native.stop().catch(() => '')).trim();
    if (finalText) this.committed = mergeTranscript(this.committed, finalText);
    return this.committed.trim();
  }

  async cancel(): Promise<void> {
    this.teardownListeners();
    this.callbacks = null;
    this.committed = '';
    await this.native?.stop().catch(() => '');
  }

  async unload(): Promise<void> {
    this.teardownListeners();
    await this.native?.unload().catch(() => {});
  }

  private teardownListeners() {
    for (const subscription of this.subscriptions) subscription.remove();
    this.subscriptions = [];
  }
}

/**
 * On-demand model weights: nothing ASR-related is bundled into the APK, so
 * the app stays small and fully usable without any AI model. The first
 * time voice input is used, the Uzbek TinyASR weights are downloaded once
 * into the app documents and reused after that. Everything manual works
 * with no download at all.
 */
const MODEL_CANDIDATES = ['uz-latn.tzf', 'uz_q4g16.tzf'];
const MODEL_BASE_URL =
  'https://huggingface.co/inspirebek/tinyasr-uz-c99-model/resolve/main';
const MIN_MODEL_BYTES = 1_000_000;

async function usableModelFile(path: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(path).catch(() => null);
  return Boolean(info?.exists && !info.isDirectory && info.size > MIN_MODEL_BYTES);
}

/**
 * Resolves a local weights file, downloading it on first use.
 * `onProgress` receives 0..1 while downloading. Throws
 * `MODEL_DOWNLOAD_FAILED` when no candidate could be fetched (offline).
 */
export async function ensureTinyAsrModelPath(
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const base = FileSystem.documentDirectory;
  if (!base) throw new Error('MODEL_DOWNLOAD_FAILED');
  const dir = `${base}tinyasr/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  for (const name of MODEL_CANDIDATES) {
    const path = dir + name;
    if (await usableModelFile(path)) return path;
    await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
    try {
      const task = FileSystem.createDownloadResumable(
        `${MODEL_BASE_URL}/${name}`,
        path,
        {},
        (progress) => {
          if (progress.totalBytesExpectedToWrite > 0) {
            onProgress?.(progress.totalBytesWritten / progress.totalBytesExpectedToWrite);
          }
        },
      );
      const result = await task.downloadAsync();
      if (result?.status === 200 && (await usableModelFile(path))) return path;
    } catch {
      /* Try the next candidate. */
    }
  }
  throw new Error('MODEL_DOWNLOAD_FAILED');
}
