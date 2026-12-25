// Voz sintética com erros conhecidos, para medir a precisão da análise.
export const SR = 16000;

/** Aleatório com semente, para os testes darem sempre o mesmo resultado */
export function random(seed = 7) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

/**
 * Voz sintética com harmônicos. note: { midi, dur, cents, vib, gap, drop, scoop, wobble }
 * vib = cents de vibrato · drop = cents que cai no fim · scoop = cents abaixo no ataque
 */
export function sing(notes, { noise = 0.002, level = 0.3, glide = 0.05, drift = 0 } = {}) {
  const total = notes.reduce((s, n) => s + n.dur + (n.gap || 0), 0) + 1;
  const out = new Float32Array(Math.ceil(total * SR));
  const rnd = random();
  let t0 = 0.5;
  let phase = 0;
  let last = null;
  for (const n of notes) {
    const base = n.midi + (n.cents || 0) / 100;
    for (let i = Math.floor(t0 * SR); i < Math.floor((t0 + n.dur) * SR); i++) {
      const t = i / SR - t0;
      let m = base + (drift / 100) * (i / out.length);
      if (last != null && t < glide) m = last + (m - last) * (t / glide);
      if (n.vib) m += (n.vib / 100) * Math.sin(2 * Math.PI * 5.5 * t);
      if (n.drop) m -= (n.drop / 100) * Math.max(0, Math.min(1, (t - n.dur + 0.4) / 0.2));
      if (n.scoop) m -= (n.scoop / 100) * Math.max(0, 1 - t / 0.15);
      if (n.wobble) m += (n.wobble / 100) * Math.sin(2 * Math.PI * 1.3 * t);
      phase += (2 * Math.PI * 440 * 2 ** ((m - 69) / 12)) / SR;
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(h * phase) / h ** 1.3;
      const env = Math.min(1, t / 0.03, (n.dur - t) / 0.03);
      out[i] = level * 0.5 * v * (last != null ? Math.min(1, (n.dur - t) / 0.03) : env);
    }
    t0 += n.dur + (n.gap || 0);
    last = n.gap ? null : base;
  }
  for (let i = 0; i < out.length; i++) out[i] += (rnd() - 0.5) * 2 * noise;
  return out;
}

/** Melodia em Dó maior com frases de 4 notas */
export const melody = (count, each = () => ({}), root = 48) => {
  const degrees = [0, 2, 4, 7, 5, 4, 2, 0, 4, 5, 7, 9, 7, 4, 2, 0, 7, 12, 11, 9, 7, 5, 4, 0];
  return Array.from({ length: count }, (_, i) => ({
    midi: root + degrees[i % degrees.length], dur: 0.45, gap: i % 4 === 3 ? 0.5 : 0, ...each(i, degrees[i % degrees.length]),
  }));
};
export const rated = (a) => a.notes.filter((n) => n.grade !== 'skip');
