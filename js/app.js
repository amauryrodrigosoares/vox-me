import { midiLabel, freqToMidi, centsOff, intervalText, median, smoother } from './notes.js';
import { Microphone, detectPitch } from './pitch.js';
import { playSequence, stopAll } from './synth.js';
import { VOICE_TYPES, CHART_RANGE, DETECT_RANGE, REFERENCE_SCALES, CHALLENGE_LIMIT, PITCH_OPTIONS, demoNotes, classify, judgeAttempt } from './voices.js';
import { store } from './store.js';
import { HoldDetector, HOLD_MS } from './hold.js';
import { enterTuner, leaveTuner } from './tuner.js';
import { enterTrain, enterExercise, leaveExercise } from './train.js';
import { enterProgress } from './progress.js';
import { enterAnalysis, leaveAnalysis } from './review.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const RECORD_MS = 8000;      // duração máxima de cada gravação

const state = { screen: 'intro', sex: null, low: null, high: null, history: [], testScreen: 'intro', gained: null };
restoreTest();

/** Traz de volta o último teste feito neste aparelho */
function restoreTest() {
  const p = store.get().profile;
  if (p && !p.estimated) Object.assign(state, { sex: p.sex, low: p.low, high: p.high, testScreen: 'result' });
}
const mic = new Microphone();

/* ---------------------------------------------------------------- navegação */

const ORDER = ['intro', 'sex', 'types', 'low', 'high', 'result'];

const TAB_OF = { train: 'train', exercise: 'train', analysis: 'analysis', tuner: 'tuner', progress: 'progress' };

function go(screen, { push = true } = {}) {
  if (state.screen === 'tuner') leaveTuner();
  if (state.screen === 'exercise') leaveExercise();
  if (state.screen === 'analysis' && screen !== 'analysis') leaveAnalysis();
  stopAll();
  stopRecording();
  const inTest = ORDER.includes(screen);
  if (inTest) state.testScreen = screen;
  if (push && state.screen !== screen) state.history.push(state.screen);
  state.screen = screen;

  const section = screen === 'low' || screen === 'high' ? 'capture' : screen;
  $$('.screen').forEach((el) => { el.hidden = el.dataset.screen !== section; });

  $('#back').hidden = !previous();
  $('#steps').hidden = !inTest || screen === 'intro';
  $$('.tabs button').forEach((b) => {
    if (b.dataset.tab === (TAB_OF[screen] || 'test')) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const idx = ORDER.indexOf(screen);
  $$('#steps li').forEach((li) => {
    const i = ORDER.indexOf(li.dataset.for);
    li.classList.toggle('done', i < idx);
    li.classList.toggle('current', i === idx);
  });

  if (screen === 'types') renderTypes();
  if (screen === 'low' || screen === 'high') enterCapture(screen);
  if (screen === 'result') renderResult();
  if (screen === 'train') enterTrain(() => go('exercise'));
  if (screen === 'exercise' && !enterExercise()) return go('train', { push: false });
  if (screen === 'tuner') enterTuner();
  if (screen === 'progress') enterProgress();
  if (screen === 'analysis') enterAnalysis(go);
  window.scrollTo(0, 0);
}

/** Tela anterior, ou null se não há para onde voltar */
function previous() {
  if (state.history.length) return state.history.at(-1);
  if (state.screen === 'exercise') return 'train';
  return ['sex', 'types', 'low', 'high'].includes(state.screen) ? ORDER[ORDER.indexOf(state.screen) - 1] : null;
}

$('#back').addEventListener('click', () => {
  const prev = previous();
  state.history.pop();
  if (prev) go(prev, { push: false });
});

document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-tab]');
  if (!target) return;
  state.history = [];
  go(target.dataset.tab === 'test' ? state.testScreen : target.dataset.tab, { push: false });
});

// Em segundo plano o navegador pausa a análise: encerra o que estiver ouvindo
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ['tuner', 'exercise'].includes(state.screen)) go(state.screen, { push: false });
});

document.addEventListener('voxme:cleared', () => {
  Object.assign(state, { sex: null, low: null, high: null, testScreen: 'intro', gained: null });
});

document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-go]');
  if (target) go(target.dataset.go);
});

$$('[data-sex]').forEach((btn) =>
  btn.addEventListener('click', () => {
    state.low = state.high = null;
    state.sex = btn.dataset.sex;
    go('types');
  }),
);

/* ------------------------------------------------------- gráfico de extensão */

