// Análise vocal: do áudio (só voz) às notas cantadas e à afinação de cada uma.
// Só funções puras: roda no Web Worker e também no Node, para testes.
import { detectPitch } from './pitch.js';
import { freqToMidi, median } from './notes.js';

export const ANALYSIS_RATE = 16000; // Hz: basta para a voz e deixa a análise rápida
const HOP_S = 0.01;
const FRAME = 1024;                 // 64 ms
const GAP_S = 0.06;                 // silêncio maior que isso separa notas
const PHRASE_GAP_S = 0.35;          // silêncio maior que isso separa frases
const LOWEST = 34;                  // estados do segmentador, em MIDI
const HIGHEST = 92;

export const GOOD_CENTS = 20;       // até aqui, afinado
export const NEAR_CENTS = 35;       // até aqui, um pouco fora
export const LONG_NOTE_S = 0.5;     // a partir daqui dá para julgar sustentação

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const weightOf = (note) => Math.min(note.dur, 1.5);

export function weightedMean(items, value) {
  let sum = 0;
  let total = 0;
  for (const n of items) { const w = weightOf(n); sum += w * value(n); total += w; }
  return total ? sum / total : 0;
}

/* ------------------------------------------------------- 1. curva de altura */

/** Altura da voz a cada 10 ms (NaN = sem voz ou leitura duvidosa) */
export function trackPitch(samples, sampleRate, onProgress = () => {}) {
  const hop = Math.round(sampleRate * HOP_S);
  const count = Math.max(0, Math.floor((samples.length - FRAME) / hop) + 1);
  const rms = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let s = 0;
    for (let j = i * hop; j < i * hop + FRAME; j++) s += samples[j] * samples[j];
    rms[i] = Math.sqrt(s / FRAME);
  }
  // Limiar relativo ao volume da própria gravação: serve para áudio baixo ou alto
  const loud = count ? [...rms].sort((a, b) => a - b)[Math.floor(count * 0.95)] : 0;
  const gate = Math.max(0.0015, loud * 0.05);

  const midi = new Float32Array(count).fill(NaN);
  let active = 0;
  let voiced = 0;
  const step = Math.max(1, Math.floor(count / 50));
  for (let i = 0; i < count; i++) {
    if (i % step === 0) onProgress(i / count);
    if (rms[i] < gate) continue;
    active++;
    const start = i * hop;
    const { freq } = detectPitch(samples.subarray(start, start + FRAME), sampleRate, {
      minFreq: 60, maxFreq: 1500, threshold: 0.2, minRms: 0,
    });
    if (freq) { midi[i] = freqToMidi(freq); voiced++; }
  }
  fixOctaves(midi);
  return { midi, hop: hop / sampleRate, offset: FRAME / 2 / sampleRate, active, voiced, loud };
}

/** Corrige leituras isoladas uma oitava acima ou abaixo das vizinhas */
function fixOctaves(midi) {
  const R = 20;
  const source = midi.slice();
  for (let i = 0; i < midi.length; i++) {
    if (Number.isNaN(source[i])) continue;
    const near = [];
    for (let j = Math.max(0, i - R); j <= Math.min(midi.length - 1, i + R); j++) {
      if (!Number.isNaN(source[j])) near.push(source[j]);
    }
    if (near.length < 8) continue;
    const m = median(near);
    for (const shift of [12, -12]) {
      if (Math.abs(source[i] + shift - m) < 1.5) midi[i] = source[i] + shift;
    }
  }
}

/* --------------------------------------------------- 2. divisão em notas */

/**
 * Divide a curva em notas com Viterbi: cada nota é um semitom, e trocar de nota tem um custo.
 * Assim vibrato e tremidas ficam dentro da mesma nota.
 * @param {(t: number) => number} ref desvio (semitons) da referência de afinação no instante t
 */
