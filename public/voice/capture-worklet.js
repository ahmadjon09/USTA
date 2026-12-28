/**
 * Microphone capture inside the audio thread (AudioWorklet).
 *
 * `ScriptProcessorNode` is deprecated everywhere and runs on the main thread,
 * so a long task (a React render, a Gemini response) used to punch holes into
 * the audio the recognizer hears. This processor only moves samples: it packs
 * the 128-frame render quanta into ~2048-sample chunks and transfers them, so
 * the main thread does the resampling once per chunk and nothing is lost.
 *
 * Served as a static file: AudioWorklet modules are fetched under `script-src`,
 * and a same-origin file is the one form every CSP we ship allows.
 */

const CHUNK = 2048;

class UstaCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(CHUNK);
    this.fill = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.chunk[this.fill++] = channel[i];
      if (this.fill === CHUNK) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Float32Array(CHUNK);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor('usta-capture', UstaCaptureProcessor);