/** Barra horizontal sobre um teclado, mostrando uma extensão. */
function rangeRow({ label, low, high, color, highlight = false }) {
  const { min, max } = CHART_RANGE[state.sex];
  const pct = (m) => ((Math.min(max, Math.max(min, m)) - min) / (max - min)) * 100;
  const row = document.createElement('div');
  row.className = 'range-row' + (highlight ? ' highlight' : '');
  row.innerHTML = `
    <span class="range-label">${label}</span>
    <div class="range-track">
      <div class="keys"></div>
      <div class="range-bar" style="left:${pct(low)}%;width:${pct(high) - pct(low)}%;--c:${color}">
        <span>${midiLabel(low).pt}</span><span>${midiLabel(high).pt}</span>
      </div>
      <div class="range-marker" hidden></div>
    </div>`;
  row.markAt = (m) => {
    const mk = $('.range-marker', row);
    mk.hidden = m == null;
    if (m != null) mk.style.left = `${pct(m)}%`;
  };
  return row;
}

function axisRow() {
  const { min, max } = CHART_RANGE[state.sex];
  const row = document.createElement('div');
  row.className = 'range-row axis';
  let ticks = '';
  for (let m = Math.ceil(min / 12) * 12; m <= max; m += 12) {
    ticks += `<span style="left:${((m - min) / (max - min)) * 100}%">${midiLabel(m).pt}</span>`;
  }
  row.innerHTML = `<span class="range-label"></span><div class="range-track">${ticks}</div>`;
  return row;
}

/* ------------------------------------------------------------ tipos de voz */

function playButton(label, notes, row, btnClass = 'btn ghost small') {
  const btn = document.createElement('button');
  btn.className = btnClass;
  btn.innerHTML = `▶ ${label}`;
  btn.addEventListener('click', async () => {
    if (btn.classList.contains('playing')) { stopAll(); return; }
    $$('.playing').forEach((b) => b.classList.remove('playing'));
    btn.classList.add('playing');
    await playSequence(notes, { noteDur: 0.6, lastHold: 1.3, onNote: (m) => row && row.markAt(m) });
    btn.classList.remove('playing');
    row && row.markAt(null);
  });
  return btn;
}

function renderTypes() {
  const list = $('#types-list');
  list.innerHTML = '';
  for (const type of VOICE_TYPES[state.sex]) {
    const card = document.createElement('article');
    card.className = 'type-card';
    card.style.setProperty('--c', type.color);
    card.innerHTML = `
      <header>
        <h3>${type.name}</h3>
        <span class="range-text">${midiLabel(type.low).pt} – ${midiLabel(type.high).pt}</span>
      </header>
      <p>${type.desc}</p>`;
    const chart = document.createElement('div');
    chart.className = 'range-chart compact';
    const row = rangeRow({ label: '', low: type.low, high: type.high, color: type.color });
    chart.append(row);
    card.append(chart);
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.append(
      playButton('Ouvir', demoNotes(type.low, type.high), row),
      playButton('Grave', [type.low], row, 'btn text small'),
      playButton('Agudo', [type.high], row, 'btn text small'),
    );
    card.append(actions);
    list.append(card);
  }
}

/* ---------------------------------------------------------------- captura */

const cap = {
  kind: null,
  recording: false,
  timer: 0,
  startedAt: 0,
  segments: [],     // notas sustentadas: { midi, start, end }
  current: null,    // segmento em andamento
  recent: [],       // últimas leituras, para suavizar o display
  trace: [],        // pontos para o gráfico { t, midi }
  result: null,
  target: null,     // nota sugerida na tentativa de ir além
  outcome: null,    // resultado da última tentativa de ir além
  history: [],      // tentativas de ir além nesta etapa
  suggestion: null, // nota escolhida no seletor
  attempt: 0,       // muda sempre que algo interrompe a gravação
};

const COPY = {
  low: {
    title: 'Sua nota mais grave',
    hint: 'Ouça a referência descendo e acompanhe. Depois grave: comece numa nota confortável e vá descendo devagar. A nota só vale se você segurá-la firme por 1 segundo, limpa e sem chiado.',
    label: 'Sua nota mais grave',
  },
  high: {
    title: 'Sua nota mais aguda',
    hint: 'Ouça a referência subindo. Depois grave: vá subindo devagar. A nota só vale se você segurá-la firme por 1 segundo. Não precisa gritar nem forçar.',
    label: 'Sua nota mais aguda',
  },
};

