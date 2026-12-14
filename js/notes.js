// Utilitários de notas musicais (MIDI <-> frequência <-> nome)

const NAMES_EN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NAMES_PT = ['Dó', 'Dó♯', 'Ré', 'Ré♯', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Sol♯', 'Lá', 'Lá♯', 'Si'];

export const midiToFreq = (m) => 440 * 2 ** ((m - 69) / 12);
export const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);

/** "E2" -> 40 */
export function noteToMidi(name) {
  const m = /^([A-G])(#?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Nota inválida: ${name}`);
  return (Number(m[3]) + 1) * 12 + NAMES_EN.indexOf(m[1] + m[2]);
}

/** 45 -> { pt: 'Lá2', en: 'A2' } (oitavas no padrão científico: Dó4 = dó central) */
export function midiLabel(midi) {
  const r = Math.round(midi);
  const i = ((r % 12) + 12) % 12;
  const oct = Math.floor(r / 12) - 1;
  return { pt: `${NAMES_PT[i]}${oct}`, en: `${NAMES_EN[i]}${oct}` };
}

/** Desvio em cents em relação à nota mais próxima (-50..50) */
export const centsOff = (midi) => Math.round((midi - Math.round(midi)) * 100);

/** 20 -> "1 oitava e 8 semitons" */
export function intervalText(semitones) {
  const s = Math.max(0, Math.round(semitones));
  const oct = Math.floor(s / 12);
  const rest = s % 12;
  const parts = [];
  if (oct) parts.push(`${oct} oitava${oct > 1 ? 's' : ''}`);
  if (rest || !oct) parts.push(`${rest} semiton${rest === 1 ? '' : 's'}`);
  return parts.join(' e ');
}

/**
 * Suaviza leituras com a mediana dos últimos `windowS` segundos.
 * Usa tempo, não número de quadros, para não atrasar em aparelhos lentos.
 * Devolve uma função (t, midi|null) => midi|null.
 */
export function smoother(windowS) {
  let recent = [];
  return (t, midi) => {
    if (midi == null) { recent = []; return null; }
    recent = recent.filter((r) => r.t > t - windowS);
    recent.push({ t, midi });
    return median(recent.map((r) => r.midi));
  };
}

export function median(values) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
