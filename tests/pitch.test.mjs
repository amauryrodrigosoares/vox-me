// Testa a detecção de altura com sinais sintéticos parecidos com voz.
// Uso: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch } from '../js/pitch.js';
import { freqToMidi, midiToFreq, noteToMidi, midiLabel, intervalText } from '../js/notes.js';
import { classify, judgeAttempt, PITCH_OPTIONS } from '../js/voices.js';

const SR = 48000;

/** Onda com harmônicos decrescentes (aproxima uma voz) */
function voiceLike(freq, n = 2048, sr = SR) {
  const buf = new Float32Array(n);
  for (let h = 1; h <= 8; h++) {
    if (freq * h > sr / 2) break;
    for (let i = 0; i < n; i++) buf[i] += (0.3 / h) * Math.sin((2 * Math.PI * freq * h * i) / sr);
  }
  return buf;
}

test('detecta notas de E2 a C6 com erro menor que 10 cents', () => {
  for (const name of ['E2', 'A2', 'C3', 'G3', 'C4', 'A4', 'E5', 'C6']) {
    const target = noteToMidi(name);
    const { freq } = detectPitch(voiceLike(midiToFreq(target)), SR);
    assert.ok(freq, `sem leitura para ${name}`);
    const err = Math.abs(freqToMidi(freq) - target) * 100;
    assert.ok(err < 10, `${name}: erro de ${err.toFixed(1)} cents`);
  }
});

test('ouve os extremos do desafio de ir além', () => {
  for (const [sex, names] of [['M', ['C2', 'C6']], ['F', ['C3', 'E6']]]) {
    for (const name of names) {
      const target = noteToMidi(name);
      const { freq } = detectPitch(voiceLike(midiToFreq(target)), SR, PITCH_OPTIONS[sex]);
      assert.ok(freq && Math.abs(freqToMidi(freq) - target) < 0.2, `${sex} ${name}: ${freq}`);
    }
  }
});

test('ir além: avança, mas nunca piora', () => {
  assert.deepEqual(judgeAttempt('low', [47, 44.1], 45, 44), { value: 44.1, attempt: 44.1, improved: true, reached: true });
  assert.deepEqual(judgeAttempt('low', [48], 45, 44), { value: 45, attempt: 48, improved: false, reached: false });
  assert.deepEqual(judgeAttempt('low', [44], 45, 42), { value: 44, attempt: 44, improved: true, reached: false });
  assert.deepEqual(judgeAttempt('high', [60, 67], 65, 66), { value: 67, attempt: 67, improved: true, reached: true });
  assert.deepEqual(judgeAttempt('high', [], 65, 66), { value: 65, attempt: null, improved: false, reached: false });
});

test('ignora silêncio', () => {
  assert.equal(detectPitch(new Float32Array(2048), SR).freq, null);
});

test('nomes das notas', () => {
  assert.equal(noteToMidi('A4'), 69);
  assert.deepEqual(midiLabel(45), { pt: 'Lá2', en: 'A2' });
  assert.equal(midiLabel(61).pt, 'Dó♯4');
  assert.equal(intervalText(20), '1 oitava e 8 semitons');
  assert.equal(intervalText(24), '2 oitavas');
});

test('classificação', () => {
  assert.equal(classify('M', noteToMidi('F2'), noteToMidi('D4'))[0].type.id, 'baixo');
  assert.equal(classify('M', noteToMidi('A2'), noteToMidi('F4'))[0].type.id, 'baritono');
  assert.equal(classify('M', noteToMidi('C3'), noteToMidi('A4'))[0].type.id, 'tenor');
  assert.equal(classify('F', noteToMidi('F3'), noteToMidi('D5'))[0].type.id, 'contralto');
  assert.equal(classify('F', noteToMidi('A3'), noteToMidi('F5'))[0].type.id, 'mezzo');
  assert.equal(classify('F', noteToMidi('C4'), noteToMidi('A5'))[0].type.id, 'soprano');
});