function enterCapture(kind) {
  cap.kind = kind;
  $('#cap-title').textContent = COPY[kind].title;
  $('#cap-hint').textContent = COPY[kind].hint;
  $('#cap-error').hidden = true;
  resetCaptureUi();
  const saved = kind === 'low' ? state.low : state.high;
  if (saved != null) showCaptureResult(saved);
}

function resetCaptureUi() {
  cap.result = null;
  cap.outcome = null;
  cap.history = [];
  cap.target = null;
  cap.suggestion = null;
  cap.trace = [];
  $('#cap-result').hidden = true;
  $('#cap-record').hidden = false;
  $('#tuner-note').textContent = '—';
  $('#tuner-sub').textContent = 'Toque em gravar e cante um “áá”';
  $('#cents-mark').style.left = '50%';
  $('#level-bar').style.width = '0%';
  drawTrace();
}

$('#cap-ref').addEventListener('click', async () => {
  const btn = $('#cap-ref');
  if (btn.classList.contains('playing')) { stopAll(); return; }
  stopRecording();
  btn.classList.add('playing');
  $('span', btn).textContent = 'Tocando… (toque para parar)';
  await playSequence(REFERENCE_SCALES[state.sex][cap.kind], {
    noteDur: 0.7,
    lastHold: 1.4,
    onNote: (m) => {
      $('#tuner-note').textContent = midiLabel(m).pt;
      $('#tuner-sub').textContent = `Referência · ${midiLabel(m).en}`;
    },
  });
  btn.classList.remove('playing');
  $('span', btn).textContent = 'Ouvir referência';
  if (!cap.recording) {
    $('#tuner-note').textContent = '—';
    $('#tuner-sub').textContent = 'Agora toque em gravar e cante';
  }
});

$('#cap-record').addEventListener('click', () => (cap.recording ? finishRecording() : startRecording()));
$('#cap-retry').addEventListener('click', () => {
  if (cap.kind === 'low') state.low = null; else state.high = null;
  resetCaptureUi();
  startRecording();
});
$('#cap-hear').addEventListener('click', () => cap.result != null && playSequence([cap.result], { lastHold: 1.5 }));
$('#cap-next').addEventListener('click', () => {
  if (cap.kind === 'low') return go('high');
  if (state.low == null) return go('low');
  // Voltar e avançar sem regravar não conta como um teste novo
  if (state.dirty) state.gained = store.addTest(state);
  state.dirty = false;
  go('result');
});

/* ---- ir além: o app sugere uma nota mais extrema e a pessoa tenta alcançar */

const bestNote = () => (cap.kind === 'low' ? state.low : state.high);
const away = () => (cap.kind === 'low' ? -1 : 1);

function showChallenge() {
  const limit = CHALLENGE_LIMIT[state.sex][cap.kind];
  const first = Math.round(bestNote()) + away();
  const done = (first - limit) * away() > 0;
  $('#cap-challenge').hidden = done;
  if (done) return;
  $('#ch-title').textContent = cap.kind === 'low' ? 'Consegue ir mais grave?' : 'Consegue ir mais agudo?';
  $('#ch-msg').textContent = cap.history.length
    ? 'Use ↓ e ↑ para escolher outra nota.'
    : 'Ouça a nota sugerida e tente alcançar. Se arranhar ou apertar a garganta, pare por aqui.';
  $('#ch-history').hidden = !cap.history.length;
  $('#ch-history').textContent = `Tentativas: ${cap.history
    .map((h) => `${midiLabel(h.target).pt} ${h.kind === 'progress' ? '↗' : h.kind === 'success' ? '✓' : '✕'}`).join(' · ')}`;
  suggest(cap.suggestion ?? first);
}

/** Escolhe a nota sugerida, sempre além do melhor resultado e dentro do limite */
function suggest(midi) {
  const limit = CHALLENGE_LIMIT[state.sex][cap.kind];
  const first = Math.round(bestNote()) + away();
  const lo = Math.min(first, limit);
  const hi = Math.max(first, limit);
  cap.suggestion = Math.max(lo, Math.min(hi, midi));
  $('#ch-note').textContent = midiLabel(cap.suggestion).pt;
  const again = cap.outcome && cap.outcome.target === cap.suggestion && cap.outcome.kind !== 'success';
  $('#ch-try').textContent = `▶ Tentar ${midiLabel(cap.suggestion).pt}${again ? ' de novo' : ''}`;
  $('#ch-down').disabled = cap.suggestion <= lo;
  $('#ch-up').disabled = cap.suggestion >= hi;
}

