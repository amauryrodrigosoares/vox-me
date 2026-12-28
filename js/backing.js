// Base musical: descobre a afinação e o tom da música e confere se ela vazou no microfone.
// Só funções puras: roda no Web Worker e também no Node, para testes.
import { findKeyInChroma, inMajor } from './scale.js';

const SIZE = 8192;          // 0,5 s em 16 kHz: separa bem os semitons
const HOP = 4096;
const BLOCK_S = 4;          // o tom é conferido a cada bloco, para acompanhar modulações
const mod12 = (v) => ((v % 12) + 12) % 12;

/** FFT no lugar (radix 2). inverse sem dividir por n. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(angle * k);
      const wi = Math.sin(angle * k);
      for (let a = k; a < n; a += len) {
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

/** Picos do espectro de cada janela: { m: altura em MIDI, w: peso } */
function spectralPeaks(samples, sampleRate) {
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const lo = Math.ceil((90 * SIZE) / sampleRate);
  const hi = Math.floor((2000 * SIZE) / sampleRate);
  const frames = [];
  for (let start = 0; start + SIZE <= samples.length; start += HOP) {
    const re = new Float64Array(SIZE);
    const im = new Float64Array(SIZE);
    for (let i = 0; i < SIZE; i++) re[i] = samples[start + i] * window[i];
    fft(re, im);
    const mag = new Float64Array(hi + 2);
    let floor = 0;
    for (let k = lo - 1; k <= hi + 1; k++) { mag[k] = Math.hypot(re[k], im[k]); floor += mag[k] / (hi - lo); }
    const peaks = [];
    for (let k = lo; k <= hi; k++) {
      if (mag[k] <= mag[k - 1] || mag[k] < mag[k + 1] || mag[k] < 2 * floor || mag[k] < 0.05) continue;
      const [a, b, c] = [Math.log(mag[k - 1] + 1e-9), Math.log(mag[k]), Math.log(mag[k + 1] + 1e-9)];
      const freq = ((k + (a - c) / (2 * (a + c - 2 * b) || 1)) * sampleRate) / SIZE;
      peaks.push({ m: 69 + 12 * Math.log2(freq / 440), w: Math.sqrt(mag[k]) });
    }
    frames.push(peaks);
  }
  return frames;
}

/**
 * @returns {{ tuning: number, key: object|null, scales: number[], chords: number[][], hop: number, block: number, tonal: boolean }}
 *   tuning: semitons acima ou abaixo de Lá = 440 Hz · scales: tônica da escala maior equivalente em cada bloco
 *   chords: classes de altura que mais soam em cada janela
 */
export function analyzeBacking(samples, sampleRate) {
  const frames = spectralPeaks(samples, sampleRate);
  let re = 0;
  let im = 0;
  let total = 0;
  for (const p of frames.flat()) {
    re += p.w * Math.cos(2 * Math.PI * p.m);
    im += p.w * Math.sin(2 * Math.PI * p.m);
    total += p.w;
  }
  const tuning = total ? Math.atan2(im, re) / (2 * Math.PI) : 0;
  const clear = total ? Math.hypot(re, im) / total : 0;

  const chroma = frames.map((peaks) => {
    const c = new Array(12).fill(0);
    for (const p of peaks) {
      const x = p.m - tuning;
      const off = Math.abs(x - Math.round(x));
      if (off < 0.35) c[mod12(Math.round(x))] += p.w;
    }
    return c;
  });
  const sum = (list) => list.reduce((acc, c) => acc.map((v, i) => v + c[i]), new Array(12).fill(0));

  const hop = HOP / sampleRate;
  const perBlock = Math.max(1, Math.round(BLOCK_S / hop));
  const blocks = [];
  for (let i = 0; i < chroma.length; i += perBlock) blocks.push(sum(chroma.slice(i, i + perBlock)));
  // Tom principal: o do trecho mais longo, para uma modulação não confundir
  const scales = scalePath(blocks);
  const main = scales.reduce((best, s, _, all) => (all.filter((v) => v === s).length > all.filter((v) => v === best).length ? s : best), scales[0]);
  const key = findKeyInChroma(sum(blocks.filter((_, i) => scales[i] === main)), 0.55, main);
  const chords = chroma.map((_, i) => {
    const c = sum(chroma.slice(Math.max(0, i - 1), i + 2));
    const top = Math.max(...c);
    return top ? c.map((v, pc) => [v, pc]).filter(([v]) => v >= 0.5 * top).sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, pc]) => pc) : [];
  });
  return {
    tuning, key, chords, hop, block: perBlock * hop, scales,
    tonal: clear >= 0.3 && frames.length >= 4,
  };
}

/** Escala de cada trecho: muda quando a música modula, mas não por um acorde de passagem */
function scalePath(blocks) {
  const SWITCH = 8;
  let cost = new Array(12).fill(0);
  const back = [];
  for (const c of blocks) {
    const total = c.reduce((a, b) => a + b, 0) || 1;
    const best = cost.indexOf(Math.min(...cost));
    const from = [];
    cost = cost.map((v, tonic) => {
      from[tonic] = v <= cost[best] + SWITCH ? tonic : best;
      const outside = c.reduce((s, w, pc) => s + (inMajor(pc, tonic) ? 0 : w), 0) / total;
      return Math.min(v, cost[best] + SWITCH) + 12 * outside;
    });
    back.push(from);
  }
  let s = cost.indexOf(Math.min(...cost));
  const path = [];
  for (let i = blocks.length - 1; i >= 0; i--) { path[i] = s; s = back[i][s]; }
  return path;
}