export function segment(track, ref) {
  const { midi, hop, offset } = track;
  const notes = [];
  const maxGap = Math.round(GAP_S / hop);
  let run = [];
  const flush = () => {
    if (run.length >= 6) notes.push(...viterbi(run));
    run = [];
  };
  for (let i = 0; i < midi.length; i++) {
    if (Number.isNaN(midi[i])) continue;
    if (run.length && i - run.at(-1).i > maxGap) flush();
    const t = offset + i * hop;
    run.push({ i, t, midi: midi[i], x: midi[i] - ref(t) });
  }
  flush();
  return notes.map((frames) => ({ frames, start: frames[0].t, end: frames.at(-1).t + hop, dur: frames.at(-1).t + hop - frames[0].t }));
}

const MIN_NOTE_S = 0.1;

/** Pedaço inicial que ainda está escorregando para a primeira nota */
const slidesIn = (n) => n.dur < 0.25 && Math.abs(median(n.frames.slice(-3).map((f) => f.midi)) - median(n.frames.slice(0, 3).map((f) => f.midi))) > 0.6;

/** Descarta pedaços curtos demais para serem notas, guardando-os como entrada da nota seguinte */
function withLeads(parts) {
  const out = [];
  let lead = [];
  let end = -Infinity;
  parts.forEach((n, i) => {
    const opening = n.start - end > GAP_S;
    if (opening) lead = [];
    end = n.end;
    const linked = i + 1 < parts.length && parts[i + 1].start - n.end <= GAP_S;
    if (n.dur < MIN_NOTE_S || (linked && (opening || lead.length) && slidesIn(n))) { lead.push(...n.frames); return; }
    out.push({ ...n, lead });
    lead = [];
  });
  return out;
}

const SWITCH_COST = 12;

function viterbi(run) {
  const S = HIGHEST - LOWEST + 1;
  let cost = new Float64Array(S);
  const back = [];
  for (const f of run) {
    let best = 0;
    for (let s = 1; s < S; s++) if (cost[s] < cost[best]) best = s;
    const next = new Float64Array(S);
    const from = new Uint8Array(S);
    for (let s = 0; s < S; s++) {
      const stay = cost[s] <= cost[best] + SWITCH_COST;
      from[s] = stay ? s : best;
      const d = f.x - (s + LOWEST);
      next[s] = (stay ? cost[s] : cost[best] + SWITCH_COST) + Math.min(4, 2 * d * d);
    }
    back.push(from);
    cost = next;
  }
  let s = 0;
  for (let k = 1; k < S; k++) if (cost[k] < cost[s]) s = k;
  const path = new Array(run.length);
  for (let i = run.length - 1; i >= 0; i--) { path[i] = s; s = back[i][s]; }

  const parts = [];
  run.forEach((f, i) => {
    if (i && path[i] === path[i - 1]) parts.at(-1).push(f);
    else parts.push([f]);
  });
  return parts;
}

/* ------------------------------------------------------ 3. medidas da nota */

/** Média móvel de ~1 ciclo de vibrato: sobra só o caminho lento da nota */
function slowPath(frames) {
  const R = 9;
  return frames.map((_, i) => {
    const r = Math.min(R, i, frames.length - 1 - i);
    let s = 0;
    for (let j = i - r; j <= i + r; j++) s += frames[j].midi;
    return s / (2 * r + 1);
  });
}

function measure(note) {
  const { frames, start, end, dur } = note;
  const from = start + Math.min(0.08, dur * 0.25);
  const to = end - Math.min(0.06, dur * 0.2);
  let core = frames.filter((f) => f.t >= from && f.t <= to);
  if (core.length < 4) core = frames;
  const center = median(core.map((f) => f.midi));
  const slow = slowPath(core);

  // Passagem deslizando entre duas notas (portamento): não é uma nota para julgar
  const glide = dur < 0.35 && Math.abs(slow.at(-1) - slow[0]) > 0.6;
  const m = { center, glide, wobble: 0, vibrato: null, endMove: 0, scoop: 0 };

  // Entrada por baixo: até 3 semitons é um escorregão; mais que isso já é outra nota
  const attack = [...note.lead, ...frames].slice(0, 7);
  const scoop = (median(attack.map((f) => f.midi)) - center) * 100;
  m.scoop = scoop >= -300 ? scoop : 0;

  if (dur >= LONG_NOTE_S) {
    // Oscilação lenta do corpo da nota; o final é medido à parte, em endMove
    const steady = slow.filter((_, i) => core[i].t < end - 0.28);
    const avg = mean(steady);
    m.wobble = Math.sqrt(mean(steady.map((v) => (v - avg) ** 2))) * 100;
    m.vibrato = findVibrato(core, slow);
    const tail = frames.filter((f) => f.t >= end - 0.28 && f.t <= end - 0.06).map((f) => f.midi);
    const body = frames.filter((f) => f.t >= from && f.t < end - 0.28).map((f) => f.midi);
    if (tail.length > 5 && body.length > 5) m.endMove = (median(tail) - median(body)) * 100;
  }
  return m;
}

