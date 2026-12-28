/**
 * Microphone capture and 16 kHz resampling inside the audio thread.
 *
 * The recognizer expects mono float PCM at 16 kHz. Doing the conversion here,
 * rather than in a React render or a main-thread timer, keeps audio delivery
 * independent of form updates and Gemini response parsing. The worklet emits
 * fixed 640-sample (40 ms) chunks, which is the upstream tinyasr demo's cadence.
 *
 * This file is deliberately a static, same-origin AudioWorklet module. It is
 * not bundled or serialized through Function.prototype.toString(), so the
 * deployed bytes are the bytes the browser actually executes.
 */

const TARGET_SAMPLE_RATE = 16000;
const OUTPUT_CHUNK = 640;

class UstaCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // Input-rate / output-rate. Web Audio normally supplies 48 kHz, but the
    // ratio also handles 44.1 kHz and the ScriptProcessor fallback's rates.
    this.ratio = sampleRate / TARGET_SAMPLE_RATE;
    this.position = 0;
    this.previousInput = 0;
    this.previousSmoothed = 0;
    this.output = [];
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    const input = channel;
    const n = input.length;
    const ratio = this.ratio;
    // A three-tap average suppresses some of the browser's input-rate aliasing
    // when downsampling by two or more. At lower rates, linear interpolation is
    // sufficient and avoids needlessly blurring the speech.
    const smoothed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const before = i > 0 ? input[i - 1] : this.previousInput;
      const after = i + 1 < n ? input[i + 1] : input[i];
      const value = ratio >= 2 ? (before + input[i] + after) / 3 : input[i];
      smoothed[i] = Math.max(-1, Math.min(1, value));
    }

    let position = this.position;
    while (position < n - 1) {
      const index = Math.floor(position);
      const fraction = position - index;
      // A negative position can occur at a render-quantum boundary when the
      // input rate is not an integer multiple of 16 kHz. Interpolate across the
      // boundary using the preceding smoothed sample.
      const left = index < 0 ? this.previousSmoothed : smoothed[index];
      const rightIndex = index + 1;
      const right = rightIndex < 0 ? this.previousSmoothed : smoothed[rightIndex];
      const value = left + (right - left) * fraction;
      this.output.push(Math.max(-1, Math.min(1, value)));
      position += ratio;
    }
    this.position = position - n;
    this.previousInput = input[n - 1];
    this.previousSmoothed = smoothed[n - 1];

    // Keep the remainder across render quanta. In particular, do not emit a
    // 2048-sample device-rate buffer and resample it later on the main thread.
    while (this.output.length >= OUTPUT_CHUNK) {
      const chunk = Float32Array.from(this.output.slice(0, OUTPUT_CHUNK));
      this.output = this.output.slice(OUTPUT_CHUNK);
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
}

registerProcessor('usta-capture', UstaCaptureProcessor);
