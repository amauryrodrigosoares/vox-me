// Detecta notas SUSTENTADAS: só vale a nota segurada firme por um tempo mínimo.
// Puro (sem DOM), para poder testar no Node.
import { median } from './notes.js';

export const HOLD_MS = 1000;      // tempo segurando para a nota valer no teste de voz
export const HOLD_TOLERANCE = 0.5; // semitons (±50 cents) em volta da nota que está sendo segurada
const DROPOUT_MS = 150;            // falhas curtas na leitura não interrompem a nota

export class HoldDetector {
  constructor({ holdMs = HOLD_MS, tolerance = HOLD_TOLERANCE, dropoutMs = DROPOUT_MS } = {}) {
    Object.assign(this, { holdMs, tolerance, dropoutMs });
    this.notes = [];      // notas que valeram (mediana de cada trecho segurado)
    this.current = null;  // trecho em andamento: { values, start, last }
  }

  /**
   * Nova leitura. midi = null quando não há voz.
   * @returns {{ midi: number, held: number, done: boolean } | null} trecho que está sendo segurado
   */
  push(t, midi) {
    const c = this.current;
    if (midi == null) {
      if (c && t - c.last > this.dropoutMs) this.close();
    } else if (c && Math.abs(midi - median(c.values)) <= this.tolerance) {
      c.values.push(midi);
      c.last = t;
    } else {
      this.close();
      this.current = { values: [midi], start: t, last: t };
    }
    return this.status();
  }

  status() {
    const c = this.current;
    if (!c) return null;
    const held = c.last - c.start;
    return { midi: median(c.values), held, done: held >= this.holdMs };
  }

  close() {
    const c = this.current;
    if (c && c.last - c.start >= this.holdMs) this.notes.push(median(c.values));
    this.current = null;
  }

  /** Encerra e devolve as notas que valeram */
  finish() {
    this.close();
    return this.notes;
  }
}
