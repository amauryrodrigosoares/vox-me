// Cantor simulado com os defeitos de uma voz de verdade, para calibrar a nota à capela.
// A altura desliza entre notas, treme, passeia, e o tom de referência anda de frase em frase.
import { SR, random } from './synthetic-voice.mjs';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/**
 * error: erro típico de cada nota, em cents (desvio padrão). Infinity = alturas ao acaso
 * wander: quanto a referência anda a cada frase, em cents
 * tuning: afinação da pessoa em semitons (sem valor = qualquer uma, como à capela)
 * take: outra pessoa cantando a mesma melodia (seed define a melodia; take, a interpretação)
 * spoiled: fração de frases em que a pessoa desafina de propósito (cada nota até 150 cents fora)
 */
export function singer({ seed = 1, error = 20, wander = 8, spoiled = 0, seconds = 60, root = 50, chromatic = 0.03, tuning: fixed = null, take = null } = {}) {
  const uniform = random(seed * 7919 + 13);
  for (let i = 0; i < 5; i++) uniform();
  const own = take == null ? uniform : random(take * 104729 + seed);
  const normal = () => Math.sqrt(-2 * Math.log(own() + 1e-12)) * Math.cos(2 * Math.PI * own());
  const free = uniform() - 0.5;
  const tuning = fixed ?? free;
  const notes = [];
  let t = 0.4;
  let degree = 0;
  let shift = 0;
  let spoiledPhrase = false;
  let left = 0;
  while (t < seconds) {
    if (!left) {
      left = 5 + Math.floor(uniform() * 6);
      if (notes.length) { t += 0.4 + uniform() * 0.5; notes.at(-1).last = true; }
      shift += (wander / 100) * normal();
      spoiledPhrase = uniform() < spoiled;
    }
    left--;
    const step = [-3, -2, -1, -1, 0, 0, 1, 1, 2, 4][Math.floor(uniform() * 10)];
    degree = Math.max(-3, Math.min(8, degree + step));
    if (!left && uniform() < 0.6) degree = [0, 2, 4][Math.floor(uniform() * 3)];
    const octave = Math.floor(degree / 7);
    let midi = root + 12 * octave + MAJOR[degree - 7 * octave];
    if (uniform() < chromatic) midi += 1;
    const dur = left ? 0.16 + uniform() ** 2 * 0.6 : 0.6 + uniform() * 0.8;
    let off = error === Infinity ? (own() - 0.5) * 4 : (error / 100) * normal();
    if (spoiledPhrase) off = (uniform() - 0.5) * 3;
    notes.push({ start: t, end: t + dur, midi, sung: midi + tuning + shift + off, off: off * 100, spoiled: spoiledPhrase });
    t += dur;
  }

  const out = new Float32Array(Math.ceil((t + 0.4) * SR));
  let phase = 0;
  let wobble = 0;
  let pitch = null;
  notes.forEach((n, k) => {
    const opens = !k || notes[k - 1].last;
    if (opens) pitch = n.sung - 0.5 - own() * 1.2; // entra por baixo e escorrega
    const vibrato = n.end - n.start > 0.6 ? 0.25 + own() * 0.3 : 0;
    const consonant = own() < 0.4 ? 0.035 : 0;
    const fall = n.last || k === notes.length - 1 ? 0.15 + own() * 0.5 : 0;
    for (let i = Math.floor(n.start * SR); i < Math.floor(n.end * SR); i++) {
      const at = i / SR - n.start;
      const rest = n.end - i / SR;
      if (i % 16 === 0) wobble += -wobble * 0.004 + 0.011 * normal(); // passeio lento de ~12 cents
      pitch += (n.sung - pitch) / (0.03 * SR);
      const m = pitch + wobble + vibrato * Math.min(1, Math.max(0, at - 0.3) / 0.2) * Math.sin(2 * Math.PI * 5.6 * at)
        - fall * Math.max(0, 1 - rest / 0.12);
      phase += (2 * Math.PI * 440 * 2 ** ((m - 69) / 12)) / SR;
      let v = 0;
      for (let h = 1; h <= 7; h++) v += Math.sin(h * phase) / h ** 1.2;
      let env = Math.min(1, rest / 0.03);
      if (opens) env = Math.min(env, at / 0.04);
      if (at < consonant) env *= 0.05;
      out[i] = 0.15 * v * env;
    }
  });
  for (let i = 0; i < out.length; i++) out[i] += (own() - 0.5) * 0.006;
  return { samples: out, notes };
}

/** Base sintética: acordes I V vi IV com baixo, terça, quinta e uma caixa ruidosa. up = modula no meio, em semitons */
export function band({ seconds = 60, root = 50, tuning = 0, up = 0 } = {}) {
  const rnd = random(99);
  const out = new Float32Array(seconds * SR);
  const chords = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]];
  const bar = 2;
  for (let b = 0; b * bar < seconds; b++) {
    const shift = tuning + (b * bar >= seconds / 2 ? up : 0);
    const chord = chords[b % 4];
    const voices = [root - 12 + chord[0], ...chord.map((d) => root + d), root + 12 + chord[0]];
    const from = b * bar * SR;
    for (const m of voices) {
      const w = (2 * Math.PI * 440 * 2 ** ((m + shift - 69) / 12)) / SR;
      for (let i = 0; i < bar * SR && from + i < out.length; i++) {
        const env = Math.min(1, i / 400) * Math.exp(-i / (1.5 * SR));
        out[from + i] += 0.05 * env * (Math.sin(w * i) + 0.5 * Math.sin(2 * w * i) + 0.3 * Math.sin(3 * w * i) + 0.15 * Math.sin(5 * w * i));
      }
    }
    for (let k = 0; k < 4; k++) for (let i = 0; i < 1600; i++) if (from + k * 8000 + i < out.length) out[from + k * 8000 + i] += 0.25 * (rnd() - 0.5) * Math.exp(-i / 400);
  }
  return out;
}
