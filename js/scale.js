// Tons e escalas: reconhece o tom pelas notas usadas (Krumhansl-Schmuckler).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10, 11] }; // menor aceita a sensível
const mod12 = (v) => ((v % 12) + 12) % 12;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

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

/** Tom provável a partir do peso de cada classe de altura (0 = Dó), ou null sem confiança.
 * scale: tônica da escala maior já conhecida; aí só falta decidir entre ela e a menor relativa */
export function findKeyInChroma(hist, minInside = 0.8, scale = null) {
  const total = hist.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let best = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = hist.map((_, i) => hist[(i + tonic) % 12]);
    for (const [mode, profile] of [['major', MAJOR], ['minor', MINOR]]) {
      if (scale != null && tonic !== (mode === 'major' ? scale : (scale + 9) % 12)) continue;
      const score = correlation(rotated, profile);
      if (!best || score > best.score) best = { tonic, mode, score };
    }
  }
  const inside = SCALE[best.mode].reduce((s, d) => s + hist[(best.tonic + d) % 12], 0) / total;
  return best.score >= (scale == null ? 0.65 : 0.4) && inside >= minInside ? { ...best, inside } : null;
}

export const inKey = (midi, key) => !key || SCALE[key.mode].includes(mod12(Math.round(midi) - key.tonic));
export const inMajor = (midi, tonic) => SCALE.major.includes(mod12(Math.round(midi) - tonic));