/** Oscilação regular entre 4 e 8 Hz: { rate, extent } em Hz e cents (±), ou null */
function findVibrato(core, slow) {
  const wave = core.map((f, i) => (f.midi - slow[i]) * 100).slice(9, -9);
  if (wave.length < 25) return null;
  const crossings = [];
  for (let i = 1; i < wave.length; i++) if (wave[i - 1] < 0 && wave[i] >= 0) crossings.push(i);
  if (crossings.length < 3) return null;
  const gaps = crossings.slice(1).map((c, i) => c - crossings[i]);
  const period = median(gaps) * HOP_S;
  const regular = gaps.filter((g) => Math.abs(g * HOP_S - period) < period * 0.3).length / gaps.length;
  const extent = Math.sqrt(2 * mean(wave.map((v) => v * v)));
  const rate = 1 / period;
  return rate >= 4 && rate <= 8.5 && extent >= 15 && regular >= 0.7 ? { rate, extent } : null;
}

/* --------------------------------------- 4. referência de afinação e tom */

/** Média circular das frações de semitom. R perto de 1 = notas bem alinhadas entre si. */
function circular(points, slope = 0) {
  let re = 0;
  let im = 0;
  let total = 0;
  for (const p of points) {
    const a = 2 * Math.PI * (p.midi - slope * p.t);
    re += p.w * Math.cos(a);
    im += p.w * Math.sin(a);
    total += p.w;
  }
  return total ? { offset: Math.atan2(im, re) / (2 * Math.PI), R: Math.hypot(re, im) / total } : { offset: 0, R: 0 };
}

/**
 * Referência de quem canta à capela: o quanto a pessoa está acima ou abaixo do diapasão (Lá = 440 Hz)
 * e se essa referência foi subindo ou caindo durante a música.
 */
export function fitReference(points, duration) {
  const flat = circular(points);
  let best = { ...flat, slope: 0 };
  if (duration >= 20 && points.length >= 15) {
    for (let total = -1.5; total <= 1.5001; total += 0.05) {
      const slope = total / duration;
      const r = circular(points, slope);
      if (r.R > best.R) best = { ...r, slope };
    }
    const real = Math.abs(best.slope * duration) >= 0.2 && best.R >= 0.75 && best.R - flat.R >= 0.06;
    if (!real) best = { ...flat, slope: 0 };
  }
  // Notas sem nenhum alinhamento entre si: fica o diapasão padrão
  if (best.R < 0.3) return { offset: 0, slope: 0, R: best.R };
  return best;
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10, 11] }; // menor aceita a sensível

function correlation(a, b) {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Tom provável (Krumhansl-Schmuckler), ou null quando não dá para ter confiança */
export function findKey(notes) {
  if (notes.length < 12) return null;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((Math.round(n.x) % 12) + 12) % 12] += weightOf(n);
  let best = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = hist.map((_, i) => hist[(i + tonic) % 12]);
    for (const [mode, profile] of [['major', MAJOR], ['minor', MINOR]]) {
      const score = correlation(rotated, profile);
      if (!best || score > best.score) best = { tonic, mode, score };
    }
  }
  const total = hist.reduce((a, b) => a + b, 0);
  const inside = SCALE[best.mode].reduce((s, d) => s + hist[(best.tonic + d) % 12], 0) / total;
  return best.score >= 0.65 && inside >= 0.8 ? { ...best, inside } : null;
}

