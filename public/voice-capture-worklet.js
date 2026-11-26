// Mikrofon oqimi shu worklet ichida qayta ishlanadi: RMS hisoblanadi va
// 16 kHz PCM16 ga o'giriladi. Audio alohida oqimda yurgani uchun sahifa
// band bo'lganda ham kadr yo'qolmaydi.
const TARGET_SAMPLE_RATE = 16000;
// ScriptProcessor'dagi 4096 kadr bilan bir xil: ~256 ms lik blok.
const FRAME_SAMPLES = 4096;

function resampleToPcm16(input, sampleRate) {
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

class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(FRAME_SAMPLES);
    this.filled = 0;
    this.stopped = false;
    this.port.onmessage = (event) => {
      if (event.data === 'stop') this.stopped = true;
    };
  }

  flush() {
    let sum = 0;
    for (let index = 0; index < this.buffer.length; index++) {
      const sample = this.buffer[index];
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / this.buffer.length);
    const pcm = resampleToPcm16(this.buffer, sampleRate);
    this.port.postMessage({ rms, pcm: pcm.buffer }, [pcm.buffer]);
  }

  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    // Mikrofon o'chiq paytida kirish bo'sh keladi — oqim tirik qoladi.
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const take = Math.min(FRAME_SAMPLES - this.filled, channel.length - offset);
      this.buffer.set(channel.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled === FRAME_SAMPLES) {
        this.flush();
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('voice-capture', VoiceCaptureProcessor);
