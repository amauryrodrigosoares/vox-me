import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOCALIZES, LEVELS, buildRoots, buildTimeline, scoreNote, summarize, isUnlocked, spanOf, gradeText,
  phaseAt, targetAt, toleranceOf, exceedsRange,
} from '../js/exercises.js';
import { HoldDetector } from '../js/hold.js';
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
  assert.deepEqual(scoreNote(note, frames(1, 3, null), 50), { score: 0, hold: 0, cents: null, grade: 'miss' });
  const cut = scoreNote(note, [...frames(1, 1.5, 60), ...frames(1.5, 3, null)], 50);
  assert.equal(cut.grade, 'miss');
});

test('bater a nota de passagem não basta: vale o tempo segurando', () => {
  const note = { start: 1, dur: 2, midi: 60 };
  const full = scoreNote(note, frames(1, 3, 60), 50);
  assert.equal(full.score, 1);
  assert.ok(full.hold > 0.95);
  const touch = scoreNote(note, [...frames(1, 1.6, 60), ...frames(1.6, 3, 61.5)], 50);
  assert.ok(touch.score < 0.4, `tocou e escorregou: ${touch.score}`);
  assert.ok(touch.hold < 0.3);
  const most = scoreNote(note, [...frames(1, 2.6, 60), ...frames(2.6, 3, null)], 50);
  assert.ok(most.score > 0.75 && most.score < 1, `segurou ~78%: ${most.score}`);
  const offAll = scoreNote(note, frames(1, 3, 60.5), 50);
  assert.ok(Math.abs(offAll.score - 0.6) < 0.01, 'segurar desafinado não vira nota alta');
});

test('glissando: a nota alvo desliza com o tempo', () => {
  const glide = { start: 0, dur: 2, midi: 48, midiEnd: 60 };
  assert.equal(targetAt(glide, 1), 54);
  const follow = [];
  for (let t = 0; t < 2; t += 0.02) follow.push({ t, midi: 48 + 6 * t });
  assert.equal(scoreNote(glide, follow, 40).score, 1);
  assert.ok(scoreNote(glide, frames(0, 2, 48), 40).score < 0.3, 'ficar parado não acompanha a sirene');
});

test('staccato: pausas entre as notas, sem "Respire" no meio', () => {
  const { events } = buildTimeline(VOCALIZES.find((v) => v.id === 'staccato'), [48], 'phones');
  const sung = events.filter((e) => e.type === 'sing');
  const gap = sung[1].start - (sung[0].start + sung[0].dur);
  assert.ok(Math.abs(gap - 0.2) < 1e-9);
  assert.equal(phaseAt(events, sung[0].start + sung[0].dur + 0.1), 'sing');
  assert.equal(phaseAt(events, sung.at(-1).start + sung.at(-1).dur + 0.3), 'rest');
});

test('níveis 3 e 4: catálogo válido e mais exigente', () => {
  for (const level of [3, 4]) assert.equal(VOCALIZES.filter((v) => v.level === level).length, 3);
  assert.ok(LEVELS[4].tolerance < LEVELS[3].tolerance && LEVELS[3].tolerance < LEVELS[2].tolerance);
  for (const v of VOCALIZES) {
    assert.ok(v.dur > 0 && toleranceOf(v) > 10 && v.syllable && v.tip, v.id);
    const { events } = buildTimeline(v, [48, 49], 'echo');
    for (let i = 1; i < events.length; i++) assert.ok(events[i].start >= events[i - 1].start + events[i - 1].dur - 1e-9, v.id);
  }
  assert.equal(exceedsRange(VOCALIZES.find((v) => v.id === 'escala-9'), { low: 45, high: 60 }), true);
  assert.equal(exceedsRange(VOCALIZES.find((v) => v.id === 'escala-9'), { low: 45, high: 65 }), false);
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
  assert.equal(isUnlocked(3, { 'escala-5': { stars: 3 } }), false);
  assert.equal(isUnlocked(3, { 'escala-5': { stars: 3 }, arpejo: { stars: 1 } }), true);
  assert.equal(isUnlocked(4, { 'arpejo-oitava': { stars: 3 }, sirene: { stars: 2 } }), false);
  assert.equal(isUnlocked(4, { 'arpejo-oitava': { stars: 3 }, sirene: { stars: 2 }, 'escala-9': { stars: 1 } }), true);
});

test('teste de voz: a nota só vale segurada por 1 segundo', () => {
  const sing = (d, pairs) => { for (const [from, to, midi] of pairs) for (let t = from; t < to; t += 16) d.push(t, midi); };
  const quick = new HoldDetector();
  sing(quick, [[0, 600, 45], [600, 1500, 50]]);
  assert.deepEqual(quick.finish().map(Math.round), [], '0,6 s e 0,9 s não valem');

  const held = new HoldDetector();
  sing(held, [[0, 1200, 45.2]]);
  assert.deepEqual(held.finish().map(Math.round), [45]);

  const blip = new HoldDetector();
  sing(blip, [[0, 500, 45], [500, 600, null], [600, 1100, 45]]);
  assert.equal(blip.finish().length, 1, 'falha de 0,1 s não interrompe');

  const broken = new HoldDetector();
  sing(broken, [[0, 600, 45], [600, 900, null], [900, 1500, 45]]);
  assert.equal(broken.finish().length, 0, 'pausa de 0,3 s recomeça a contagem');

  const drift = new HoldDetector();
  sing(drift, [[0, 600, 45], [600, 1300, 46]]);
  assert.equal(drift.finish().length, 0, 'escorregar meio tom recomeça a contagem');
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
