// Transforma as medidas da análise em orientação: padrões, trechos para rever e o que treinar.
// Só funções puras, para poder testar no Node.
import { midiLabel } from './notes.js';
import { weightedMean, isUnstable, LONG_NOTE_S, GOOD_CENTS } from './analysis.js';

const round = Math.round;
const percent = (part, all) => round((part / all) * 100);
const KEY_NAMES = ['Dó', 'Dó♯', 'Ré', 'Mi♭', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Lá♭', 'Lá', 'Si♭', 'Si'];

export const keyText = (key) => (key ? `${KEY_NAMES[key.tonic]} ${key.mode === 'major' ? 'maior' : 'menor'}` : null);

export function verdict(score) {
  if (score >= 8.5) return 'Afinação excelente';
  if (score >= 7) return 'Boa afinação';
  if (score >= 5) return 'No caminho certo';
  return 'Afinação para trabalhar';
}

const rated = (a) => a.notes.filter((n) => n.grade !== 'skip');
const error = (list) => weightedMean(list, (n) => Math.abs(n.cents));
const bias = (list) => weightedMean(list, (n) => n.cents);
const sideOf = (cents) => (cents < 0 ? 'abaixo' : 'acima');

/**
 * Padrões que se repetem na música, do mais importante ao menos.
 * Cada um só aparece com casos suficientes para não ser coincidência.
 * train: vocalizes que ajudam, em ordem de preferência
 */
export function findPatterns(analysis) {
  const notes = rated(analysis);
  const out = [];
  const add = (p) => out.push(p);
  if (notes.length < 8) return out;

  // Quase tudo fora do lugar: detalhes não ajudam, e os padrões seriam coincidência
  // (cantar tudo para o mesmo lado é outro problema, explicado adiante)
  const oneSided = analysis.mode === 'backing' && Math.abs(analysis.summary.bias) >= 20;
  if (analysis.summary.skill < 0.2 && !oneSided) {
    add({
      id: 'lost', title: 'A voz ainda não encaixa no tom', weight: 1, train: ['sustentada', 'tres-notas'],
      text: 'A maior parte das notas ficou longe das notas da música. Neste ponto, vale mais firmar a base do que corrigir trechos.',
      advice: 'Ouça um verso, cante só ele devagar e confira se a sua voz se mistura com a música. Comece com poucas notas e aumente aos poucos.',
    });
    return out;
  }

  // Regiões da voz: terço de cima e terço de baixo da extensão usada na música
  const { low, high } = analysis.summary;
  const blamed = new Set(); // notas já explicadas pela região da voz
  if (high - low >= 7) {
    const third = (high - low) / 3;
    const regions = [
      ['high', 'Agudos', notes.filter((n) => n.target > high - third), 'nos agudos', ['escala-9', 'arpejo-oitava', 'arpejo', 'escala-5'],
        'Abra mais a boca e mantenha o fluxo de ar. Evite empurrar o som ou levantar o queixo.'],
      ['low', 'Graves', notes.filter((n) => n.target < low + third), 'nos graves', ['escala-5', 'tres-notas', 'sustentada'],
        'Não solte o apoio ao descer: mantenha a mesma energia de ar e um som claro, sem empurrar para baixo.'],
    ];
    for (const [id, name, list, where, train, advice] of regions) {
      const rest = notes.filter((n) => !list.includes(n));
      const diff = error(list) - error(rest);
      if (list.length < 4 || rest.length < 4 || error(list) <= GOOD_CENTS - 3 || diff < 6) continue;
      const b = bias(list);
      list.forEach((n) => blamed.add(n));
      const side = Math.abs(b) >= 10 ? `, quase sempre ${sideOf(b)} da nota` : '';
      add({
        id, title: `${name} menos afinados`, weight: diff * Math.min(1, list.length / 10), train, advice,
        text: `Seu erro médio ${where} foi de ${round(error(list))} cents${side}. No resto da música foi de ${round(error(rest))}.`,
      });
    }
  }

  const leaps = notes.filter((n) => Math.abs(n.leap) >= 5 && !blamed.has(n));
  const steps = notes.filter((n) => n.leap && Math.abs(n.leap) <= 2 && !blamed.has(n));
  if (leaps.length >= 4 && steps.length >= 4 && error(leaps) > GOOD_CENTS - 3 && error(leaps) - error(steps) >= 6) {
    add({
      id: 'leaps', title: 'Saltos grandes escapam', weight: error(leaps) - error(steps), train: ['saltos', 'arpejo-oitava', 'arpejo'],
      text: `Depois de saltos de quarta ou mais, o erro médio foi de ${round(error(leaps))} cents. Em notas vizinhas foi de ${round(error(steps))}.`,
      advice: 'Imagine o som da nota de chegada antes de saltar e vá direto nela, sem procurar.',
    });
  }

  const long = notes.filter((n) => n.dur >= LONG_NOTE_S);
  const drops = long.filter((n) => n.endMove <= -25 && n.wobble < 30);
  if (drops.length >= 3 && drops.length / long.length >= 0.25) {
    add({
      id: 'endings', title: 'O final das notas longas cai', weight: 40 * (drops.length / long.length), train: ['sustentada'],
      text: `Aconteceu em ${drops.length} de ${long.length} notas longas. Em média, a voz desceu ${round(-weightedMean(drops, (n) => n.endMove))} cents antes de terminar.`,
      advice: 'Costuma ser falta de ar no fim. Respire antes da frase e guarde ar para sustentar até o corte.',
    });
  }
  const shaky = long.filter((n) => n.wobble >= 30);
  if (shaky.length >= 3 && shaky.length / long.length >= 0.25) {
    add({
      id: 'wobble', title: 'Notas longas oscilam', weight: 30 * (shaky.length / long.length), train: ['sustentada', 'labios'],
      text: `${shaky.length} de ${long.length} notas longas passearam em volta da altura. Isso não é vibrato: o vibrato é regular e não foi contado como erro.`,
      advice: 'Pratique segurar a nota reta, com volume constante, antes de colocar vibrato.',
    });
  }

  const starts = notes.filter((n) => n.phraseStart);
  const scoops = starts.filter((n) => n.scoop <= -70);
  if (scoops.length >= 4 && scoops.length / starts.length >= 0.4) {
    add({
      id: 'scoops', title: 'Você entra por baixo das notas', weight: 14 * (scoops.length / starts.length), train: ['staccato', 'arpejo', 'tres-notas'],
      text: `Em ${scoops.length} de ${starts.length} começos de frase, a voz começou grave e escorregou até a nota. Pode ser um efeito de estilo, e por isso não tirou pontos.`,
      advice: 'Se não for de propósito, pense na altura antes de abrir a boca e ataque já nela.',
    });
  }

  const fast = notes.filter((n) => n.dur < 0.22);
  const slow = notes.filter((n) => n.dur >= 0.3);
  if (fast.length >= 8 && slow.length >= 6 && error(fast) > GOOD_CENTS && error(fast) - error(slow) >= 8) {
    add({
      id: 'fast', title: 'Notas rápidas perdem precisão', weight: 0.7 * (error(fast) - error(slow)), train: ['cromatico', 'escala-9', 'escala-5'],
      text: `Nas notas curtas o erro médio foi de ${round(error(fast))} cents. Nas mais longas foi de ${round(error(slow))}.`,
      advice: 'Cante o trecho em metade da velocidade até todas as notas saírem limpas e só então acelere.',
    });
  }

  const { drift } = analysis.reference;
  if (analysis.mode === 'acapella' && Math.abs(drift) >= 40) {
    add({
      id: 'drift', title: drift < 0 ? 'O tom foi caindo' : 'O tom foi subindo', weight: Math.abs(drift) / 3, train: ['escala-5', 'tres-notas'],
      text: `Do começo ao fim, sua referência ${drift < 0 ? 'desceu' : 'subiu'} cerca de ${round(Math.abs(drift))} cents (100 cents são meio tom). É comum à capela, e cada nota foi avaliada já com esse ajuste.`,
      advice: 'Ensaie com um instrumento ou com o som de uma nota no Afinador e confira o tom no fim de cada parte.',
    });
  }
  const b = analysis.summary.bias;
  if (analysis.mode === 'backing' && Math.abs(b) >= 12) {
    add({
      id: 'bias', title: `Você canta um pouco ${sideOf(b)} da base`, weight: Math.abs(b), train: ['sustentada', 'tres-notas'],
      text: `Na média, suas notas ficaram ${round(Math.abs(b))} cents ${sideOf(b)} da afinação da base.`,
      advice: 'Confira se você ouve bem a base: tirar um lado do fone ajuda a escutar a própria voz.',
    });
  }
  return out.sort((x, y) => y.weight - x.weight);
}

/** O que a pessoa já faz bem */
export function findStrengths(analysis) {
  const notes = rated(analysis);
  const long = notes.filter((n) => n.dur >= LONG_NOTE_S);
  const out = [];
  if (long.length >= 4) {
    const steady = long.filter((n) => !isUnstable(n));
    if (steady.length / long.length >= 0.8) out.push(`Sustentação firme em ${steady.length} de ${long.length} notas longas.`);
    const vibrato = long.filter((n) => n.vibrato);
    if (vibrato.length >= 3) {
      const rate = weightedMean(vibrato, (n) => n.vibrato.rate).toFixed(1).replace('.', ',');
      out.push(`Vibrato regular em ${vibrato.length} notas, com cerca de ${rate} oscilações por segundo.`);
    }
  }
  const { low, high } = analysis.summary;
  const top = notes.filter((n) => n.target > high - (high - low) / 3);
  if (high - low >= 7 && top.length >= 4 && error(top) <= 15) out.push(`Agudos bem afinados, com erro médio de só ${round(error(top))} cents.`);
  const leaps = notes.filter((n) => Math.abs(n.leap) >= 5);
  if (leaps.length >= 4 && error(leaps) <= 15) out.push(`Saltos precisos: ${leaps.length} saltos grandes com erro médio de ${round(error(leaps))} cents.`);
  return out;
}

const severityOf = (n) =>
  (0.5 + Math.min(n.dur, 1.2)) * Math.max(0, Math.abs(n.cents) - GOOD_CENTS) + (n.endMove <= -25 ? Math.min(60, -n.endMove) * 0.4 : 0);
const kindOf = (n) => (Math.abs(n.cents) <= GOOD_CENTS ? 'ending' : n.cents < 0 ? 'flat' : 'sharp');

/** Os trechos que mais pedem atenção, em ordem de importância */
export function findMoments(analysis, max = 5) {
  const { notes } = analysis;
  const used = new Set();
  const out = [];
  const order = notes.map((n, i) => ({ n, i, s: n.grade === 'skip' ? 0 : severityOf(n) })).sort((a, b) => b.s - a.s);
  const seen = {};
  while (out.length < max) {
    // Cada repetição do mesmo tipo de erro pesa menos, para a lista mostrar problemas diferentes
    let pick = null;
    for (const c of order) {
      if (c.s < 3) break;
      if (used.has(c.i)) continue;
      const value = c.s * 0.6 ** (seen[kindOf(c.n)] || 0);
      if (!pick || value > pick.value) pick = { ...c, value };
    }
    if (!pick) break;
    const { n, i, s } = pick;
    seen[kindOf(n)] = (seen[kindOf(n)] || 0) + 1;
    // Estende pela frase, sem passar de ~2,5 s para cada lado
    let a = i;
    let b = i;
    while (a > 0 && !notes[a].phraseStart && !used.has(a - 1) && n.start - notes[a - 1].start < 2.5) a--;
    while (b < notes.length - 1 && !notes[b + 1].phraseStart && !used.has(b + 1) && notes[b + 1].end - n.end < 2.5) b++;
    for (let k = a; k <= b; k++) used.add(k);
    const list = notes.slice(a, b + 1).filter((x) => x.grade !== 'skip');
    out.push({ start: notes[a].start, end: notes[b].end, worst: i, severity: s, notes: list, text: describe(n, list) });
  }
  return out;
}

function describe(worst, list) {
  const name = midiLabel(worst.target).pt;
  const parts = [];
  if (Math.abs(worst.cents) > GOOD_CENTS) parts.push(`${name} saiu ${round(Math.abs(worst.cents))} cents ${sideOf(worst.cents)}`);
  if (worst.endMove <= -25) parts.push(`${parts.length ? 'e' : `${name} estava no lugar, mas`} caiu ${round(-worst.endMove)} cents no final`);
  let text = `${parts.join(' ')}.`;
  const off = list.filter((n) => n !== worst && n.grade !== 'good');
  if (off.length) {
    const same = off.every((n) => Math.sign(n.cents) === Math.sign(worst.cents));
    text += off.length === 1
      ? ` Outra nota do trecho também ficou ${sideOf(off[0].cents)}.`
      : ` Outras ${off.length} notas do trecho também ficaram ${same ? sideOf(worst.cents) : 'fora do centro'}.`;
  }
  return text;
}

/** A frase mais afinada da música, ou null */
export function bestPhrase(analysis) {
  let best = null;
  for (const p of analysis.phrases) {
    const list = analysis.notes.slice(p.first, p.last + 1).filter((n) => n.grade !== 'skip');
    if (list.length < 4 || list.some((n) => n.grade === 'miss')) continue;
    const e = error(list);
    if (e <= 15 && (!best || e < best.error)) best = { start: p.start, end: p.end, error: e, count: list.length };
  }
  return best;
}

/** Relatório completo a partir da análise */
export function coach(analysis) {
  return {
    verdict: verdict(analysis.summary.score),
    key: keyText(analysis.key),
    patterns: findPatterns(analysis),
    strengths: findStrengths(analysis),
    moments: findMoments(analysis),
    best: bestPhrase(analysis),
    outOfKey: analysis.key ? analysis.notes.filter((n) => n.outOfKey) : [],
    inTunePercent: percent(analysis.summary.good, 1),
  };
}
