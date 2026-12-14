// Classificações vocais e suas extensões típicas (aproximadas, padrão de canto erudito/coral).
import { noteToMidi } from './notes.js';

const t = (id, name, low, high, color, desc) => ({
  id, name, color, desc, lowName: low, highName: high, low: noteToMidi(low), high: noteToMidi(high),
});

export const VOICE_TYPES = {
  M: [
    t('baixo', 'Baixo', 'E2', 'E4', '#6c8cff',
      'A voz masculina mais grave. Som profundo, escuro e encorpado.'),
    t('baritono', 'Barítono', 'A2', 'A4', '#3fc6b0',
      'A voz masculina mais comum. Timbre quente e equilibrado, entre o grave e o agudo.'),
    t('tenor', 'Tenor', 'C3', 'C5', '#ffb547',
      'A voz masculina mais aguda. Som brilhante e com muita projeção.'),
  ],
  F: [
    t('contralto', 'Contralto', 'F3', 'F5', '#b07cff',
      'A voz feminina mais grave (e mais rara). Timbre escuro e aveludado.'),
    t('mezzo', 'Mezzo-soprano', 'A3', 'A5', '#ff7ab6',
      'A voz feminina intermediária, a mais comum. Rica, versátil e calorosa.'),
    t('soprano', 'Soprano', 'C4', 'C6', '#ffd166',
      'A voz feminina mais aguda. Leve, brilhante e cristalina.'),
  ],
};

// Faixa exibida nos gráficos para cada grupo
export const CHART_RANGE = {
  M: { min: noteToMidi('C2'), max: noteToMidi('E5') },
  F: { min: noteToMidi('C3'), max: noteToMidi('E6') },
};

// Faixa aceita na detecção (evita ruídos e erros de oitava)
export const DETECT_RANGE = {
  M: { min: noteToMidi('A1'), max: noteToMidi('C6') },
  F: { min: noteToMidi('C3'), max: noteToMidi('C7') },
};

// Até onde o app sugere ir além no teste, e as frequências que precisa ouvir para isso
export const CHALLENGE_LIMIT = {
  M: { low: noteToMidi('C2'), high: noteToMidi('B5') },
  F: { low: noteToMidi('C#3'), high: noteToMidi('E6') },
};
export const PITCH_OPTIONS = {
  M: { minFreq: 55, maxFreq: 1100 },
  F: { minFreq: 100, maxFreq: 1500 },
};

/**
 * Avalia uma tentativa de ir além. Uma tentativa ruim nunca piora o resultado.
 * @param {'low'|'high'} kind
 * @param {number[]} notes notas sustentadas na tentativa
 * @returns {{ value: number, attempt: number|null, improved: boolean, reached: boolean }}
 */
export function judgeAttempt(kind, notes, best, target) {
  if (!notes.length) return { value: best, attempt: null, improved: false, reached: false };
  const dir = kind === 'low' ? -1 : 1;
  const attempt = kind === 'low' ? Math.min(...notes) : Math.max(...notes);
  const improved = Math.round(attempt) * dir > Math.round(best) * dir;
  return {
    value: improved ? attempt : best,
    attempt,
    improved,
    reached: Math.round(attempt) * dir >= target * dir,
  };
}

// Sons de referência das etapas de gravação
export const REFERENCE_SCALES = {
  M: {
    low: ['D3', 'C3', 'B2', 'A2', 'G2', 'F2', 'E2'].map(noteToMidi),
    high: ['C3', 'E3', 'G3', 'C4', 'E4', 'G4'].map(noteToMidi),
  },
  F: {
    low: ['D4', 'C4', 'B3', 'A3', 'G3', 'F3', 'E3'].map(noteToMidi),
    high: ['C4', 'E4', 'G4', 'C5', 'E5', 'G5'].map(noteToMidi),
  },
};

/** Notas para demonstrar a extensão de um tipo: grave, quinta, oitava, ..., agudo */
export function demoNotes(low, high) {
  const notes = [low];
  for (const step of [7, 12, 19]) if (low + step < high) notes.push(low + step);
  notes.push(high);
  return notes;
}

/**
 * Compara a extensão cantada com cada tipo de voz.
 * A nota grave pesa mais: o agudo de quem não treina costuma estar limitado pela técnica.
 * @returns {{ type: object, score: number }[]} do mais compatível para o menos
 */
export function classify(sex, low, high) {
  const center = (low + high) / 2;
  return VOICE_TYPES[sex]
    .map((type) => {
      const typeCenter = (type.low + type.high) / 2;
      const dist = 0.6 * Math.abs(low - type.low) + 0.4 * Math.abs(center - typeCenter);
      return { type, score: Math.max(0, Math.min(1, 1 - dist / 12)) };
    })
    .sort((a, b) => b.score - a.score);
}
