// Referência de afinação: com o que comparar cada nota cantada, e quanto disso seria sorte.
// Sempre existe um semitom por perto, então "perto de uma nota" sozinho não prova afinação:
// aqui o acerto só vale pelo que passa do que notas ao acaso conseguiriam.
import { inKey, inMajor } from './scale.js';
import { fitsBacking } from './backing.js';

const STEP = 0.05;                 // resolução da referência, em semitons
const STATES = Math.round(12 / STEP);
const SIGMA = 0.22;                // erro típico de quem canta afinado, em semitons
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Custo de uma nota a uma dada distância da tônica, para uma escala maior (ou a menor relativa) */
const COST = Float64Array.from({ length: STATES }, (_, i) => {
  const x = i * STEP;
  let p = 0.2 / 12;
  for (let d = 0; d <= 12; d++) p += (inMajor(d, 0) ? 0.76 / 7 : 0.04 / 5) * Math.exp(-((x - d) ** 2) / (2 * SIGMA ** 2)) / (SIGMA * 2.507);
  return -Math.log(p);
});
const costOf = (x) => COST[((Math.round(x / STEP) % STATES) + STATES) % STATES];
const importance = (p) => clamp(p.w / 0.4, 0.3, 2);

/**
 * À capela: acha a escala e a afinação da própria pessoa, deixando a referência
 * andar um pouco, sobretudo entre as frases, como acontece com qualquer cantor.
 * @param {{ t: number, midi: number, w: number, opens: boolean }[]} points
 */
function followVoice(points) {
  let cost = new Float64Array(STATES);
  const back = [];
  points.forEach((p, k) => {
    const next = new Float64Array(STATES);
    const from = new Int16Array(STATES);
    const loose = p.opens ? 0.07 : 0.022;
    const reach = p.opens ? 4 : 1;
    for (let s = 0; s < STATES; s++) {
      let best = Infinity;
      for (let j = k ? -reach : 0; j <= (k ? reach : 0); j++) {
        const o = (s + j + STATES) % STATES;
        const c = cost[o] + (j * STEP) ** 2 / (2 * loose ** 2);
        if (c < best) { best = c; from[s] = o; }
      }
      next[s] = best + importance(p) * costOf(p.midi - s * STEP);
    }
    back.push(from);
    cost = next;
  });
  let s = 0;
  for (let k = 1; k < STATES; k++) if (cost[k] < cost[s]) s = k;
  const path = [];
  for (let i = points.length - 1; i >= 0; i--) { path[i] = s * STEP; s = back[i][s]; }
  for (let i = 1; i < path.length; i++) path[i] += 12 * Math.round((path[i - 1] - path[i]) / 12);
  const tonic = Math.round([...path].sort((a, b) => a - b)[path.length >> 1]);
  return { tonic: ((tonic % 12) + 12) % 12, offsets: path.map((v) => v - tonic) };
}

/** Afinação fixa: só falta achar a escala que melhor explica as notas */
function pickScale(points, tuning) {
  let best = { cost: Infinity, tonic: 0 };
  for (let tonic = 0; tonic < 12; tonic++) {
    const cost = points.reduce((s, p) => s + importance(p) * costOf(p.midi - tuning - tonic), 0);
    if (cost < best.cost) best = { cost, tonic };
  }
  return best.tonic;
}

/** @returns {{ tonic: number|null, points: { t: number, offset: number }[] }} */
export function findReference(points, { mode, backing }) {
  if (backing) {
    const tonic = backing.key ? null : pickScale(points, backing.tuning);
    return { tonic, points: [{ t: 0, offset: backing.tuning }] };
  }
  if (!points.length) return { tonic: null, points: [{ t: 0, offset: 0 }] };
  if (mode === 'backing') return { tonic: pickScale(points, 0), points: [{ t: 0, offset: 0 }] };
  const { tonic, offsets } = followVoice(points);
  return { tonic, points: points.map((p, i) => ({ t: p.t, offset: offsets[i] })) };
}

/** Desvio da referência, em semitons, em relação a Lá = 440 Hz no instante t */
export function offsetAt({ points }, t) {
  if (t <= points[0].t) return points[0].offset;
  let lo = 0;
  let hi = points.length - 1;
  if (t >= points[hi].t) return points[hi].offset;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (points[m].t <= t) lo = m; else hi = m; }
  const a = points[lo];
  const b = points[hi];
  return a.offset + ((b.offset - a.offset) * (t - a.t)) / (b.t - a.t || 1);
}

/** A nota pertence à escala (ou ao acorde da base) naquele instante? */
export function belongs(midi, t, { tonic }, { backing, synced }, key = null) {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  if (backing && synced) return fitsBacking(backing, pc, t);
  if (backing?.key) return inKey(pc, backing.key);
  return tonic == null || inMajor(pc, tonic) || (!!key && inKey(pc, key));
}

/**
 * Nota pretendida: a mais próxima da escala. Uma nota de fora só é aceita
 * quando a voz está claramente nela (75 cents ou mais longe da escala).
 */
export function targetFor(x, isIn) {
  let best = null;
  for (let m = Math.floor(x) - 1; m <= Math.ceil(x) + 1; m++) {
    const cost = Math.abs(x - m) + (isIn(m) ? 0 : 0.5);
    if (!best || cost < best.cost) best = { cost, m };
  }
  return best.m;
}

/** Quanto uma nota conta como acerto: 1 no centro, 0,5 perto de 33 cents */
export const creditOf = (cents) => Math.exp(-((cents / 28) ** 2) / 2);

const SURROGATES = 24;

/**
 * Acerto esperado por sorte: as mesmas notas, com alturas embaralhadas, passam
 * pela mesma avaliação (inclusive a busca da melhor referência).
 */
export function chanceLevel(points, options) {
  let seed = 12345;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const results = [];
  for (let k = 0; k < SURROGATES; k++) {
    const fake = points.map((p) => ({ ...p, midi: p.midi + (rnd() - 0.5) * 3 }));
    results.push(averageCredit(fake, findReference(fake, options), options));
  }
  const mean = results.reduce((a, b) => a + b, 0) / SURROGATES;
  const spread = Math.sqrt(results.reduce((s, v) => s + (v - mean) ** 2, 0) / SURROGATES);
  return { mean, spread };
}

function averageCredit(points, reference, options) {
  let sum = 0;
  let total = 0;
  for (const p of points) {
    const x = p.midi - offsetAt(reference, p.t);
    const target = targetFor(x, (m) => belongs(m, p.t, reference, options));
    sum += p.w * creditOf((x - target) * 100);
    total += p.w;
  }
  return total ? sum / total : 0;
}

const FULL = 0.95; // crédito médio de quem canta muito bem

/** Acerto além da sorte, de 0 (ao acaso) a 1 */
export const beyondChance = (credit, chance) => clamp((credit - chance) / (FULL - chance), 0, 1);

/**
 * Acerto além da sorte em volta de cada nota (janela de alguns segundos).
 * Uma nota perto do alvo no meio de um trecho perdido é coincidência, não afinação.
 */
export function localSkill(notes, chance) {
  const REACH = 5;
  return notes.map((n) => {
    let sum = 0;
    let total = 0;
    for (const o of notes) {
      const d = Math.abs(o.t - n.t);
      if (d > REACH * 3) continue;
      const w = o.w * Math.exp(-((d / REACH) ** 2) / 2);
      sum += w * creditOf(o.cents);
      total += w;
    }
    // Poucas notas em volta não bastam para dizer nada: puxa para a média da sorte
    return beyondChance((sum + 0.3 * chance) / (total + 0.3), chance);
  });
}