$('#ch-down').addEventListener('click', () => suggest(cap.suggestion - 1));
$('#ch-up').addEventListener('click', () => suggest(cap.suggestion + 1));
$('#ch-try').addEventListener('click', async () => {
  const target = cap.suggestion;
  stopRecording();
  const attempt = cap.attempt;
  $('#cap-error').hidden = true;
  $('#cap-result').hidden = true;
  cap.trace = [];
  cap.target = target;
  $('#tuner').dataset.outcome = '';
  $('#tuner-note').textContent = midiLabel(target).pt;
  $('#tuner-sub').textContent = 'Ouça a nota sugerida…';
  drawTrace();
  $('#tuner').scrollIntoView({ block: 'center' });
  await playSequence([target], { lastHold: 1.8 });
  if (attempt !== cap.attempt) return; // saiu da tela ou começou outra coisa
  await startRecording(target);
  if (!cap.recording && attempt === cap.attempt) showCaptureResult(bestNote());
});

const OUTCOME_ICON = { success: '✓', progress: '↗', fail: '✕', silent: '…' };

function finishChallenge(notes) {
  const { target } = cap;
  const before = bestNote();
  const r = judgeAttempt(cap.kind, notes, before, target);
  if (r.improved) {
    if (cap.kind === 'low') state.low = r.value; else state.high = r.value;
    state.dirty = true;
  }
  const kind = r.attempt == null ? 'silent' : r.reached ? 'success' : r.improved ? 'progress' : 'fail';
  cap.outcome = { kind, target, attempt: r.attempt, improved: r.improved };
  cap.history.push({ target, kind });
  // Conseguiu: já sugere a próxima. Senão, mantém a mesma nota para tentar de novo.
  cap.suggestion = kind === 'success' ? null : target;
  if (kind === 'success') navigator.vibrate?.([40, 60, 40]);
  showCaptureResult(bestNote());
}

/** Quadro colorido que diz o que aconteceu na última tentativa */
function renderOutcome() {
  const o = cap.outcome;
  $('#ch-outcome').hidden = !o;
  $('#cap-new').hidden = !o?.improved;
  $('#tuner').dataset.outcome = o?.kind || '';
  if (!o) return;
  const name = (m) => midiLabel(m).pt;
  const side = cap.kind === 'low' ? 'grave' : 'aguda';
  const best = name(bestNote());
  const [title, text] = {
    success: ['Conseguiu!', `Você cantou ${name(o.attempt)}. Agora ela é a sua nota mais ${side}.`],
    progress: ['Quase lá!', `Você chegou em ${name(o.attempt)}, sua nova nota mais ${side}. Faltou meio tom para ${name(o.target)}.`],
    fail: ['Não foi desta vez', `Saiu ${name(o.attempt)}, e a meta era ${name(o.target)}. Sua melhor nota continua sendo ${best}.`],
    silent: ['Não deu para registrar', 'Nenhuma nota foi segurada por 1 segundo. Sustente até o medidor ficar verde.'],
  }[o.kind];
  $('#ch-outcome').dataset.kind = o.kind;
  $('#oc-icon').textContent = OUTCOME_ICON[o.kind];
  $('#oc-title').textContent = title;
  $('#oc-text').textContent = text;
}

async function startRecording(target = null) {
  stopAll();
  cap.target = target;
  $('#cap-error').hidden = true;
  cap.hold = new HoldDetector();
  cap.smooth = smoother(0.08);
  cap.trace = [];
  cap.result = null;
  $('#cap-result').hidden = true;
  $('#cap-record').hidden = false;
  try {
    if (!(await mic.start(onFrame, PITCH_OPTIONS[state.sex]))) return; // saiu da tela antes de liberar o microfone
  } catch (err) {
    return showError(Microphone.errorMessage(err));
  }
  cap.recording = true;
  cap.startedAt = performance.now();
  $('#cap-record').classList.add('on');
  $('#cap-record-label').textContent = 'Parar';
  $('#tuner-sub').textContent = target == null ? 'Ouvindo…' : `Sua vez: tente ${midiLabel(target).pt}`;
  cap.timer = setTimeout(finishRecording, RECORD_MS);
  showHold(null);
}

function stopRecording() {
  clearTimeout(cap.timer);
  mic.stop();
  cap.attempt++;
  cap.recording = false;
  $('#cap-record').classList.remove('on');
  $('#cap-record-label').textContent = 'Gravar';
  $('#cap-record').style.setProperty('--p', 0);
  $('#hold').hidden = true;
}

