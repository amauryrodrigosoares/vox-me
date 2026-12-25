// Calibração: a nota precisa separar quem canta bem de quem canta ao acaso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis.js';
import { SR } from './synthetic-voice.mjs';
import { singer } from './realistic-singer.mjs';

const SEEDS = [1, 2, 3];
const run = (options) => SEEDS.map((seed) => analyze(singer({ seed, seconds: 45, ...options }).samples, SR));

test('à capela: voz afinada é avaliada, em qualquer afinação própria', () => {
  for (const a of run({ error: 10, wander: 4 })) {
    assert.equal(a.quality.problem, null);
    assert.ok(a.summary.score >= 7, `nota ${a.summary.score}`);
    assert.ok(a.summary.good >= 0.75, `afinado ${a.summary.good}`);
  }
});

test('à capela: notas ao acaso não recebem porcentagem como se fossem afinação', () => {
  for (const a of run({ error: Infinity })) {
    assert.equal(a.quality.problem, 'lost');
    assert.equal(a.key, null);
  }
});
