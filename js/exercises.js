// Motor dos vocalizes: catálogo, transposição, linha do tempo e pontuação.
// Só funções puras: nada de DOM ou áudio aqui, para poder testar no Node.
import { median } from './notes.js';

// tolerance em cents; starsNeeded: estrelas somadas no nível anterior para abrir
export const LEVELS = {
  1: { name: 'Primeiros passos', tolerance: 50 },
  2: { name: 'Base', tolerance: 35, starsNeeded: 4 },
  3: { name: 'Extensão', tolerance: 25, starsNeeded: 4 },
  4: { name: 'Desafio', tolerance: 15, starsNeeded: 6 },
};

/*
 * steps: semitons a partir da nota de partida. Um par [de, até] é uma nota deslizante (glissando).
 * dur: segundos por nota · gap: pausa depois de cada nota (staccato)
 * tolerance: substitui a do nível · pitch: opções da detecção de altura
 */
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
    // A vibração faz a altura oscilar: aceita leituras menos limpas
    pitch: { threshold: 0.3 },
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
  {
    id: 'arpejo-oitava', level: 3, name: 'Arpejo de oitava', syllable: 'iá', steps: [0, 4, 7, 12, 7, 4, 0], dur: 0.6,
    tip: 'Na nota de cima, abra mais a boca em vez de esticar o pescoço.',
  },
  {
    id: 'escala-9', level: 3, name: 'Escala de 9 notas', syllable: 'a',
    steps: [0, 2, 4, 5, 7, 9, 11, 12, 14, 12, 11, 9, 7, 5, 4, 2, 0], dur: 0.4,
    tip: 'Uma respiração só para subir e descer. Economize o ar no começo.',
  },
  {
    id: 'sirene', level: 3, name: 'Sirene', syllable: 'uuu', steps: [[0, 12], [12, 0]], dur: 2.2, tolerance: 40,
    tip: 'Deslize sem degraus, como uma sirene, acompanhando a linha.',
  },
  {
    id: 'saltos', level: 4, name: 'Saltos de 5ª e 8ª', syllable: 'iê', steps: [0, 7, 0, 12, 0], dur: 0.6,
    tip: 'Ouça a nota de chegada na cabeça antes de saltar.',
  },
  {
    id: 'cromatico', level: 4, name: 'Escala cromática', syllable: 'lu',
    steps: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0], dur: 0.35,
    tip: 'De meio em meio tom: passos pequenos e precisos, sem escorregar.',
  },
  {
    id: 'staccato', level: 4, name: 'Staccato', syllable: 'ha', steps: [0, 4, 7, 12, 7, 4, 0], dur: 0.25, gap: 0.2,
    tip: 'Notas curtas e soltas, com um impulso da barriga em cada uma.',
  },
];

/** Notas do vocalize como segmentos { from, to } (iguais quando a nota é parada) */
export const segmentsOf = (vocalize) =>
  vocalize.steps.map((s) => (Array.isArray(s) ? { from: s[0], to: s[1] } : { from: s, to: s }));

export const spanOf = (vocalize) => Math.max(...segmentsOf(vocalize).flatMap((s) => [s.from, s.to]));

export const toleranceOf = (vocalize) => vocalize.tolerance ?? LEVELS[vocalize.level].tolerance;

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

/** O vocalize passa dos limites confortáveis dessa voz? (só acontece com uma repetição) */
export function exceedsRange(vocalize, { low, high }) {
  return spanOf(vocalize) > Math.floor(high) - Math.ceil(low) - 2 * EDGE;
}

/**
 * Monta a sequência de notas do exercício.
 * - 'phones' (com fone): nota de partida, depois o app canta junto com a pessoa
 * - 'echo' (sem fone): o app canta o trecho e fica em silêncio enquanto a pessoa repete
 * Cada evento tem midi (início) e midiEnd (fim; diferente só no glissando).
 * @returns {{ events: object[], total: number }} tempos em segundos
 */
export function buildTimeline(vocalize, roots, mode) {
  const events = [];
  const segments = segmentsOf(vocalize);
  const gap = vocalize.gap || 0;
  let t = 1;
  roots.forEach((root, key) => {
    const add = (type, from, to, dur, audible, index = 0) => {
      events.push({ id: events.length, type, midi: root + from, midiEnd: root + to, start: t, dur, audible, key, index, root });
      t += dur;
    };
    const phrase = (type, audible) => segments.forEach((s, i) => {
      add(type, s.from, s.to, vocalize.dur, audible, i);
      if (i < segments.length - 1) t += gap;
    });
    if (mode === 'phones') {
      add('listen', segments[0].from, segments[0].from, 0.9, true);
      t += 0.5;
    } else {
      phrase('listen', true);
      t += 0.7; // espera o som do alto-falante sumir
    }
    phrase('sing', mode === 'phones');
    t += 0.8; // respiração
  });
  return { events, total: t };
}