export const inKey = (midi, key) => !key || SCALE[key.mode].includes((((Math.round(midi) - key.tonic) % 12) + 12) % 12);

/** Nota pretendida: a mais próxima, com preferência pelas que pertencem ao tom */
function targetFor(x, key) {
  const lo = Math.floor(x);
  const cost = (m) => Math.abs(x - m) + (inKey(m, key) ? 0 : 0.25);
  return cost(lo) <= cost(lo + 1) ? lo : lo + 1;
}

/**
 * Quando a voz cai muito no fim, a queda parece uma nota nova, mais grave.
 * Se ela é curta, vem antes de um silêncio e não faz parte do tom, volta a ser o final da nota.
 */
function joinFalls(raw, key) {
  const out = [];
  raw.forEach((n, i) => {
    const prev = out.at(-1);
    const next = raw[i + 1];
    const step = prev ? n.x - prev.x : 0;
    const falling = prev && n.start - prev.end <= GAP_S && (!next || next.start - n.end > 0.08)
      && step < 0 && step > -1.7 && n.dur < 0.4 && n.dur < prev.dur * 0.6;
    if (!falling || !(n.glide || (key && !inKey(n.x, key)))) { out.push(n); return; }
    const joined = { frames: [...prev.frames, ...n.frames], lead: prev.lead, start: prev.start, end: n.end, dur: n.end - prev.start };
    out[out.length - 1] = { ...joined, ...measure(joined) };
  });
  return out;
}

/* ------------------------------------------------------------- 5. avaliação */

/** Desvio em cents -> 0 a 1 (0,7 no limite de "afinado" e 0,4 no de "um pouco fora") */
export function centsScore(cents) {
  const c = Math.abs(cents);
  if (c <= 10) return 1;
  if (c <= GOOD_CENTS) return 1 - 0.3 * ((c - 10) / (GOOD_CENTS - 10));
  if (c <= NEAR_CENTS) return 0.7 - 0.3 * ((c - GOOD_CENTS) / (NEAR_CENTS - GOOD_CENTS));
  return Math.max(0, 0.4 * (1 - (c - NEAR_CENTS) / 25));
}

export const gradeCents = (cents) => (Math.abs(cents) <= GOOD_CENTS ? 'good' : Math.abs(cents) <= NEAR_CENTS ? 'near' : 'miss');

/**
 * Nota geral de 0 a 10 pelo erro médio em cents.
 * Notas ao acaso erram 25 cents em média (o semitom mais próximo nunca está longe),
 * então 25 já vale perto de zero; cantores profissionais ficam por volta de 10.
 * Tempo claramente fora da nota e finais instáveis descontam à parte, para a média não os esconder.
 */
export const overallScore = (error, miss = 0, unstable = 0) =>
  clamp(10 - 0.5 * Math.max(0, error - 9) - 6 * miss - 2 * unstable, 0, 10);

/**
 * @param {Float32Array} samples áudio mono
 * @param {{ mode?: 'acapella'|'backing' }} options
 *   acapella: a referência é a própria pessoa; backing: cantou ouvindo uma base, vale o diapasão
 */
