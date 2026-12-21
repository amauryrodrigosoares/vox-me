// Detecção de altura (pitch) com o algoritmo YIN, mais captura do microfone.
import { getAudioContext } from './synth.js';

/**
 * Detecta a frequência fundamental de um trecho de áudio (YIN simplificado).
 * Função pura: pode ser testada fora do navegador.
 * @param {Float32Array} buf amostras no domínio do tempo
 * @param {number} sampleRate
 * @returns {{ freq: number|null, clarity: number, rms: number }}
 */
export function detectPitch(buf, sampleRate, { minFreq = 60, maxFreq = 1100, threshold = 0.15, minRms = 0.01 } = {}) {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < minRms) return { freq: null, clarity: 0, rms };

  const maxLag = Math.min(Math.floor(sampleRate / minFreq), Math.floor(buf.length / 2));
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const W = buf.length - maxLag;

  // Função diferença
  const d = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) {
      const diff = buf[j] - buf[j + tau];
      s += diff * diff;
    }
    d[tau] = s;
  }

  // Diferença normalizada pela média acumulada (CMNDF)
  const cm = new Float32Array(maxLag + 1);
  cm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += d[tau];
    cm[tau] = running ? (d[tau] * tau) / running : 1;
  }

  // Primeiro mínimo abaixo do limiar
  let tau = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cm[t] < threshold) {
      while (t + 1 <= maxLag && cm[t + 1] < cm[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return { freq: null, clarity: 0, rms };

  // Interpolação parabólica para precisão sub-amostra
  let refined = tau;
  if (tau > 1 && tau < maxLag) {
    const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
    const den = a + c - 2 * b;
    if (den) refined = tau + (a - c) / (2 * den);
  }
  return { freq: sampleRate / refined, clarity: 1 - cm[tau], rms };
}

/** Microfone + análise contínua. onFrame recebe { freq, clarity, rms } e o timestamp (ms). */
export class Microphone {
  constructor() {
    this.stream = null;
    this.raf = 0;
    this.session = 0;
  }

  static isSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  /** Mensagem para a pessoa quando start() falha */
  static errorMessage(err) {
    if (!Microphone.isSupported()) {
      return 'Este navegador não deu acesso ao microfone. Abra o app por HTTPS (ou localhost) num navegador atualizado.';
    }
    return err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
      ? 'Sem permissão para o microfone. Libere o acesso nas configurações do navegador e tente de novo.'
      : 'Não foi possível abrir o microfone. Verifique se outro app está usando e tente de novo.';
  }

  /** @returns {Promise<boolean>} false se stop() foi chamado enquanto a permissão era pedida */
  async start(onFrame, options) {
    this.stop();
    const session = this.session;
    const ctx = getAudioContext(); // ainda dentro do toque do usuário (exigência do iOS)
    const stream = await navigator.mediaDevices.getUserMedia({
      // Sem processamento: esses filtros distorcem a altura da voz
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (session !== this.session) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.stream = stream;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.source.connect(this.analyser);
    const buf = new Float32Array(this.analyser.fftSize);

    const tick = (now) => {
      if (session !== this.session) return; // quadro atrasado depois de um stop()
      // Agenda antes de onFrame, para que um stop() lá dentro cancele o próximo quadro
      this.raf = requestAnimationFrame(tick);
      this.analyser.getFloatTimeDomainData(buf);
      onFrame(detectPitch(buf, ctx.sampleRate, options), now);
    };
    this.raf = requestAnimationFrame(tick);
    return true;
  }

  stop() {
    this.session++;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.source) this.source.disconnect();
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = this.source = this.analyser = null;
  }
}