function finishRecording() {
  if (!cap.recording) return;
  const notes = cap.hold.finish();
  stopRecording();
  if (cap.target != null) return finishChallenge(notes);
  if (!notes.length) {
    $('#tuner-sub').textContent = 'Não deu para ouvir uma nota firme';
    return showError('Nenhuma nota foi segurada por 1 segundo. Chegue mais perto do microfone e sustente a nota firme até o medidor ficar verde.');
  }
  const midi = cap.kind === 'low' ? Math.min(...notes) : Math.max(...notes);
  if (cap.kind === 'low') state.low = midi; else state.high = midi;
  state.dirty = true;
  cap.suggestion = null;
  cap.outcome = null;
  cap.history = [];
  showCaptureResult(midi);
}

function showCaptureResult(midi) {
  cap.target = null;
  cap.result = Math.round(midi);
  const { pt, en } = midiLabel(midi);
  $('#cap-result-label').textContent = cap.outcome ? 'Sua melhor nota até agora' : COPY[cap.kind].label;
  $('#cap-result-note').textContent = `${pt} (${en})`;
  $('#tuner-note').textContent = pt;
  $('#cap-result').hidden = false;
  $('#cap-record').hidden = true;

  const bad = state.low != null && state.high != null && state.high <= state.low;
  if (cap.kind === 'high' && bad) {
    showError('A nota aguda saiu igual ou mais grave que a nota grave. Toque em Repetir e tente subir mais.');
    $('#cap-next').disabled = true;
    $('#cap-challenge').hidden = true;
  } else {
    $('#cap-next').disabled = false;
    showChallenge();
  }
  renderOutcome();
  // Depois de uma tentativa, as duas saídas ficam claras: tentar (destaque) ou seguir com a melhor nota
  const trying = !!cap.outcome && !$('#cap-challenge').hidden;
  $('#ch-try').className = trying ? 'btn primary big' : 'btn ghost';
  $('#cap-next').className = trying ? 'btn ghost big' : 'btn primary big';
  $('#cap-next').textContent = cap.outcome ? `Continuar com ${pt} →` : 'Continuar';
  drawTrace();
  $('#tuner-sub').textContent = 'Seu melhor até aqui';
  $('#cap-result').scrollIntoView({ block: cap.outcome ? 'start' : 'end' });
}

function showError(msg) {
  const el = $('#cap-error');
  el.textContent = msg;
  el.hidden = false;
}

/** Medidor de "segure a nota": enche até 1 s e fica verde quando a nota vale */
function showHold(status) {
  const box = $('#hold');
  box.hidden = !cap.recording;
  const held = status ? Math.min(status.held, HOLD_MS) : 0;
  $('#hold-fill').style.width = `${(held / HOLD_MS) * 100}%`;
  box.dataset.done = !!status?.done;
  const seconds = (ms) => (ms / 1000).toFixed(1).replace('.', ',');
  $('#hold-text').textContent = !status
    ? `Segure a nota por ${seconds(HOLD_MS)} s para ela valer`
    : status.done
      ? `✓ ${midiLabel(status.midi).pt} registrada`
      : `Segurando ${midiLabel(status.midi).pt}: ${seconds(held)} de ${seconds(HOLD_MS)} s`;
}

function onFrame({ freq, clarity, rms }, now) {
  const elapsed = now - cap.startedAt;
  $('#level-bar').style.width = `${Math.min(100, rms * 600)}%`;
  $('#cap-record').style.setProperty('--p', Math.min(1, elapsed / RECORD_MS));

  const range = DETECT_RANGE[state.sex];
  let midi = freq ? freqToMidi(freq) : null;
  if (midi != null && (midi < range.min || midi > range.max || clarity < 0.8)) midi = null;
  const smooth = cap.smooth(now / 1000, midi);

  if (smooth != null) {
    const { pt, en } = midiLabel(smooth);
    $('#tuner-note').textContent = pt;
    $('#tuner-sub').textContent = `${en} · ${freq.toFixed(0)} Hz`;
    $('#cents-mark').style.left = `${50 + centsOff(smooth)}%`;
    cap.trace.push({ t: elapsed, midi: smooth });
  }
  showHold(cap.hold.push(now, smooth));
  drawTrace();
}

/* -------------------------------------------- gráfico da voz em tempo real */

