// Motor dos vocalizes: catálogo, transposição, linha do tempo e pontuação.
// Só funções puras: nada de DOM ou áudio aqui, para poder testar no Node.
import { median } from './notes.js';

export const LEVELS = {
  1: { name: 'Primeiros passos', tolerance: 50 },
  2: { name: 'Base', tolerance: 35, starsNeeded: 4 }, // estrelas somadas no nível 1
};

// steps: semitons a partir da nota de partida; dur: segundos por nota
export const VOCALIZES = [
  {
    id: 'sustentada', level: 1, name: 'Nota sustentada', syllable: 'á', steps: [0], dur: 4,
    tip: 'Respire fundo e segure a nota parada, com volume constante.',
  },
  {
    id: 'tres-notas', level: 1, name: 'Três notas', syllable: 'mi', steps: [0, 2, 4, 2, 0], dur: 0.8,
    tip: 'Dó-ré-mi-ré-dó. Ligue uma nota na outra, sem pausa.',
  },
  {
    id: 'labios', level: 1, name: 'Vibração de lábios', syllable: 'brrr', steps: [0, 4, 0], dur: 1.2,
    tip: 'Solte os lábios e faça “brrr” com som. Se não vibrar, use “vu”.',
  },
  {
    id: 'escala-5', level: 2, name: 'Escala de 5 notas', syllable: 'ma', steps: [0, 2, 4, 5, 7, 5, 4, 2, 0], dur: 0.6,
    tip: 'Suba e desça mantendo o mesmo volume em todas as notas.',
  },
  {
    id: 'arpejo', level: 2, name: 'Arpejo', syllable: 'nô', steps: [0, 4, 7, 4, 0], dur: 0.75,
    tip: 'Os saltos pedem apoio: pense na nota antes de cantar.',
  },
];

export const spanOf = (vocalize) => Math.max(...vocalize.steps);

const EDGE = 2;        // semitons de folga em cada ponta da extensão
const SHORT_KEYS = 5;  // quantos tons sobem na versão curta

/**
 * Notas de partida de cada repetição: sobe de meio em meio tom e depois desce,
 * sem chegar perto dos limites da voz.
 */
export function buildRoots(vocalize, { low, high }, length = 'short') {
  const span = spanOf(vocalize);
  const first = Math.ceil(low) + EDGE;
  const last = Math.floor(high) - EDGE - span;
  // Extensão pequena demais para transpor: uma repetição só, no meio da voz
  if (last < first) return [Math.round((low + high - span) / 2)];

  let up = [];
  for (let r = first; r <= last; r++) up.push(r);
  if (length === 'short' && up.length > SHORT_KEYS) {
    const from = Math.floor((up.length - SHORT_KEYS) / 2);
    up = up.slice(from, from + SHORT_KEYS);
  }
  return [...up, ...up.slice(0, -1).reverse()];
}

/**
 * Monta a sequência de notas do exercício.
 * - 'phones' (com fone): nota de partida, depois o app canta junto com a pessoa
 * - 'echo' (sem fone): o app canta o trecho e fica em silêncio enquanto a pessoa repete
 * @returns {{ events: object[], total: number }} tempos em segundos
 */
export function buildTimeline(vocalize, roots, mode) {
  const events = [];
  let t = 1;
  roots.forEach((root, key) => {
    const add = (type, midi, dur, audible, index = 0) => {
      events.push({ id: events.length, type, midi, start: t, dur, audible, key, index, root });
      t += dur;
    };
    if (mode === 'phones') {
      add('listen', root, 0.9, true);
      t += 0.5;
    } else {
      vocalize.steps.forEach((s, i) => add('listen', root + s, vocalize.dur, true, i));
      t += 0.7; // espera o som do alto-falante sumir
    }
    vocalize.steps.forEach((s, i) => add('sing', root + s, vocalize.dur, mode === 'phones', i));
    t += 0.8; // respiração
  });
  return { events, total: t };
}

/** Evento ativo no instante t (ou null) */
export const eventAt = (events, t) => events.find((e) => t >= e.start && t < e.start + e.dur) || null;

const PERFECT = 10;        // cents: daqui para dentro vale nota cheia
const AT_TOLERANCE = 0.6;  // proximidade no limite da tolerância do nível
const FULL_COVERAGE = 0.85; // cantar 85% da duração já conta como a nota inteira

/**
 * Proximidade entre a voz e a nota alvo, de 0 a 1.
 * Cheia até 10 cents, 0,6 no limite da tolerância e zero no dobro dela.
 */
export function closeness(cents, tolerance) {
  const c = Math.abs(cents);
  if (c <= PERFECT) return 1;
  if (c <= tolerance) return 1 - (1 - AT_TOLERANCE) * ((c - PERFECT) / (tolerance - PERFECT));
  return Math.max(0, AT_TOLERANCE * (2 - c / tolerance));
}

export const gradeOf = (score) => (score >= 0.7 ? 'good' : score >= 0.4 ? 'near' : 'miss');

/**
 * Pontua uma nota pela proximidade média da voz, descontando o tempo em silêncio.
 * @param {{ start: number, dur: number, midi: number }} note
 * @param {{ t: number, midi: number|null }[]} frames leituras do microfone (null = sem voz)
 * @param {number} tolerance em cents
 * @returns {{ score: number, cents: number|null, grade: string }} score de 0 a 1
 */
export function scoreNote(note, frames, tolerance) {
  // O começo da nota é a transição da anterior: não conta
  const from = note.start + Math.min(0.25, note.dur * 0.3);
  const to = note.start + note.dur;
  const inside = frames.filter((f) => f.t >= from && f.t < to);
  const voiced = inside.filter((f) => f.midi != null);
  if (!voiced.length) return { score: 0, cents: null, grade: 'miss' };

  const off = voiced.map((f) => (f.midi - note.midi) * 100);
  const near = off.reduce((sum, c) => sum + closeness(c, tolerance), 0) / off.length;
  const score = near * Math.min(1, voiced.length / inside.length / FULL_COVERAGE);
  return { score, cents: median(off), grade: gradeOf(score) };
}

/** Resumo do exercício a partir das notas pontuadas */
export function summarize(results) {
  if (!results.length) return { score: 0, stars: 0, tendency: null };
  const score = results.reduce((sum, r) => sum + r.score, 0) / results.length;
  const stars = score >= 0.85 ? 3 : score >= 0.7 ? 2 : score >= 0.5 ? 1 : 0;
  // Só notas próximas do alvo dizem algo sobre a tendência de afinação
  const close = results.filter((r) => r.cents != null && Math.abs(r.cents) <= 100).map((r) => r.cents);
  return { score, stars, tendency: close.length ? Math.round(median(close)) : null };
}

/** 0.873 -> "8,7" (arredonda para baixo: 10 só para quem fez 10) */
export const gradeText = (score) => {
  const n = Math.floor(score * 100 + 1e-6) / 10;
  return n >= 10 ? '10' : n.toFixed(1).replace('.', ',');
};

export const levelStars = (level, best) =>
  VOCALIZES.filter((v) => v.level === level).reduce((n, v) => n + (best[v.id]?.stars || 0), 0);

export function isUnlocked(level, best) {
  const need = LEVELS[level].starsNeeded;
  return !need || levelStars(level - 1, best) >= need;
}