/** Nota alvo de um evento no instante t (no glissando, ela muda com o tempo) */
export function targetAt(e, t) {
  if (e.midiEnd == null || e.midiEnd === e.midi) return e.midi;
  const k = Math.max(0, Math.min(1, (t - e.start) / e.dur));
  return e.midi + (e.midiEnd - e.midi) * k;
}

/** Evento ativo no instante t (ou null) */
export const eventAt = (events, t) => events.find((e) => t >= e.start && t < e.start + e.dur) || null;

/**
 * Fase no instante t: 'listen', 'sing' ou 'rest'.
 * As pausas curtas do staccato continuam valendo como 'sing', para a tela não piscar "Respire".
 */
export function phaseAt(events, t) {
  const now = eventAt(events, t);
  if (now) return now.type;
  const prev = events.findLast((e) => e.start + e.dur <= t);
  const next = events.find((e) => e.start > t);
  if (prev && next && prev.key === next.key && prev.type === next.type && next.start - (prev.start + prev.dur) < 0.5) {
    return prev.type;
  }
  return 'rest';
}

const PERFECT = 10;         // cents: daqui para dentro vale nota cheia
const AT_TOLERANCE = 0.6;   // proximidade no limite da tolerância do nível
const FULL_COVERAGE = 0.85; // segurar afinado 85% do tempo já vale a nota inteira
const MAX_FRAME = 0.1;      // s: um quadro atrasado não conta como tempo segurando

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

/** Janela da nota que vale ponto: o começo é a transição da anterior e não conta */
export const scoringWindow = (note) => ({ from: note.start + Math.min(0.25, note.dur * 0.3), to: note.start + note.dur });

/**
 * Trechos da nota com a qualidade da voz em cada momento, para pintar a barra.
 * @returns {{ from: number, to: number, grade: string|null, near: number, cents: number|null }[]}
 */
export function strips(note, frames, tolerance, until = Infinity) {
  const { from, to } = scoringWindow(note);
  const end = Math.min(to, until);
  const inside = frames.filter((f) => f.t >= from && f.t < end);
  return inside.map((f, i) => {
    const next = i + 1 < inside.length ? inside[i + 1].t : end;
    const span = { from: f.t, to: Math.min(next, f.t + MAX_FRAME) };
    if (f.midi == null) return { ...span, grade: null, near: 0, cents: null };
    const cents = (f.midi - targetAt(note, f.t)) * 100;
    const near = closeness(cents, tolerance);
    return { ...span, grade: gradeOf(near), near, cents };
  });
}

/**
 * Pontua uma nota pelo TEMPO que a voz ficou nela: cada instante vale pela proximidade,
 * e silêncio ou nota errada valem zero. Bater a nota de passagem não basta.
 * @param {{ start: number, dur: number, midi: number, midiEnd?: number }} note
 * @param {{ t: number, midi: number|null }[]} frames leituras do microfone (null = sem voz)
 * @param {number} tolerance em cents
 * @returns {{ score: number, hold: number, cents: number|null, grade: string }}
 *   score de 0 a 1; hold = fração do tempo segurando dentro da tolerância
 */
export function scoreNote(note, frames, tolerance) {
  const { from, to } = scoringWindow(note);
  const window = to - from;
  const parts = strips(note, frames, tolerance);
  const voiced = parts.filter((p) => p.cents != null);
  if (!voiced.length) return { score: 0, hold: 0, cents: null, grade: 'miss' };

  const time = (p) => p.to - p.from;
  const voicedTime = voiced.reduce((sum, p) => sum + time(p), 0);
  const weighted = voiced.reduce((sum, p) => sum + p.near * time(p), 0);
  const held = voiced.filter((p) => Math.abs(p.cents) <= tolerance).reduce((sum, p) => sum + time(p), 0);
  // Tempo: só a parte segurada perto da nota soma ponto (a folga de 85% perdoa ataque e respiração).
  // Afinação: a nota nunca passa da proximidade média, então segurar desafinado não vira nota alta.
  const score = Math.min(weighted / voicedTime, weighted / (window * FULL_COVERAGE));
  return {
    score,
    hold: Math.min(1, held / window),
    cents: median(voiced.map((p) => p.cents)),
    grade: gradeOf(score),
  };
}

/** Resumo do exercício a partir das notas pontuadas */
export function summarize(results) {
  if (!results.length) return { score: 0, stars: 0, tendency: null, hold: 0 };
  const score = results.reduce((sum, r) => sum + r.score, 0) / results.length;
  const hold = results.reduce((sum, r) => sum + (r.hold || 0), 0) / results.length;
  const stars = score >= 0.85 ? 3 : score >= 0.7 ? 2 : score >= 0.5 ? 1 : 0;
  // Só notas próximas do alvo dizem algo sobre a tendência de afinação
  const close = results.filter((r) => r.cents != null && Math.abs(r.cents) <= 100).map((r) => r.cents);
  return { score, stars, hold, tendency: close.length ? Math.round(median(close)) : null };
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