export function analyze(samples, sampleRate, { mode = 'acapella' } = {}, onProgress) {
  const track = trackPitch(samples, sampleRate, onProgress);
  const duration = samples.length / sampleRate;
  const point = (n) => ({ t: n.start + n.dur / 2, midi: n.center, w: weightOf(n) });
  const refAt = (r) => (t) => r.offset + r.slope * t;
  const build = (r) => withLeads(segment(track, refAt(r))).map((n) => ({ ...n, ...measure(n) }));
  const fit = (list) => {
    const p = list.filter((n) => !n.glide).map(point);
    return fitReference(p, p.length ? p.at(-1).t - p[0].t : 0);
  };

  // Primeira passada acha a referência; a segunda divide as notas já com ela
  const own = fit(build(fit(build({ offset: 0, slope: 0 }))));
  const reference = mode === 'backing' ? { offset: 0, slope: 0, R: own.R } : own;
  const ref = refAt(reference);
  const place = (n) => ({ ...n, x: n.center - ref(n.start + n.dur / 2) });
  let raw = build(reference).map(place);
  raw = joinFalls(raw, findKey(raw.filter((n) => !n.glide))).map(place);
  const key = findKey(raw.filter((n) => !n.glide));

  const notes = raw.map((n, i) => {
    const target = targetFor(n.x, key);
    const cents = (n.x - target) * 100;
    const prev = raw[i - 1];
    const next = raw[i + 1];
    const before = prev ? n.start - prev.end : Infinity;
    const after = next ? next.start - n.end : Infinity;
    // Cair no fim só conta antes de um silêncio: em notas ligadas é a passagem para a próxima
    const endMove = after > 0.08 ? n.endMove : 0;
    return {
      start: n.start, end: n.end, dur: n.dur, target, cents, endMove,
      ref: ref(n.start + n.dur / 2),
      glide: n.glide, wobble: n.wobble, vibrato: n.vibrato,
      scoop: before > PHRASE_GAP_S ? n.scoop : 0,
      phraseStart: before > PHRASE_GAP_S,
      phraseEnd: after > PHRASE_GAP_S,
      leap: prev && before < 0.25 ? Math.round(n.x - prev.x) : 0,
      outOfKey: !inKey(target, key) && n.dur >= 0.2 && !n.glide,
      grade: n.glide ? 'skip' : gradeCents(cents),
      score: n.glide ? null : centsScore(cents),
    };
  });

  const rated = notes.filter((n) => n.grade !== 'skip');
  const long = rated.filter((n) => n.dur >= LONG_NOTE_S);
  const total = rated.reduce((s, n) => s + n.dur, 0);
  const share = (grade) => (total ? rated.filter((n) => n.grade === grade).reduce((s, n) => s + n.dur, 0) / total : 0);
  const unstable = long.length ? long.filter(isUnstable).length / long.length : 0;
  const error = weightedMean(rated, (n) => Math.abs(n.cents));
  const solid = rated.filter((n) => n.dur >= 0.15).map((n) => n.target);

  return {
    mode, duration, key, notes,
    contour: { midi: track.midi, hop: track.hop, offset: track.offset },
    reference: { ...reference, drift: reference.slope * (rated.length ? rated.at(-1).end - rated[0].start : 0) * 100 },
    phrases: phrasesOf(notes),
    summary: {
      score: overallScore(error, share('miss'), unstable),
      error, unstable,
      bias: weightedMean(rated, (n) => n.cents),
      good: share('good'), near: share('near'), miss: share('miss'),
      low: solid.length ? Math.min(...solid) : null,
      high: solid.length ? Math.max(...solid) : null,
      sung: total,
      count: rated.length,
    },
    quality: qualityOf(track, rated, total, duration, samples),
  };
}

export const isUnstable = (n) => n.dur >= LONG_NOTE_S && (Math.abs(n.endMove) >= 30 || n.wobble >= 30);

function phrasesOf(notes) {
  const out = [];
  notes.forEach((n, i) => {
    if (!i || n.phraseStart) out.push({ start: n.start, end: n.end, first: i, last: i });
    else Object.assign(out.at(-1), { end: n.end, last: i });
  });
  return out;
}

/** O áudio serve para uma análise confiável? problem = null quando sim */
function qualityOf(track, rated, sung, duration, samples) {
  const clear = track.active ? track.voiced / track.active : 0;
  const voicedS = track.voiced * track.hop;
  const steady = voicedS ? rated.filter((n) => n.dur >= 0.2).reduce((s, n) => s + n.dur, 0) / voicedS : 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i += 1) if (Math.abs(samples[i]) >= 0.985) clipped++;
  let problem = null;
  if (track.loud < 0.004) problem = 'silent';
  else if (rated.length < 5 || sung < 3) problem = 'short';
  else if (clear < 0.45) problem = 'mixed';       // instrumental, ruído ou muito eco
  else if (steady < 0.35) problem = 'speech';     // quase nenhuma nota firme
  return { problem, clear, steady, clipped: clipped / Math.max(1, samples.length) > 0.002, duration };
}
