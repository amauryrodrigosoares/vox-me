import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis.js';
import { analyzeBacking, leakage, softenCenter } from '../js/backing.js';
import { coach, keyText } from '../js/coach.js';
import { SR, random } from './synthetic-voice.mjs';
import { singer, band } from './realistic-singer.mjs';

const TUNING = -0.27;
const seconds = 45;
const base = band({ seconds, tuning: TUNING });
const backing = analyzeBacking(base, SR);
const sung = (options) => singer({ seconds, tuning: TUNING, wander: 0, ...options }).samples;

test('base: acha a afinação e o tom', () => {
  assert.ok(Math.abs(backing.tuning - TUNING) < 0.04, `afinação ${backing.tuning}`);
  assert.equal(keyText(backing.key), 'Ré maior');
  assert.ok(backing.tonal);
});

test('base: acompanha a música que sobe de tom', () => {
  const up = analyzeBacking(band({ seconds: 60, up: 2 }), SR);
  assert.equal(up.scales[1], 2);
  assert.equal(up.scales.at(-1), 4);
});

test('base sem harmonia é recusada', () => {
  const rnd = random();
  assert.equal(analyzeBacking(Float32Array.from({ length: SR * 10 }, () => rnd() - 0.5), SR).tonal, false);
  assert.equal(analyzeBacking(new Float32Array(SR * 10), SR).tonal, false);
});

test('com base: quanto pior o canto, menor a nota', () => {
  const average = (options) => {
    const list = [1, 2].map((seed) => analyze(sung({ seed, ...options }), SR, { mode: 'backing', backing, base }));
    list.forEach((a) => assert.equal(a.quality.problem, null));
    return list.reduce((s, a) => s + a.summary.score, 0) / list.length;
  };
  const [great, good, weak, chance] = [{ error: 10 }, { error: 20 }, { error: 60 }, { error: Infinity }].map(average);
  assert.ok(great > 8, `ótimo ${great}`);
  assert.ok(good > 5 && good < great, `bom ${good}`);
  assert.ok(weak < good - 1.5, `fraco ${weak}`);
  assert.ok(chance < 3, `ao acaso ${chance}`);
});

test('com base: cantar tudo abaixo do tom tira pontos e é explicado', () => {
  const a = analyze(sung({ seed: 2, error: 8, tuning: TUNING - 0.35 }), SR, { mode: 'backing', backing, base });
  assert.ok(a.summary.score < 6.5, `nota ${a.summary.score}`);
  assert.ok(coach(a).patterns.some((p) => p.id === 'bias' || p.id === 'lost'));
});

test('percebe a base vazando no microfone', () => {
  const voice = sung({ seed: 3 });
  assert.ok(leakage(voice, base) < 0.02);
  const late = 2400; // 150 ms
  const mix = voice.map((v, i) => v + 0.8 * (base[i - late] || 0));
  assert.equal(analyze(mix, SR, { mode: 'backing', backing, base }).quality.problem, 'leak');
});

/* ------------------------------------------------- música com alguém cantando */

// Outro cantor na mesma melodia, um pouco mais alto que os instrumentos
const guide = sung({ seed: 2, take: 1, error: 9 });
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const level = (1.3 * rms(base)) / rms(guide);
const full = base.map((v, i) => v + level * (guide[i] || 0));

test('música com voz: acha o tom e separa quem canta bem de quem não canta', () => {
  const info = analyzeBacking(full, SR);
  assert.ok(Math.abs(info.tuning - TUNING) < 0.05, `afinação ${info.tuning}`);
  assert.equal(keyText(info.key), 'Ré maior');
  assert.ok(info.scales.every((s) => s === 2));
  const [good, chance] = [15, Infinity].map((error) => analyze(sung({ seed: 2, take: 2, error }), SR, { mode: 'backing', backing: info, base: full }));
  assert.equal(good.quality.problem, null, 'cantar junto com o cantor não é vazamento');
  assert.ok(good.summary.score > 6.5, `bom ${good.summary.score}`);
  assert.ok(chance.summary.score < 3.5, `ao acaso ${chance.summary.score}`);
});

test('música com voz: percebe o cantor vazando no microfone', () => {
  const info = analyzeBacking(full, SR);
  const mine = sung({ seed: 5, error: 15 });
  const mix = mine.map((v, i) => v + 0.8 * (full[i - 2400] || 0));
  assert.equal(analyze(mix, SR, { mode: 'backing', backing: info, base: full }).quality.problem, 'leak');
});

test('abafa a voz no centro do estéreo e mantém os instrumentos', () => {
  const n = 20 * SR;
  const other = band({ seconds, tuning: TUNING, root: 57 });
  const mixed = (voice) => softenCenter(
    Float32Array.from({ length: n }, (_, i) => base[i] + voice * (guide[i] || 0)),
    Float32Array.from({ length: n }, (_, i) => other[i] + voice * (guide[i] || 0)), SR);
  const without = mixed(0);
  const withVoice = mixed(level);
  // O que a voz deixou para trás, comparado com o que ela era
  const scale = without.reduce((s, v, i) => s + v * withVoice[i], 0) / without.reduce((s, v) => s + v * v, 0);
  const rest = rms(withVoice.map((v, i) => v / scale - without[i])) / (level * rms(guide));
  assert.ok(rest < 0.35, `sobrou ${rest}`);
  assert.ok(rms(withVoice) > 0.3 * rms(base));
  assert.equal(softenCenter(base, base, SR), null, 'arquivo mono não tem o que abafar');
});
