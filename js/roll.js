// Desenho compartilhado do "rolo de piano": fundo com teclas e linha da voz.
import { midiLabel } from './notes.js';

const BLACK = [1, 3, 6, 8, 10];

/** Ajusta o canvas à tela (inclusive retina) e devolve { g, w, h } */
export function prepare(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

/** Escala vertical: nota MIDI -> pixel, com `span` semitons visíveis em torno de `center` */
export const scaleY = (center, span, h) => (midi) => h / 2 - ((midi - center) / span) * h;

/** Linhas das teclas, com o nome das notas naturais */
export function drawKeys(g, w, h, center, span) {
  const y = scaleY(center, span, h);
  const row = h / span;
  g.font = '10px system-ui, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (let m = Math.floor(center - span / 2); m <= Math.ceil(center + span / 2); m++) {
    const black = BLACK.includes(((m % 12) + 12) % 12);
    g.fillStyle = black ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.055)';
    g.fillRect(0, y(m) - row / 2, w, row - 1);
    if (!black && y(m) > 7 && y(m) < h - 7) {
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.fillText(midiLabel(m).pt, 4, y(m));
    }
  }
}

/** Linha da voz. points: { t, midi|null }; quebra nos silêncios e nos saltos. */
export function drawVoice(g, points, x, y) {
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2.5;
  g.lineJoin = g.lineCap = 'round';
  g.beginPath();
  let prev = null;
  for (const p of points) {
    if (p.midi != null) {
      if (prev && prev.midi != null && Math.abs(prev.midi - p.midi) < 3 && p.t - prev.t < 0.3) g.lineTo(x(p.t), y(p.midi));
      else { g.moveTo(x(p.t), y(p.midi)); g.lineTo(x(p.t) + 0.1, y(p.midi)); }
    }
    prev = p;
  }
  g.stroke();
}

/** Mantém a tela acesa enquanto a pessoa canta. Devolve a função que libera. */
export function keepAwake() {
  let lock = null;
  let released = false;
  navigator.wakeLock?.request('screen')
    .then((l) => { if (released) l.release(); else lock = l; })
    .catch(() => {});
  return () => { released = true; lock?.release().catch(() => {}); lock = null; };
}
