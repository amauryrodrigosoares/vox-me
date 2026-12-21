// Síntese de uma "voz cantada" simples (vogal "á") com Web Audio, para os sons de referência.
import { midiToFreq } from './notes.js';

let ctx = null;
let output = null;
let active = [];
let timers = [];

export function getAudioContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
  }
  // Navegadores móveis exigem retomar o áudio após um toque do usuário
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function getOutput() {
  const c = getAudioContext();
  if (!output) {
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.ratio.value = 4;
    output = c.createGain();
    output.gain.value = 1.4;
    output.connect(comp).connect(c.destination);
  }
  return output;
}

// Formantes aproximados da vogal "a": [frequência, ganho, Q]
const FORMANTS = [
  [730, 1.0, 6],
  [1090, 0.55, 8],
  [2440, 0.3, 10],
];

function sing(c, dest, freq, t, dur, freqEnd = freq) {
  const osc = c.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, t);
  // Glissando: desliza de forma contínua (exponencial = igual em semitons)
  if (freqEnd !== freq) osc.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);

  // Vibrato que entra aos poucos, como num cantor
  const lfo = c.createOscillator();
  lfo.frequency.value = 5.3;
  const lfoGain = c.createGain();
  lfoGain.gain.setValueAtTime(0, t);
  lfoGain.gain.linearRampToValueAtTime(22, t + Math.min(0.4, dur * 0.6));
  lfo.connect(lfoGain).connect(osc.detune);

  const sum = c.createGain();
  for (const [f, g, q] of FORMANTS) {
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = q;
    const gain = c.createGain();
    gain.gain.value = g * 4;
    osc.connect(bp).connect(gain).connect(sum);
  }
  // Corpo (fundamental e primeiros harmônicos)
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.max(400, freq * 3);
  const body = c.createGain();
  body.gain.value = 0.35;
  osc.connect(lp).connect(body).connect(sum);

  const env = c.createGain();
  const peak = 0.2;
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(peak, t + 0.07);
  env.gain.setValueAtTime(peak, Math.max(t + 0.08, t + dur - 0.12));
  env.gain.linearRampToValueAtTime(0, t + dur);
  sum.connect(env).connect(dest);

  osc.start(t);
  lfo.start(t);
  osc.stop(t + dur + 0.05);
  lfo.stop(t + dur + 0.05);
  active.push(osc, lfo);
  osc.onended = () => { active = active.filter((n) => n !== osc && n !== lfo); };
}

/** Agenda uma nota (ou um glissando até midiEnd) para o instante `when` do AudioContext. */
export function singAt(midi, when, dur, midiEnd = midi) {
  sing(getAudioContext(), getOutput(), midiToFreq(midi), when, dur, midiToFreq(midiEnd));
}

export function stopAll() {
  for (const n of active) {
    try { n.stop(); } catch { /* já parado */ }
  }
  active = [];
  timers.forEach(clearTimeout);
  timers = [];
  // Libera quem estava aguardando a sequência interrompida
  const pending = resolvers;
  resolvers = [];
  pending.forEach((r) => r());
}

let resolvers = [];

/**
 * Toca uma sequência de notas (números MIDI).
 * @param {number[]} midis
 * @param {{ noteDur?: number, gap?: number, lastHold?: number, onNote?: (midi:number, index:number)=>void }} opts
 * @returns {Promise<void>} resolve quando termina (ou é interrompida)
 */
export function playSequence(midis, { noteDur = 0.55, gap = 0.08, lastHold = 1.1, onNote } = {}) {
  stopAll();
  const c = getAudioContext();
  const dest = getOutput();
  const start = c.currentTime + 0.05;
  let t = start;
  midis.forEach((m, i) => {
    const dur = i === midis.length - 1 ? lastHold : noteDur;
    sing(c, dest, midiToFreq(m), t, dur);
    if (onNote) timers.push(setTimeout(() => onNote(m, i), (t - c.currentTime) * 1000));
    t += dur + gap;
  });
  const total = (t - c.currentTime) * 1000;
  return new Promise((resolve) => {
    resolvers.push(resolve);
    timers.push(setTimeout(() => {
      resolvers = resolvers.filter((r) => r !== resolve);
      resolve();
    }, total));
  });
}
