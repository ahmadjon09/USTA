import type { EventSubscription } from 'react-native';
import {
  loadModel as voskLoadModel,
  unload as voskUnload,
  start as voskStart,
  stop as voskStop,
  onPartialResult,
  onFinalResult,
  onError as voskOnError,
} from 'react-native-vosk';
import type { AsrCallbacks, OnDeviceAsrEngine } from './types';
import { mergeTranscript } from '../voiceFill';

/**
 * Fallback engine: react-native-vosk with vosk-model-small-uz-0.22 (49 MB,
 * Apache-2.0, Uzbek Latin `uz`). Used only when the TinyASR native module or
 * its C99 engine is unavailable in the build.
 *
 * NOTE: Vosk keeps ~300 MB resident at runtime, so it is noticeably heavier
 * on 2 GB phones than TinyASR (~7 MB). Prefer TinyASR (`tinyasr.ts`) whenever
 * the target includes weak devices; Vosk guarantees a working offline Uzbek
 * ASR in any build. The model folder (must start with `model-`) is wired via
 * the Expo config plugin in app.json and fetched by
 * `scripts/fetch-asr-assets.sh` during CI.
 */
export class VoskEngine implements OnDeviceAsrEngine {
  readonly name = 'vosk';
  private committed = '';
  private subscriptions: EventSubscription[] = [];

  async load(path: string): Promise<void> {
    await voskLoadModel(path);
    this.committed = '';
  }

  async start(callbacks: AsrCallbacks): Promise<void> {
    this.committed = '';
    this.subscriptions = [
      onPartialResult((text: string) => {
        const partial = (text ?? '').trim();
        if (partial) callbacks.onPartial(mergeTranscript(this.committed, partial));
      }),
      onFinalResult((text: string) => {
        const final = (text ?? '').trim();
        if (final) this.committed = mergeTranscript(this.committed, final);
        if (this.committed) callbacks.onPartial(this.committed);
      }),
      voskOnError((error: unknown) => {
        callbacks.onError?.(error instanceof Error ? error.message : String(error));
      }),
    ];
    await voskStart();
  }

  async stop(): Promise<string> {
    this.removeSubscriptions();
    voskStop();
    return this.committed.trim();
  }

  async cancel(): Promise<void> {
    this.removeSubscriptions();
    this.committed = '';
    voskStop();
  }

  async unload(): Promise<void> {
    this.removeSubscriptions();
    voskUnload();
  }

  private removeSubscriptions() {
    for (const subscription of this.subscriptions) subscription.remove();
    this.subscriptions = [];
  }
}
