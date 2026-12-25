import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, overallScore } from '../js/analysis.js';
import { coach } from '../js/coach.js';
import { SR, random, sing, melody } from './synthetic-voice.mjs';

test('percebe o tom caindo ao longo da música', () => {
  const a = analyze(sing(melody(72), { drift: -90 }), SR);
  assert.ok(Math.abs(a.reference.drift + 90) < 20, `deriva ${a.reference.drift}`);
  assert.ok(a.summary.error < 8, `erro ${a.summary.error}`);
  assert.equal(coach(a).patterns[0].id, 'drift');
  assert.ok(Math.abs(analyze(sing(melody(72)), SR).reference.drift) < 10, 'sem queda não inventa');
});

test('reconhece cada padrão, sem inventar os outros', () => {
  const ids = (each, opts) => coach(analyze(sing(melody(48, each), opts), SR, { mode: 'backing' })).patterns.map((p) => p.id);
  assert.deepEqual(ids(() => ({})), []);
  assert.equal(ids((i, d) => (d >= 9 ? { cents: -38 } : {}))[0], 'high');
  assert.ok(ids((i) => (i % 4 === 3 ? { dur: 1.2, drop: 60 } : {})).includes('endings'));
  assert.ok(ids((i) => (i % 4 === 0 ? { scoop: 200 } : {})).includes('scoops'));
  assert.ok(ids((i) => (i % 4 === 3 ? { dur: 1.6, wobble: 55 } : {})).includes('wobble'));
});

test('trechos apontam o lugar do erro', () => {
  const song = melody(32, (i) => (i === 13 ? { cents: -42, dur: 0.8 } : {}));
  const start = 0.5 + song.slice(0, 13).reduce((s, n) => s + n.dur + n.gap, 0);
  const c = coach(analyze(sing(song), SR, { mode: 'backing' }));
  assert.equal(c.moments.length, 1);
  assert.ok(c.moments[0].start <= start + 0.1 && c.moments[0].end >= start + 0.7);
  assert.match(c.moments[0].text, /Mi3 saiu 4\d cents abaixo/);
  assert.ok(c.best);
});

test('a nota geral separa afinado de aleatório', () => {
  const rnd = random(3);
  const score = (spread) => analyze(sing(melody(72, () => ({ cents: (rnd() - 0.5) * 2 * spread }))), SR).summary.score;
  const [great, ok, bad] = [score(8), score(30), score(50)];
  assert.ok(great > 9, `ótimo ${great}`);
  assert.ok(ok > 5.5 && ok < 9, `médio ${ok}`);
  assert.ok(bad < 4, `aleatório ${bad}`);
  assert.equal(overallScore(1), 10);
  assert.equal(overallScore(0, 1), 0);
});

test('erros misturados: relatório aponta as causas certas', () => {
  const a = analyze(sing(melody(60, (i, d) => ({
    ...(d >= 9 ? { cents: -38 } : {}),
    ...(i % 4 === 3 ? { dur: 1.1, drop: 55 } : {}),
  }))), SR, { mode: 'backing' });
  const c = coach(a);
  assert.equal(c.outOfKey.length, 0, 'queda no fim não é nota fora do tom');
  assert.deepEqual(c.patterns.map((p) => p.id).sort(), ['endings', 'high'], 'saltos não levam a culpa dos agudos');
  assert.ok(a.summary.score > 5 && a.summary.score < 8.5, `nota ${a.summary.score}`);
  const texts = c.moments.map((m) => m.text).join(' ');
  assert.match(texts, /abaixo/);
  assert.match(texts, /no final/);
});