/** Notas que combinam com a base no instante t: a escala do trecho e o acorde que está soando */
export function fitsBacking(info, pc, t) {
  const scale = info.scales[Math.max(0, Math.min(info.scales.length - 1, Math.floor(t / info.block)))];
  if (inMajor(pc, scale)) return true;
  const frame = Math.max(0, Math.min(info.chords.length - 1, Math.round(t / info.hop) - 1));
  return info.chords[frame]?.includes(pc) ?? false;
}

/**
 * Quanto da gravação é, na verdade, a base entrando pelo microfone (0 a 1).
 * As duas precisam começar juntas; atrasos de até 0,8 s são compensados.
 */
export function leakage(voice, base) {
  const N = 16384;
  const count = Math.min(Math.floor(Math.min(voice.length, base.length - N) / N), 90);
  if (count < 6) return 0;
  const spectrum = (x, start) => {
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = (x[start + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    fft(re, im);
    return [re, im];
  };
  // 1. Atraso entre as duas, pelo pico da correlação de fase
  const cr = new Float64Array(N);
  const ci = new Float64Array(N);
  for (let k = 0; k < count; k++) {
    const [vr, vi] = spectrum(voice, k * N);
    const [br, bi] = spectrum(base, k * N);
    for (let f = 0; f < N; f++) {
      const r = vr[f] * br[f] + vi[f] * bi[f];
      const i = vi[f] * br[f] - vr[f] * bi[f];
      const m = Math.hypot(r, i) || 1;
      cr[f] += r / m; ci[f] += i / m;
    }
  }
  fft(cr, ci, true);
  let lag = 0;
  let top = -Infinity;
  for (let l = -1600; l <= 12800; l++) {
    const v = Math.abs(cr[(l + N) % N]);
    if (v > top) { top = v; lag = l; }
  }
  let noise = 0;
  for (let l = -1600; l <= 12800; l++) noise += cr[(l + N) % N] ** 2 / 14401;
  // Cópia da base dá um pico nítido (acima de 100). Cantar em uníssono com o cantor dela, não (menos de 10)
  if (top < 20 * Math.sqrt(noise)) return 0;
  // 2. Coerência já alinhada: a parte da gravação que é cópia da base
  const M = 4096;
  const xr = new Float64Array(M / 2);
  const xi = new Float64Array(M / 2);
  const vv = new Float64Array(M / 2);
  const bb = new Float64Array(M / 2);
  let n = 0;
  const part = (x, start) => {
    const re = new Float64Array(M);
    const im = new Float64Array(M);
    for (let i = 0; i < M; i++) re[i] = (x[start + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M));
    fft(re, im);
    return [re, im];
  };
  const last = Math.min(voice.length, base.length) - M - Math.abs(lag);
  const step = Math.max(M, Math.floor(last / 400));
  for (let start = Math.max(0, -lag); start < last; start += step) {
    const [vr, vi] = part(voice, start + lag);
    const [br, bi] = part(base, start);
    for (let f = 0; f < M / 2; f++) {
      xr[f] += vr[f] * br[f] + vi[f] * bi[f];
      xi[f] += vi[f] * br[f] - vr[f] * bi[f];
      vv[f] += vr[f] ** 2 + vi[f] ** 2;
      bb[f] += br[f] ** 2 + bi[f] ** 2;
    }
    n++;
  }
  if (n < 12) return 0;
  let copied = 0;
  let all = 0;
  for (let f = 20; f < M / 2; f++) { // acima de ~80 Hz
    const coherence = (xr[f] ** 2 + xi[f] ** 2) / (vv[f] * bb[f] || 1);
    copied += Math.max(0, coherence - 3 / n) * vv[f];
    all += vv[f];
  }
  return all ? copied / all : 0;
}

/**
 * Abafa o que está no centro do estéreo, onde a voz do cantor costuma ficar.
 * Os graves do centro (baixo e bumbo) voltam, para a música não perder o corpo.
 * @returns {Float32Array|null} null quando os dois lados são quase iguais e não sobraria música
 */
export function softenCenter(left, right, sampleRate) {
  const n = left.length;
  const k = 1 - Math.exp((-2 * Math.PI * 90) / sampleRate);
  const out = new Float32Array(n);
  let a = 0;
  let b = 0;
  let center = 0;
  let sides = 0;
  let energy = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const mid = (left[i] + right[i]) / 2;
    const side = (left[i] - right[i]) / 2;
    a += k * (mid - a);
    b += k * (a - b);
    out[i] = side + b;
    center += mid * mid;
    sides += side * side;
    energy += out[i] * out[i];
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (!center || sides < 0.01 * center) return null;
  const gain = Math.min(3, Math.sqrt(center / energy), 0.98 / peak); // volume parecido com o original
  for (let i = 0; i < n; i++) out[i] *= gain;
  return out;
}
