// Treinar: lista de vocalizes e o exercício guiado.
import { midiLabel, freqToMidi, smoother, noteToMidi } from './notes.js';
import { Microphone } from './pitch.js';
import { singAt, stopAll, getAudioContext } from './synth.js';
import { prepare, scaleY, drawKeys, drawVoice, keepAwake } from './roll.js';
import { store } from './store.js';
import {
  VOCALIZES, LEVELS, buildRoots, buildTimeline, eventAt, phaseAt, scoreNote, strips, summarize, closeness, gradeOf, gradeText,
  isUnlocked, levelStars, spanOf, segmentsOf, toleranceOf, targetAt, exceedsRange,
} from './exercises.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// Extensões confortáveis para quem ainda não fez o teste
const DEFAULT_RANGE = {
  M: { low: noteToMidi('A2'), high: noteToMidi('E4') },
  F: { low: noteToMidi('A3'), high: noteToMidi('E5') },
};
const GRADE_COLOR = { good: '#3fc6b0', near: '#ffb547', miss: '#ff4d6d' };
const PENDING = 'rgba(124, 92, 255, 0.45)'; // parte da nota ainda não cantada
const PX_PER_S = 85;
const PLAYHEAD = 0.3;        // posição do "agora" na tela
const INPUT_DELAY = 0.06;    // atraso típico do microfone + janela de análise

const mic = new Microphone();
let openExercise = () => {};
let current = null;          // vocalize aberto
let run = null;              // exercício em andamento

/** Deixa um vocalize pronto para abrir na tela de exercício. false se ainda falta conhecer a extensão. */
export function selectVocalize(id) {
  current = VOCALIZES.find((v) => v.id === id);
  return !!store.get().profile;
}

export const starsText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
const starsHtml = (n) => `<span class="stars" role="img" aria-label="${n} de 3 estrelas">${starsText(n)}</span>`;

const clock = (s) => {
  const r = Math.round(s);
  return r < 60 ? `${r} s` : `${Math.floor(r / 60)} min ${String(r % 60).padStart(2, '0')} s`;
};

/* ------------------------------------------------------------------ lista */

export function enterTrain(open) {
  openExercise = open;
  const { profile, best } = store.get();
  $('#tr-setup').hidden = !!profile;
  $('#tr-content').hidden = !profile;
  if (!profile) return;

  $('#tr-range').textContent = `${midiLabel(profile.low).pt} a ${midiLabel(profile.high).pt}`;
  $('#tr-range-note').textContent = profile.estimated
    ? 'Extensão estimada. Faça o teste para ajustar à sua voz.'
    : 'Os exercícios se ajustam à extensão do seu teste.';
  $('#tr-test').textContent = profile.estimated ? 'Fazer o teste' : 'Refazer o teste';

  const list = $('#tr-list');
  list.innerHTML = '';
  for (const [key, info] of Object.entries(LEVELS)) {
    const level = Number(key);
    const items = VOCALIZES.filter((v) => v.level === level);
    const open = isUnlocked(level, best);
    const group = document.createElement('section');
    group.className = 'level';
    group.innerHTML = `
      <header><h3>Nível ${level} · ${info.name}</h3>
      <span>${open ? `${levelStars(level, best)} de ${items.length * 3} ★` : '🔒'}</span></header>
      ${open ? '' : `<p class="note">Abre com ${info.starsNeeded} estrelas no nível ${level - 1}. Você tem ${levelStars(level - 1, best)}.</p>`}`;
    for (const v of items) {
      const b = document.createElement('button');
      b.className = 'vocalize';
      b.disabled = !open;
      b.innerHTML = `
        <svg viewBox="0 0 72 32" aria-hidden="true">${shape(v)}</svg>
        <span><b>${v.name}</b><small>Cante “${v.syllable}”</small></span>
        ${starsHtml(best[v.id]?.stars || 0)}`;
      b.addEventListener('click', () => { current = v; openExercise(); });
      group.append(b);
    }
    list.append(group);
  }
}

