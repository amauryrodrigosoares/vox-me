// Análise vocal: do áudio (só voz) às notas cantadas e à afinação de cada uma.
// Só funções puras: roda no Web Worker e também no Node, para testes.
import { detectPitch } from './pitch.js';
import { freqToMidi, median } from './notes.js';
import { findKeyInChroma, inKey } from './scale.js';
import { findReference, offsetAt, belongs, targetFor, creditOf, chanceLevel, beyondChance, localSkill } from './reference.js';
import { leakage } from './backing.js';

export const ANALYSIS_RATE = 16000; // Hz: basta para a voz e deixa a análise rápida
const HOP_S = 0.01;
const FRAME = 1024;                 // 64 ms
const GAP_S = 0.06;                 // silêncio maior que isso separa notas
const PHRASE_GAP_S = 0.35;          // silêncio maior que isso separa frases
const LOWEST = 34;                  // estados do segmentador, em MIDI
const HIGHEST = 92;

export const GOOD_CENTS = 25;       // até aqui, afinado
export const NEAR_CENTS = 45;       // até aqui, um pouco fora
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

/* ----------------------------------------------------------- 4. tom e finais */

/** Tom provável, ou null quando não dá para ter confiança */
function findKey(notes) {
  if (notes.length < 12) return null;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((Math.round(n.x) % 12) + 12) % 12] += weightOf(n);
  return findKeyInChroma(hist);
}

/**
 * Quando a voz cai muito no fim, a queda parece uma nota nova, mais grave.
 * Se ela é curta, vem antes de um silêncio e não faz parte do tom, volta a ser o final da nota.
 */
function joinFalls(raw, isIn) {
  const out = [];
  raw.forEach((n, i) => {
    const prev = out.at(-1);
    const next = raw[i + 1];
    const step = prev ? n.x - prev.x : 0;
    const falling = prev && n.start - prev.end <= GAP_S && (!next || next.start - n.end > 0.08)
      && step < 0 && step > -1.7 && n.dur < 0.4 && n.dur < prev.dur * 0.6;
    if (!falling || !(n.glide || !isIn(n.x, n.start))) { out.push(n); return; }
    const joined = { frames: [...prev.frames, ...n.frames], lead: prev.lead, start: prev.start, end: n.end, dur: n.end - prev.start };
    out[out.length - 1] = { ...joined, ...measure(joined) };
  });
  return out;
}

/* ------------------------------------------------------------- 5. avaliação */

export const gradeCents = (cents) => (Math.abs(cents) <= GOOD_CENTS ? 'good' : Math.abs(cents) <= NEAR_CENTS ? 'near' : 'miss');

const TRUST = 0.3; // acerto além da sorte que um trecho precisa ter para uma nota contar como afinada

/** Nota geral de 0 a 10: só vale o que passa da sorte. Finais e sustentação instáveis descontam à parte. */
export const overallScore = (skill, unstable = 0) => clamp(10 * skill ** 0.6 - 1.5 * unstable, 0, 10);

/**
 * @param {Float32Array} samples áudio mono, só com a voz
 * @param {object} options
 *   mode: 'acapella' compara a pessoa com ela mesma; 'backing' com a afinação da base
 *   backing: resultado de analyzeBacking, quando o app conhece a base
 *   base: áudio da base, quando a voz foi gravada junto com ela aqui no app
 */
