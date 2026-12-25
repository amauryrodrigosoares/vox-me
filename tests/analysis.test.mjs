import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, fitReference } from '../js/analysis.js';
import { coach, keyText } from '../js/coach.js';
import { SR, random, sing, melody, rated } from './synthetic-voice.mjs';

test('acha as notas certas e mede o desvio com precisão', () => {
  const errors = [0, 15, -30, 8, -12, 25, 0, -40];
  const song = melody(24, (i) => ({ cents: errors[i % 8] }));
  const a = analyze(sing(song), SR, { mode: 'backing' });
  const r = rated(a);
  assert.equal(r.length, song.length);
  r.forEach((n, i) => {
    assert.equal(n.target, song[i].midi, `nota ${i}`);
    assert.ok(Math.abs(n.cents - song[i].cents) < 5, `nota ${i}: ${n.cents} em vez de ${song[i].cents}`);
  });
  assert.equal(keyText(a.key), 'Dó maior');
});

test('funciona do grave ao agudo', () => {
  for (const root of [38, 45, 57, 69, 76]) {
    const song = melody(24, () => ({}), root);
    const a = analyze(sing(song), SR, { mode: 'backing' });
    assert.deepEqual(rated(a).map((n) => n.target), song.map((n) => n.midi), `raiz ${root}`);
    assert.ok(a.summary.error < 5, `raiz ${root}: erro ${a.summary.error}`);
  }
});

test('vibrato não é desafinação nem divide a nota', () => {
  const song = melody(16, () => ({ dur: 1, vib: 70 }));
  const a = analyze(sing(song), SR, { mode: 'backing' });
  assert.equal(rated(a).length, 16);
  assert.ok(a.summary.error < 8, `erro ${a.summary.error}`);
  const vib = rated(a).filter((n) => n.vibrato);
  assert.ok(vib.length >= 13, `${vib.length} com vibrato`);
  assert.ok(vib.every((n) => Math.abs(n.vibrato.rate - 5.5) < 0.7));
  assert.ok(!coach(a).patterns.some((p) => p.id === 'wobble'));
});

test('à capela: afinado consigo mesmo vale, mesmo longe do diapasão', () => {
  const samples = sing(melody(24, () => ({ cents: -38 })));
  const own = analyze(samples, SR);
  assert.ok(own.summary.error < 6, `erro ${own.summary.error}`);
  assert.ok(Math.abs(own.reference.offset * 100 + 38) < 5);
  const backing = analyze(samples, SR, { mode: 'backing' });
  assert.ok(backing.summary.error > 30);
  assert.ok(coach(backing).patterns.some((p) => p.id === 'bias'));
});

test('áudio que não serve é avisado', () => {
  assert.equal(analyze(new Float32Array(SR * 5), SR).quality.problem, 'silent');
  assert.equal(analyze(new Float32Array(100), SR).quality.problem, 'silent');
  assert.equal(analyze(sing(melody(3)), SR).quality.problem, 'short');
  const rnd = random();
  const noise = Float32Array.from({ length: SR * 10 }, () => (rnd() - 0.5) * 0.4);
  assert.ok(['mixed', 'short'].includes(analyze(noise, SR).quality.problem));
  // voz com um acorde por cima, como numa música completa
  const mix = sing(melody(40));
  for (const [k, chord] of [[0, 43], [1, 55], [2, 59], [3, 62]]) {
    const other = sing(Array.from({ length: 30 }, (_, i) => ({ midi: chord + (i % 3) * 2, dur: 0.7 })), { level: 0.25 });
    for (let i = 0; i < Math.min(mix.length, other.length); i++) mix[i] += other[i] * (k ? 1 : 1.2);
  }
  assert.equal(analyze(mix, SR).quality.problem, 'mixed');
  assert.equal(analyze(sing(melody(24)), SR).quality.problem, null);
});

test('volume baixo e ruído moderado não atrapalham', () => {
  const song = melody(24, (i) => ({ cents: i % 3 === 0 ? -25 : 0 }));
  const a = analyze(sing(song, { level: 0.03, noise: 0.0015 }), SR, { mode: 'backing' });
  assert.equal(rated(a).length, 24);
  assert.ok(Math.abs(rated(a)[0].cents + 25) < 6);
});

test('referência: notas ao acaso não viram afinação própria', () => {
  const rnd = random(11);
  const points = Array.from({ length: 200 }, (_, i) => ({ t: i, midi: 50 + rnd() * 12, w: 1 }));
  assert.deepEqual([fitReference(points, 200).offset, fitReference(points, 200).slope], [0, 0]);
});