/** Miniatura do desenho melódico (barras paradas e glissandos inclinados) */
function shape(v) {
  const segs = segmentsOf(v);
  const w = 72 / segs.length;
  const span = spanOf(v) || 1;
  const y = (s) => (spanOf(v) ? 25 - (s / span) * 20 : 14);
  const shrink = v.gap ? w * 0.35 : 2; // staccato: notas mais curtas
  return segs.map((s, i) => {
    const x1 = i * w + 1;
    const x2 = (i + 1) * w - shrink;
    if (s.from === s.to) return `<rect x="${x1}" y="${y(s.from)}" width="${x2 - x1}" height="5" rx="2.5"/>`;
    return `<polygon points="${x1},${y(s.from)} ${x2},${y(s.to)} ${x2},${y(s.to) + 5} ${x1},${y(s.from) + 5}"/>`;
  }).join('');
}

$$('[data-default-range]').forEach((b) => b.addEventListener('click', () => {
  const sex = b.dataset.defaultRange;
  store.set({ profile: { sex, ...DEFAULT_RANGE[sex], estimated: true } });
  enterTrain(openExercise);
}));

/* -------------------------------------------------------------- preparação */

export function enterExercise() {
  if (!current) return false;
  $('#ex-title').textContent = current.name;
  $('#ex-tip').textContent = current.tip;
  $('#ex-error').hidden = true;
  showStage('setup');
  updateSetup();
  return true;
}

function showStage(stage) {
  for (const s of ['setup', 'play', 'done']) $(`#ex-${s}`).hidden = s !== stage;
  $('#ex-tip').hidden = stage === 'play';
}

function plan() {
  const { profile, mode, length } = store.get();
  const roots = buildRoots(current, profile, length);
  return { roots, mode, ...buildTimeline(current, roots, mode) };
}

function updateSetup() {
  const { mode, length } = store.get();
  $$('#ex-setup [data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  $$('#ex-setup [data-length]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.length === length));
  $('#ex-mode-note').textContent = mode === 'phones'
    ? 'O app canta junto com você. Use fone, senão o microfone ouve o app em vez da sua voz.'
    : 'O app canta o trecho, fica em silêncio e você repete.';
  const { roots, total } = plan();
  const top = Math.max(...roots) + spanOf(current);
  const tight = exceedsRange(current, store.get().profile)
    ? ' · Este vocalize vai além da sua extensão medida: cante até onde for confortável.' : '';
  $('#ex-info').textContent =
    `${roots.length} ${roots.length === 1 ? 'repetição' : 'repetições'} · ${clock(total)} · de ${midiLabel(Math.min(...roots)).pt} a ${midiLabel(top).pt}${tight}`;
}

$$('#ex-setup [data-mode]').forEach((b) => b.addEventListener('click', () => {
  store.set({ mode: b.dataset.mode }); updateSetup();
}));
$$('#ex-setup [data-length]').forEach((b) => b.addEventListener('click', () => {
  store.set({ length: b.dataset.length }); updateSetup();
}));
$('#ex-start').addEventListener('click', start);
$('#ex-again').addEventListener('click', start);
$('#ex-stop').addEventListener('click', () => { leaveExercise(); showStage('setup'); });

/* --------------------------------------------------------------- exercício */

async function start() {
  leaveExercise();
  $('#ex-error').hidden = true;
  const p = plan();
  const ctx = getAudioContext();
  const next = {
    ...p, vocalize: current, tolerance: toleranceOf(current),
    t0: null, frames: [], smooth: smoother(0.05), results: new Map(), scheduled: 0, center: null, release: () => {},
  };
  try {
    if (!(await mic.start(onFrame, current.pitch))) return;
    await ctx.resume();
  } catch (err) {
    showStage('setup');
    $('#ex-error').textContent = Microphone.errorMessage(err);
    $('#ex-error').hidden = false;
    return;
  }
  showStage('play');
  $('#ex-average').textContent = '—';
  $('#ex-live').textContent = '';
  next.t0 = ctx.currentTime + 0.1;
  next.release = keepAwake();
  run = next;
}

export function leaveExercise() {
  mic.stop();
  if (run) { stopAll(); run.release(); }
  run = null;
}

function onFrame({ freq }) {
  if (!run) return;
  const ctx = getAudioContext();
  const t = ctx.currentTime - run.t0;

  // Agenda os sons pouco antes da hora, em vez de criar tudo de uma vez
  while (run.scheduled < run.events.length && run.events[run.scheduled].start < t + 0.6) {
    const e = run.events[run.scheduled++];
    if (e.audible) singAt(e.midi, Math.max(ctx.currentTime, run.t0 + e.start), e.dur, e.midiEnd);
  }

  // Com fone, a pessoa canta com o que ouve, que chega atrasado
  const delay = INPUT_DELAY + (run.mode === 'phones' ? ctx.outputLatency || 0 : 0);
  const heard = t - delay;

  const inSing = run.events.some((e) => e.type === 'sing' && heard >= e.start - 0.15 && heard < e.start + e.dur + 0.15);
  const midi = run.smooth(heard, freq && inSing ? freqToMidi(freq) : null);
  run.frames.push({ t: heard, midi });

  for (const e of run.events) {
    if (e.type === 'sing' && !run.results.has(e.id) && heard >= e.start + e.dur) {
      const result = scoreNote(e, run.frames, run.tolerance);
      result.parts = merge(strips(e, run.frames, run.tolerance)); // guarda o desenho da barra
      run.results.set(e.id, result);
      showNoteScore(result);
    }
  }
  // Guarda só o que ainda aparece na tela ou falta pontuar
  while (run.frames.length && run.frames[0].t < heard - 8) run.frames.shift();

  drawExercise(heard, midi);
  if (t >= run.total) finish();
}

/** Junta trechos vizinhos de mesma cor, para guardar e desenhar menos */
function merge(parts) {
  const out = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && last.grade === p.grade && p.from - last.to < 0.05) last.to = p.to;
    else out.push({ from: p.from, to: p.to, grade: p.grade });
  }
  return out;
}

