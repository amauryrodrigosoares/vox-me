// Captura o microfone no mesmo relógio que toca a base, para as duas ficarem alinhadas.
const SIZE = 2048;

class VoiceRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(SIZE);
    this.filled = 0;
    this.start = 0;
  }

  process([input]) {
    if (!this.filled) this.start = currentFrame;
    const channel = input[0];
    if (channel) this.buffer.set(channel, this.filled); else this.buffer.fill(0, this.filled, this.filled + 128);
    this.filled += 128;
    if (this.filled >= SIZE) {
      this.port.postMessage({ frame: this.start, samples: this.buffer });
      this.filled = 0;
    }
    return true;
  }
}
registerProcessor('voice-recorder', VoiceRecorder);
