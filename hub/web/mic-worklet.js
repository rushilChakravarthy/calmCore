// Packs the microphone's sound into 16-bit pieces of 50 ms. See voice.js.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(sampleRate / 20);
    this.filled = 0;
  }

  process([[channel]]) {
    for (const v of channel ?? []) {
      this.samples[this.filled++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.filled === this.samples.length) {
        this.port.postMessage(this.samples.slice().buffer);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