/** Comentário da nota que acabou de ser cantada + média até aqui */
function showNoteScore({ score, cents, grade, hold }) {
  const side = cents < 0 ? 'baixo' : 'alto';
  const text = cents == null ? 'Sem voz'
    : score >= 0.95 ? 'Perfeito!'
      : score >= 0.85 ? 'Muito bom!'
        : grade === 'good' ? `Bom, um pouco ${side}`
          : grade === 'near' ? `Quase, ${side}`
            : `Muito ${side}`;
  $('#ex-live').textContent = cents == null ? `${gradeText(score)} · ${text}` : `${gradeText(score)} · ${text} · afinado ${Math.round(hold * 100)}% do tempo`;
  $('#ex-live').dataset.grade = grade;
  const all = [...run.results.values()];
  $('#ex-average').textContent = gradeText(all.reduce((s, r) => s + r.score, 0) / all.length);
}

function drawExercise(t, midi) {
  const { g, w, h } = prepare($('#ex-canvas'));
  if (!w) return;
  const now = eventAt(run.events, t);
  const ahead = now || run.events.find((e) => e.start > t) || run.events.at(-1);
  const span = Math.max(12, spanOf(run.vocalize) + 8);
  const want = ahead.root + spanOf(run.vocalize) / 2;
  run.center = run.center == null ? want : run.center + (want - run.center) * 0.08;

  drawKeys(g, w, h, run.center, span);
  const y = scaleY(run.center, span, h);
  const x0 = w * PLAYHEAD;
  const x = (time) => x0 + (time - t) * PX_PER_S;
  const bar = Math.min(20, (h / span) * 0.85);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 11px system-ui, sans-serif';
  for (const e of run.events) {
    const left = x(e.start) + 1;
    const right = x(e.start + e.dur) - 1;
    if (right < 0 || left > w) continue;
    const y1 = y(e.midi);
    const y2 = y(e.midiEnd ?? e.midi);
    const result = run.results.get(e.id);
    // Contorno da barra: retângulo, ou inclinada no glissando
    g.beginPath();
    if (y1 === y2 && g.roundRect) g.roundRect(left, y1 - bar / 2, right - left, bar, 4);
    else { g.moveTo(left, y1 - bar / 2); g.lineTo(right, y2 - bar / 2); g.lineTo(right, y2 + bar / 2); g.lineTo(left, y1 + bar / 2); g.closePath(); }

    if (e.type === 'listen') {
      g.strokeStyle = 'rgba(255,255,255,0.4)';
      g.lineWidth = 1.5;
      g.setLineDash([4, 3]);
      g.stroke();
      g.setLineDash([]);
    } else {
      // A barra vai sendo pintada conforme a pessoa segura a nota: verde afinado, amarelo perto, vermelho fora
      g.save();
      g.clip();
      g.fillStyle = PENDING;
      g.fillRect(left, 0, right - left, h);
      const parts = result ? result.parts : t > e.start ? merge(strips(e, run.frames, run.tolerance, t)) : [];
      for (const p of parts) {
        g.fillStyle = p.grade ? GRADE_COLOR[p.grade] : 'rgba(18,15,28,0.65)';
        g.fillRect(x(p.from), 0, x(p.to) - x(p.from) + 0.5, h);
      }
      g.restore();
    }
    if (right - left > 26) {
      const label = result ? gradeText(result.score) : y1 === y2 ? midiLabel(e.midi).pt : `${midiLabel(e.midi).pt}→${midiLabel(e.midiEnd).pt}`;
      g.fillStyle = result ? '#120f1c' : '#fff';
      g.fillText(label, (left + right) / 2, (y1 + y2) / 2);
    }
  }

  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillRect(x0 - 1, 0, 2, h);
  drawVoice(g, run.frames, x, y);
  // Ponto no "agora", com a cor da proximidade neste instante
  if (midi != null && now?.type === 'sing') {
    g.fillStyle = GRADE_COLOR[gradeOf(closeness((midi - targetAt(now, t)) * 100, run.tolerance))];
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x0, y(midi), 7, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }

  const phase = phaseAt(run.events, t);
  const el = $('#ex-phase');
  const text = { listen: 'Ouça', sing: `Cante “${run.vocalize.syllable}”`, rest: 'Respire' }[phase];
  if (el.textContent !== text) { el.textContent = text; el.dataset.phase = phase; }
  $('#ex-target').textContent = midiLabel(now ? targetAt(now, t) : ahead.midi).pt;
  $('#ex-voice').textContent = midi == null ? '—' : midiLabel(midi).pt;
  $('#ex-count').textContent = `Repetição ${ahead.key + 1} de ${run.roots.length}`;
  $('#ex-progress').style.width = `${Math.min(100, (t / run.total) * 100)}%`;
}

