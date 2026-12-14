import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOCALIZES, buildRoots, buildTimeline, scoreNote, summarize, isUnlocked, spanOf, gradeText,
} from '../js/exercises.js';
import { store, streak } from '../js/store.js';

const byId = (id) => VOCALIZES.find((v) => v.id === id);
const frames = (from, to, midi) => {
  const out = [];
  for (let t = from; t < to; t += 0.02) out.push({ t, midi });
  return out;
};

test('a transposição nunca encosta nos limites da voz', () => {
  for (const v of VOCALIZES) {
    for (const length of ['short', 'full']) {
      const roots = buildRoots(v, { low: 45, high: 65 }, length);
      assert.ok(Math.min(...roots) >= 47, v.id);
      assert.ok(Math.max(...roots) + spanOf(v) <= 63, v.id);
    }
  }
});

test('sobe de meio em meio tom e volta', () => {
  const roots = buildRoots(byId('tres-notas'), { low: 45, high: 65 }, 'short');
  assert.equal(roots.length, 9);
  assert.deepEqual(roots, [...roots].reverse());
  assert.equal(roots[1] - roots[0], 1);
});

test('extensão muito pequena ainda gera uma repetição', () => {
  assert.equal(buildRoots(byId('escala-5'), { low: 50, high: 56 }).length, 1);
});

test('no modo sem fone o app fica em silêncio enquanto a pessoa canta', () => {
  const { events } = buildTimeline(byId('arpejo'), [48, 49], 'echo');
  assert.ok(events.filter((e) => e.type === 'sing').every((e) => !e.audible));
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i].start >= events[i - 1].start + events[i - 1].dur - 1e-9, 'notas sobrepostas');
  }
});

test('quanto mais perto da nota, maior a pontuação', () => {
  const note = { start: 1, dur: 1, midi: 60 };
  const at = (cents, tol = 50) => scoreNote(note, frames(1, 2, 60 + cents / 100), tol).score;
  assert.equal(at(5), 1);
  assert.ok(at(20) > at(35) && at(35) > at(60) && at(60) > at(90));
  assert.ok(Math.abs(at(50) - 0.6) < 0.01);
  assert.equal(at(100), 0, 'um semitom fora não pontua');
  assert.equal(at(-30), at(30));
  assert.ok(at(30, 35) < at(30, 50), 'nível mais alto exige mais');
});

test('silêncio e nota cortada perdem pontos', () => {
  const note = { start: 1, dur: 2, midi: 60 };
  assert.deepEqual(scoreNote(note, frames(1, 3, null), 50), { score: 0, cents: null, grade: 'miss' });
  const cut = scoreNote(note, [...frames(1, 1.5, 60), ...frames(1.5, 3, null)], 50);
  assert.equal(cut.grade, 'miss');
});

test('resumo, estrelas e texto da nota', () => {
  const s = summarize([{ score: 1, cents: -20 }, { score: 0.8, cents: -10 }]);
  assert.equal(s.stars, 3);
  assert.equal(s.tendency, -15);
  assert.equal(summarize([{ score: 0, cents: null }]).stars, 0);
  assert.equal(gradeText(0.873), '8,7');
  assert.equal(gradeText(0.999), '9,9');
  assert.equal(gradeText(1), '10');
});

test('nível 2 abre com 4 estrelas no nível 1', () => {
  assert.equal(isUnlocked(1, {}), true);
  assert.equal(isUnlocked(2, { sustentada: { stars: 3 } }), false);
  assert.equal(isUnlocked(2, { sustentada: { stars: 3 }, labios: { stars: 1 } }), true);
});

test('nota nova só aparece a partir do segundo teste', () => {
  store.clear();
  assert.deepEqual(store.addTest({ sex: 'M', low: 45, high: 64 }), { low: null, high: null });
  assert.deepEqual(store.addTest({ sex: 'M', low: 45, high: 66 }), { low: null, high: 66 });
});

test('sequência de dias', () => {
  const now = new Date(2026, 11, 14, 9);
  assert.equal(streak(['2026-12-12', '2026-12-13'], now), 2);
  assert.equal(streak(['2026-12-12', '2026-12-13', '2026-12-14'], now), 3);
  assert.equal(streak(['2026-12-11'], now), 0);
});