export function analyze(samples, sampleRate, { mode = 'acapella', backing = null, base = null } = {}, onProgress) {
  const track = trackPitch(samples, sampleRate, onProgress);
  const duration = samples.length / sampleRate;
  const options = { mode, backing, synced: !!base };
  const build = (ref) => withLeads(segment(track, (t) => offsetAt(ref, t))).map((n) => ({ ...n, ...measure(n) }));
  const pointsOf = (list) => {
    const out = [];
    let end = -Infinity;
    for (const n of list) {
      if (!n.glide) out.push({ t: n.start + n.dur / 2, midi: n.center, w: weightOf(n), opens: n.start - end > PHRASE_GAP_S });
      end = n.end;
    }
    return out;
  };

  // Primeira passada acha a referência; a segunda divide as notas já com ela
  const flat = { points: [{ t: 0, offset: backing?.tuning ?? 0 }] };
  let reference = findReference(pointsOf(build(flat)), options);
  let raw = build(reference);
  reference = findReference(pointsOf(raw), options);
  const place = (n) => ({ ...n, x: n.center - offsetAt(reference, n.start + n.dur / 2) });
  raw = raw.map(place);
  let key = backing?.key || findKey(raw.filter((n) => !n.glide));
  const isIn = (m, t) => belongs(m, t, reference, options, key);
  raw = joinFalls(raw, isIn).map(place);

  const points = pointsOf(raw);
  const chance = chanceLevel(points, options);

  const notes = raw.map((n, i) => {
    const middle = n.start + n.dur / 2;
    const target = targetFor(n.x, (m) => isIn(m, middle));
    const cents = (n.x - target) * 100;
    const prev = raw[i - 1];
    const next = raw[i + 1];
    const before = prev ? n.start - prev.end : Infinity;
    const after = next ? next.start - n.end : Infinity;
    // Cair no fim só conta antes de um silêncio: em notas ligadas é a passagem para a próxima
    const endMove = after > 0.08 ? n.endMove : 0;
    return {
      start: n.start, end: n.end, dur: n.dur, target, cents, endMove,
      ref: offsetAt(reference, middle),
      glide: n.glide, wobble: n.wobble, vibrato: n.vibrato,
      scoop: before > PHRASE_GAP_S ? n.scoop : 0,
      phraseStart: before > PHRASE_GAP_S,
      phraseEnd: after > PHRASE_GAP_S,
      leap: prev && before < 0.25 ? Math.round(n.x - prev.x) : 0,
      outOfKey: !!key && !isIn(target, middle) && n.dur >= 0.2 && !n.glide,
      grade: n.glide ? 'skip' : gradeCents(cents),
      lucky: false,
    };
  });

  const rated = notes.filter((n) => n.grade !== 'skip');
  // Nota perto do alvo num trecho em que quase nada encaixa: foi coincidência
  localSkill(rated.map((n) => ({ t: n.start + n.dur / 2, w: weightOf(n), cents: n.cents })), chance.mean).forEach((s, i) => {
    if (s < TRUST && rated[i].grade === 'good') { rated[i].grade = 'near'; rated[i].lucky = true; }
  });
  const long = rated.filter((n) => n.dur >= LONG_NOTE_S);
  const total = rated.reduce((s, n) => s + n.dur, 0);
  const share = (grade) => (total ? rated.filter((n) => n.grade === grade).reduce((s, n) => s + n.dur, 0) / total : 0);
  const unstable = long.length ? long.filter(isUnstable).length / long.length : 0;
  const solid = rated.filter((n) => n.dur >= 0.15).map((n) => n.target);
  const credit = weightedMean(rated, (n) => creditOf(n.cents));
  const skill = beyondChance(credit, chance.mean);
  // Diferença para a sorte, em desvios padrão: abaixo de 3 não dá para afirmar que há um tom
  const evidence = (credit - chance.mean) / Math.max(0.01, chance.spread);
  if (evidence < 3 && !backing) key = null;
  const offsets = reference.points.map((p) => p.offset);
  const edge = Math.max(1, Math.round(offsets.length * 0.1)); // compara os 10% do começo com os do fim

  return {
    mode, duration, key, notes,
    known: !!backing, // o app conhece a base
    contour: { midi: track.midi, hop: track.hop, offset: track.offset },
    reference: { ...reference, offset: median(offsets), drift: (median(offsets.slice(-edge)) - median(offsets.slice(0, edge))) * (100 / 0.9) },
    phrases: phrasesOf(notes),
    summary: {
      score: overallScore(skill, unstable),
      skill, evidence, unstable,
      error: weightedMean(rated, (n) => Math.abs(n.cents)),
      bias: weightedMean(rated, (n) => n.cents),
      good: share('good'), near: share('near'), miss: share('miss'),
      low: solid.length ? Math.min(...solid) : null,
      high: solid.length ? Math.max(...solid) : null,
      sung: total,
      count: rated.length,
    },
    quality: qualityOf(track, rated, total, duration, samples, {
      lost: mode === 'acapella' && (evidence < 3 || skill < 0.2),
      leak: base ? leakage(samples, base) : 0,
    }),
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
function qualityOf(track, rated, sung, duration, samples, { lost, leak }) {
  const clear = track.active ? track.voiced / track.active : 0;
  const voicedS = track.voiced * track.hop;
  const steady = voicedS ? rated.filter((n) => n.dur >= 0.2).reduce((s, n) => s + n.dur, 0) / voicedS : 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i += 1) if (Math.abs(samples[i]) >= 0.985) clipped++;
  let problem = null;
  if (track.loud < 0.004) problem = 'silent';
  else if (rated.length < 5 || sung < 3) problem = 'short';
  else if (leak > 0.04) problem = 'leak';         // a base saiu no alto-falante
  else if (clear < 0.45) problem = 'mixed';       // instrumental, ruído ou muito eco
  else if (steady < 0.35) problem = 'speech';     // quase nenhuma nota firme
  else if (lost) problem = 'lost';                // à capela e sem um tom reconhecível
  return { problem, clear, steady, leak, clipped: clipped / Math.max(1, samples.length) > 0.002, duration };
}