function finish() {
  const { vocalize, events, results } = run;
  const sung = events.filter((e) => e.type === 'sing');
  const all = sung.map((e) => results.get(e.id) || { score: 0, cents: null });
  leaveExercise();

  const summary = summarize(all);
  const silent = all.every((r) => r.cents == null);
  const next = vocalize.level + 1;
  const wasOpen = LEVELS[next] && isUnlocked(next, store.get().best);
  const record = store.get().best[vocalize.id]?.score || 0;
  if (!silent) store.addResult(vocalize.id, summary);
  const opened = LEVELS[next] && !wasOpen && isUnlocked(next, store.get().best);

  $('#ex-stars').innerHTML = starsHtml(summary.stars);
  $('#ex-score').textContent = gradeText(summary.score);
  $('#ex-feedback').textContent = feedback(summary, silent, record);
  $('#ex-unlocked').hidden = !opened;
  if (opened) $('#ex-unlocked').textContent = `Nível ${next} liberado: ${LEVELS[next].name}!`;
  showStage('done');
}

function feedback({ score, stars, tendency, hold }, silent, record) {
  if (silent) return 'Não ouvimos sua voz. Confira o microfone e cante mais perto do aparelho. Esta tentativa não foi guardada.';
  const parts = [`Você segurou as notas afinado em ${Math.round(hold * 100)}% do tempo.`];
  if (hold < 0.5) parts.push('Sustente cada nota até o fim da barra, sem deixar a voz cair ou escorregar.');
  if (record && score > record) parts.push('Seu melhor resultado neste vocalize!');
  if (tendency != null && Math.abs(tendency) >= 12) {
    parts.push(tendency < 0
      ? 'Você tende a cantar um pouco abaixo da nota. Pense nela um pouquinho mais alta e mantenha o apoio do ar.'
      : 'Você tende a cantar um pouco acima da nota. Relaxe e use menos força.');
  }
  if (parts.length === 1) {
    parts.push(['Ouça com calma antes de cantar e tente de novo.', 'Bom começo. Repita prestando atenção no início de cada nota.',
      'Muito bem! Falta pouco para as 3 estrelas.', 'Excelente afinação!'][stars]);
  }
  return parts.join(' ');
}