function drawTrace() {
  const canvas = $('#pitch-canvas');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !state.sex) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const { min, max } = CHART_RANGE[state.sex];
  const y = (m) => h - ((m - min) / (max - min)) * h;
  const x = (t) => (t / RECORD_MS) * w;

  // Linhas do teclado (Dó em destaque)
  g.font = '10px system-ui, sans-serif';
  for (let m = min; m <= max; m++) {
    const isC = m % 12 === 0;
    const black = [1, 3, 6, 8, 10].includes(m % 12);
    g.fillStyle = black ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
    g.fillRect(0, y(m + 0.5), w, (y(m - 0.5) - y(m + 0.5)) - 1);
    if (isC) {
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillText(midiLabel(m).pt, 4, y(m) + 3);
    }
  }

  // Faixas dos tipos de voz (bem sutis)
  for (const type of VOICE_TYPES[state.sex]) {
    g.fillStyle = type.color + '22';
    const xs = w - 6 - VOICE_TYPES[state.sex].indexOf(type) * 6;
    g.fillRect(xs - 4, y(type.high), 4, y(type.low) - y(type.high));
  }

  // Resultado já encontrado
  if (cap.result != null) {
    g.strokeStyle = '#ffd166';
    g.setLineDash([6, 5]);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, y(cap.result));
    g.lineTo(w, y(cap.result));
    g.stroke();
    g.setLineDash([]);
  }

  // Nota sugerida
  if (cap.target != null) {
    g.fillStyle = 'rgba(63,198,176,0.45)';
    g.fillRect(0, y(cap.target + 0.5), w, y(cap.target - 0.5) - y(cap.target + 0.5));
  }

  // Curva da voz
  g.fillStyle = '#7c5cff';
  for (const p of cap.trace) {
    g.beginPath();
    g.arc(x(p.t), y(p.midi), 2.2, 0, Math.PI * 2);
    g.fill();
  }
}
window.addEventListener('resize', drawTrace);

/* --------------------------------------------------------------- resultado */

function renderResult() {
  const { sex, low, high } = state;
  if (low == null || high == null) return go('low', { push: false });
  const ranking = classify(sex, low, high);
  const best = ranking[0].type;

  $('#res-title').textContent = best.name;
  $('#res-title').style.color = best.color;
  $('#res-desc').textContent = best.desc;
  $('#res-low').textContent = midiLabel(low).pt;
  $('#res-high').textContent = midiLabel(high).pt;
  $('#res-span').textContent = intervalText(high - low);

  const chart = $('#res-chart');
  chart.innerHTML = '';
  chart.append(axisRow());
  const me = rangeRow({ label: 'Você', low, high, color: '#7c5cff', highlight: true });
  chart.append(me);
  let bestRow = me;
  for (const type of VOICE_TYPES[sex]) {
    const row = rangeRow({ label: type.name, low: type.low, high: type.high, color: type.color });
    if (type === best) bestRow = row;
    chart.append(row);
  }

  $('#res-scores').innerHTML = ranking.map(({ type, score }) => `
    <div class="score">
      <span>${type.name}</span>
      <div class="score-bar"><div style="width:${Math.round(score * 100)}%;--c:${type.color}"></div></div>
      <b>${Math.round(score * 100)}%</b>
    </div>`).join('');

  const notes = [state.gained?.low, state.gained?.high].filter((m) => m != null).map((m) => midiLabel(m).pt);
  $('#res-gained').hidden = !notes.length;
  $('#res-gained').textContent = notes.length === 1
    ? `Nova nota conquistada: ${notes[0]}!`
    : `Novas notas conquistadas: ${notes.join(' e ')}!`;
  state.gained = null;

  const warn = $('#res-warning');
  warn.hidden = high - low >= 12;
  warn.textContent = 'Sua extensão medida ficou menor que uma oitava. Vale refazer com calma, aquecendo a voz antes: o resultado fica mais confiável.';

  const replace = (id, label, notes, row) => {
    const old = $(id);
    const btn = playButton(label, notes, row, 'btn ghost');
    btn.id = id.slice(1);
    old.replaceWith(btn);
  };
  replace('#res-play-me', 'Ouvir minha extensão', demoNotes(low, high), me);
  replace('#res-play-type', `Ouvir ${best.name}`, demoNotes(best.low, best.high), bestRow);
}

$('#res-again').addEventListener('click', () => {
  state.low = state.high = null;
  go('low');
});

// Quem já tem perfil cai direto no treino
if (store.get().profile) go('train', { push: false });
else go('intro', { push: false });

/* -------------------------------------------------------------- PWA */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// Exposto para testes manuais no console
window.voxme = { state, detectPitch, go };
