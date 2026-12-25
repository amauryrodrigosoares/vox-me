// Tela de análise vocal: recebe ou grava o áudio, roda a análise e mostra o relatório.
import { midiLabel, intervalText } from './notes.js';
import { getAudioContext, singAt, stopAll } from './synth.js';
import { Microphone } from './pitch.js';
import { prepare, scaleY, drawKeys, drawVoice, keepAwake } from './roll.js';
import { store } from './store.js';
import { VOCALIZES, gradeText, isUnlocked } from './exercises.js';
import { selectVocalize } from './train.js';
import { ANALYSIS_RATE, analyze } from './analysis.js';
import { coach } from './coach.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const MAX_SECONDS = 8 * 60;
const MAX_BYTES = 120 * 1024 * 1024;
const VIEW_S = 8;           // segundos visíveis no mapa detalhado
const PLAYHEAD = 0.35;
const COLOR = { good: '#3fc6b0', near: '#ffb547', miss: '#ff6b86', skip: '#6d6788' };
const GRADE_TEXT = { good: 'afinada', near: 'um pouco fora', miss: 'fora da nota', skip: 'passagem, não avaliada' };

const PROBLEMS = {
  silent: 'O áudio está em silêncio ou baixo demais. Confira o arquivo ou grave mais perto do microfone.',
  short: 'Encontramos poucas notas cantadas. Envie um trecho com pelo menos alguns segundos de canto.',
  mixed: 'Parece que há instrumental, outras vozes ou muito eco junto com a voz. Assim a análise pode errar bastante.',
  speech: 'Encontramos poucas notas firmes. O áudio parece mais fala do que canto, ou tem muito ruído.',
};

let go = () => {};
let job = 0;              // muda a cada nova análise ou cancelamento
let worker = null;
let recording = null;
let report = null;        // { name, audio, analysis, advice }
let pending = null;       // relatório com aviso, esperando "ver mesmo assim"
let view = { t: 0, selected: null };
let player = null;

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const shortDate = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const cleanName = (name) => name.trim().toLocaleLowerCase('pt-BR');

export function enterAnalysis(navigate) {
  go = navigate;
  if (report) { showStage('report'); draw(); return; }
  if (recording) return;
  showStage('setup');
  renderSetup();
}

/** Saiu da tela: interrompe o que estiver em andamento, mas mantém o relatório pronto */
export function leaveAnalysis() {
  stopPlayback();
  if (recording || !$('#an-working').hidden) cancel();
}

function showStage(stage) {
  for (const s of ['setup', 'record', 'working', 'report']) $(`#an-${s}`).hidden = s !== stage;
}

function cancel() {
  job++;
  worker?.terminate();
  worker = null;
  stopRecorder();
  showStage('setup');
}

function showError(text, canForce = false) {
  showStage('setup');
  $('#an-error').hidden = !text;
  $('#an-error-text').textContent = text || '';
  $('#an-force').hidden = !canForce;
  if (text) $('#an-error').scrollIntoView({ block: 'center' });
}

/* -------------------------------------------------------------- preparação */

function renderSetup() {
  const { analysisMode, analyses } = store.get();
  $$('#an-setup [data-reference]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.reference === analysisMode));
  $('#an-mode-note').textContent = analysisMode === 'backing'
    ? 'Você cantou ouvindo uma base no fone. As notas são comparadas com a afinação padrão (Lá = 440 Hz).'
    : 'Você cantou sem acompanhamento. As notas são comparadas entre si, na afinação que você mesmo escolheu.';
  $('#an-history-wrap').hidden = !analyses.length;
  const list = $('#an-history');
  list.innerHTML = '';
  for (const a of analyses.slice(-10).reverse()) {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = a.name;
    const info = document.createElement('small');
    info.textContent = `${shortDate(a.date)} · ${a.good}% do tempo afinado${a.focus ? ` · ${a.focus}` : ''}`;
    text.append(name, info);
    const score = document.createElement('strong');
    score.textContent = gradeText(a.score / 10);
    li.append(text, score);
    list.append(li);
  }
}

$$('#an-setup [data-reference]').forEach((b) => b.addEventListener('click', () => {
  store.set({ analysisMode: b.dataset.reference });
  renderSetup();
}));

$('#an-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // permite escolher o mesmo arquivo de novo
  if (file) run(file, file.name.replace(/\.[^.]+$/, ''));
});

$('#an-force').addEventListener('click', () => { if (pending) showReport(pending); });
$('#an-cancel').addEventListener('click', cancel);

/* ---------------------------------------------------------------- gravação */

$('#an-record-start').addEventListener('click', async () => {
  showError('');
  stopAll();
  const id = ++job;
  const ctx = getAudioContext();
  let stream;
  try {
    if (!window.MediaRecorder) throw new Error('sem MediaRecorder');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    if (id === job) showError(Microphone.errorMessage(err));
    return;
  }
  if (id !== job || $('[data-screen=analysis]').hidden) return stream.getTracks().forEach((t) => t.stop());

  const chunks = [];
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 160000 });
  const source = ctx.createMediaStreamSource(stream);
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  source.connect(meter);
  const buf = new Float32Array(meter.fftSize);
  const started = performance.now();
  const rec = { recorder, stream, source, release: keepAwake(), keep: false, timer: 0 };
  recording = rec;
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => { if (rec.keep) run(new Blob(chunks, { type: recorder.mimeType }), 'Minha gravação'); };
  recorder.start(1000);
  rec.timer = setInterval(() => {
    const s = (performance.now() - started) / 1000;
    meter.getFloatTimeDomainData(buf);
    const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    $('#an-level').style.width = `${Math.min(100, peak * 110)}%`;
    $('#an-level').parentElement.dataset.hot = peak > 0.97;
    $('#an-time').textContent = clock(s);
    if (s >= MAX_SECONDS - 1) finishRecording();
  }, 80);
  $('#an-time').textContent = '0:00';
  showStage('record');
});

function stopRecorder() {
  const r = recording;
  recording = null;
  if (!r) return;
  clearInterval(r.timer);
  r.release();
  r.source.disconnect();
  if (r.recorder.state !== 'inactive') r.recorder.stop();
  r.stream.getTracks().forEach((t) => t.stop());
}

function finishRecording() {
  if (!recording) return;
  recording.keep = true;
  showStage('working');
  setProgress('Abrindo o áudio…', 0);
  stopRecorder();
}
$('#an-record-stop').addEventListener('click', finishRecording);
$('#an-record-cancel').addEventListener('click', cancel);

/* ----------------------------------------------------------------- análise */

function setProgress(text, value) {
  $('#an-progress-text').textContent = text;
  $('#an-progress').style.width = `${Math.round(value * 100)}%`;
}

async function run(blob, fallbackName) {
  const id = ++job;
  pending = null;
  $('#an-error').hidden = true;
  const typed = $('#an-name').value.trim();
  showStage('working');
  setProgress('Abrindo o áudio…', 0);
  try {
    if (blob.size > MAX_BYTES) throw new UserError('O arquivo é grande demais. Envie em MP3 ou M4A, com até 8 minutos.');
    const { audio, samples } = await decode(blob);
    if (id !== job) return;
    setProgress('Ouvindo cada nota…', 0);
    const analysis = await analyzeInBackground(samples, { mode: store.get().analysisMode }, (p) => {
      if (id === job) setProgress('Ouvindo cada nota…', p);
    });
    if (id !== job) return;
    const next = { name: typed || fallbackName, named: !!typed, audio, analysis, advice: coach(analysis) };
    const { problem } = analysis.quality;
    if (!problem) return showReport(next);
    const usable = (problem === 'mixed' || problem === 'speech') && analysis.summary.count >= 5;
    pending = usable ? next : null;
    showError(PROBLEMS[problem], usable);
  } catch (err) {
    if (id !== job) return;
    showError(err instanceof UserError ? err.message : 'Não foi possível abrir este áudio. Tente em MP3, M4A ou WAV.');
  }
}

class UserError extends Error {}

/** Arquivo -> áudio mono para ouvir (taxa original) e amostras em 16 kHz para analisar */
async function decode(blob) {
  const ctx = getAudioContext();
  const full = await ctx.decodeAudioData(await blob.arrayBuffer());
  if (full.duration > MAX_SECONDS) throw new UserError('O áudio passa de 8 minutos. Corte só a música e envie de novo.');
  const audio = ctx.createBuffer(1, full.length, full.sampleRate);
  const mono = audio.getChannelData(0);
  for (let c = 0; c < full.numberOfChannels; c++) {
    const channel = full.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / full.numberOfChannels;
  }
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const off = new Offline(1, Math.max(1, Math.ceil(audio.duration * ANALYSIS_RATE)), ANALYSIS_RATE);
  const source = off.createBufferSource();
  source.buffer = audio;
  source.connect(off.destination);
  source.start();
  const samples = (await off.startRendering()).getChannelData(0);
  return { audio, samples };
}

function analyzeInBackground(samples, options, onProgress) {
  const here = () => new Promise((resolve) => setTimeout(() => resolve(analyze(samples, ANALYSIS_RATE, options)), 50));
  return new Promise((resolve, reject) => {
    let w;
    try {
      w = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
    } catch {
      here().then(resolve, reject); // navegador sem worker de módulo: analisa aqui mesmo
      return;
    }
    worker = w;
    const done = () => { w.terminate(); if (worker === w) worker = null; };
    w.onmessage = ({ data }) => {
      if (data.result) { done(); resolve(data.result); } else onProgress(data.progress);
    };
    w.onerror = (e) => { e.preventDefault(); done(); here().then(resolve, reject); };
    w.postMessage({ samples, sampleRate: ANALYSIS_RATE, options });
  });
}

/* --------------------------------------------------------------- relatório */

function showReport(next) {
  report = next;
  pending = null;
  const { analysis: a, advice, name } = next;
  const s = a.summary;
  const good = Math.round(s.good * 100);
  const near = Math.round(s.near * 100);
  view = { t: a.notes[0]?.start ?? 0, selected: null };

  $('#rp-name').textContent = name;
  $('#rp-verdict').textContent = a.quality.problem ? 'Resultado pouco confiável' : advice.verdict;
  $('#rp-score').textContent = gradeText(s.score / 10);
  $('#rp-bar').innerHTML = ['good', 'near', 'miss'].map((g) => `<div style="flex-grow:${s[g]};background:${COLOR[g]}"></div>`).join('');
  $('#rp-good').textContent = `${good}%`;
  $('#rp-near').textContent = `${near}%`;
  $('#rp-miss').textContent = `${100 - good - near}%`;
  $('#rp-key').textContent = advice.key || 'Incerto';
  $('#rp-range').textContent = s.low == null ? '—' : `${midiLabel(s.low).pt} a ${midiLabel(s.high).pt}`;
  $('#rp-range').title = s.low == null ? '' : intervalText(s.high - s.low);
  $('#rp-error').textContent = `${Math.round(s.error)} cents`;

  if (a.quality.problem) $('#rp-compare').hidden = true; else renderComparison(next, good);
  renderWarnings(a);
  renderMoments(advice);
  renderPatterns(advice);
  renderNotesTable(a);
  // Análise com aviso não entra no histórico: a nota poderia enganar
  if (!a.quality.problem) store.addAnalysis({
    name, named: next.named, mode: a.mode, score: s.score, good, error: Math.round(s.error), focus: advice.patterns[0]?.title || null,
  });
  $('#an-name').value = '';
  showStage('report');
  selectNote(null);
  window.scrollTo(0, 0);
  draw();
}

function renderComparison({ name, named, analysis }, good) {
  const before = named ? store.get().analyses.filter((x) => x.named && x.mode === analysis.mode && cleanName(x.name) === cleanName(name)).at(-1) : null;
  $('#rp-compare').hidden = !before;
  if (!before) return;
  const diff = analysis.summary.score - before.score;
  const change = Math.abs(diff) < 0.2 ? 'Nota parecida com a' : `${gradeText(Math.abs(diff) / 10)} ${diff > 0 ? 'a mais que' : 'a menos que'} a`;
  $('#rp-compare').textContent = `${change} última vez (${shortDate(before.date)}). Tempo afinado: ${before.good}% antes, ${good}% agora.`;
}

function renderWarnings(a) {
  const list = [];
  if (a.quality.problem) list.push(PROBLEMS[a.quality.problem]);
  if (a.quality.clipped) list.push('O volume estourou em alguns pontos. Na próxima, afaste um pouco o microfone.');
  if (a.mode === 'acapella' && Math.abs(a.reference.offset) >= 0.15 && !a.reference.slope) {
    list.push(`Você cantou cerca de ${Math.round(Math.abs(a.reference.offset) * 100)} cents ${a.reference.offset < 0 ? 'abaixo' : 'acima'} do diapasão. À capela isso não é erro e não tirou pontos.`);
  }
  $('#rp-warnings').innerHTML = '';
  for (const text of list) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = text;
    $('#rp-warnings').append(p);
  }
}

const node = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
};

function clipButton(label, start) {
  const b = node('button', 'btn ghost small clip', label);
  b.addEventListener('click', () => {
    const again = b.classList.contains('playing');
    stopPlayback();
    if (!again) { start(); b.classList.add('playing'); }
  });
  return b;
}

function renderMoments({ moments, best }) {
  const box = $('#rp-moments');
  box.innerHTML = '';
  $('#rp-moments-empty').hidden = moments.length > 0;
  moments.forEach((m, i) => {
    const card = node('article', 'card moment');
    const head = node('header');
    head.append(node('span', 'moment-n', i + 1), node('b', '', `${clock(m.start)} a ${clock(Math.ceil(m.end))}`));
    const row = node('div', 'row wrap');
    row.append(
      clipButton('▶ Ouvir você', () => { selectNote(m.worst); play(m.start - 0.3, m.end + 0.2); }),
      clipButton('♪ Ouvir as notas certas', () => playGuide(m)),
    );
    card.append(head, node('p', '', m.text), row);
    box.append(card);
  });
  $('#rp-best').hidden = !best;
  if (best) {
    $('#rp-best').innerHTML = '';
    const text = node('div');
    text.append(node('b', '', 'Seu melhor trecho'), node('p', 'note', `${clock(best.start)} a ${clock(Math.ceil(best.end))}: ${best.count} notas com erro médio de ${Math.round(best.error)} cents.`));
    $('#rp-best').append(text, clipButton('▶ Ouvir', () => { selectNote(null); play(best.start - 0.2, best.end + 0.2); }));
  }
}

function renderPatterns({ patterns, strengths, outOfKey, key }) {
  const box = $('#rp-patterns');
  box.innerHTML = '';
  $('#rp-patterns-empty').hidden = patterns.length > 0;
  for (const p of patterns.slice(0, 4)) {
    const card = node('article', 'card pattern');
    const tip = node('p', 'tip');
    tip.append(node('b', '', 'Como melhorar: '), p.advice);
    const vocalize = pickVocalize(p.train);
    const b = node('button', 'btn ghost small', `Treinar: ${vocalize.name}`);
    b.addEventListener('click', () => go(selectVocalize(vocalize.id) ? 'exercise' : 'train'));
    card.append(node('h4', '', p.title), node('p', '', p.text), tip, b);
    box.append(card);
  }
  $('#rp-strengths-wrap').hidden = !strengths.length;
  $('#rp-strengths').innerHTML = '';
  for (const s of strengths) $('#rp-strengths').append(node('li', '', s));

  $('#rp-outside').hidden = !outOfKey.length;
  if (outOfKey.length) {
    const where = outOfKey.slice(0, 5).map((n) => `${midiLabel(n.target).pt} em ${clock(n.start)}`).join(', ');
    $('#rp-outside').textContent = `Notas fora do tom de ${key}: ${where}${outOfKey.length > 5 ? ` e mais ${outOfKey.length - 5}` : ''}. Podem ser parte da melodia ou uma nota trocada: confira na música original. Não tiraram pontos.`;
  }
}

/** Primeiro vocalize indicado que a pessoa já liberou */
function pickVocalize(ids) {
  const { best } = store.get();
  const options = [...ids, 'tres-notas'].map((id) => VOCALIZES.find((v) => v.id === id));
  return options.find((v) => isUnlocked(v.level, best));
}

const centsText = (c) => (Math.abs(c) < 5 ? 'no centro' : `${Math.round(Math.abs(c))} cents ${c < 0 ? 'abaixo' : 'acima'}`);

function renderNotesTable({ notes }) {
  $('#rp-notes').innerHTML = notes.filter((n) => n.grade !== 'skip').map((n) =>
    `<tr><th scope="row">${clock(n.start)}</th><td>${midiLabel(n.target).pt}</td><td>${n.dur.toFixed(1).replace('.', ',')} s</td><td>${centsText(n.cents)}</td></tr>`).join('');
}

$('#rp-new').addEventListener('click', () => {
  stopPlayback();
  report = null;
  showStage('setup');
  renderSetup();
  window.scrollTo(0, 0);
});

/* ----------------------------------------------------------------- áudio */

function play(from, to = report.audio.duration) {
  stopPlayback();
  const ctx = getAudioContext();
  const { audio } = report;
  const start = Math.max(0, Math.min(from, audio.duration - 0.05));
  const source = ctx.createBufferSource();
  source.buffer = audio;
  // Gravações baixas ficam audíveis, sem estourar
  report.peak ??= audio.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const gain = ctx.createGain();
  gain.gain.value = Math.min(6, 0.9 / Math.max(0.01, report.peak));
  source.connect(gain).connect(ctx.destination);
  const p = { source, from: start, at: ctx.currentTime, to: Math.min(to, audio.duration), raf: 0 };
  source.start(0, start, p.to - start);
  player = p;
  syncPlayButton();
  const tick = () => {
    if (player !== p) return;
    view.t = p.from + Math.max(0, ctx.currentTime - p.at - (ctx.outputLatency || 0));
    if (view.t >= p.to) { view.t = p.to; stopPlayback(); draw(); return; }
    draw();
    p.raf = requestAnimationFrame(tick);
  };
  tick();
}

/** Canta as notas do trecho no lugar certo, com a mesma duração e na mesma afinação da pessoa */
function playGuide(moment) {
  const ctx = getAudioContext();
  const t0 = ctx.currentTime + 0.1;
  for (const n of moment.notes) singAt(n.target + n.ref, t0 + n.start - moment.start, Math.max(0.15, n.dur));
  const p = { timer: setTimeout(() => { if (player === p) stopPlayback(); }, (moment.end - moment.start + 0.3) * 1000) };
  player = p;
}

function stopPlayback() {
  const p = player;
  player = null;
  $$('#an-report .clip.playing').forEach((b) => b.classList.remove('playing'));
  if (p) {
    cancelAnimationFrame(p.raf);
    clearTimeout(p.timer);
    try { p.source?.stop(); } catch { /* já terminou */ }
    if (!p.source) stopAll();
  }
  syncPlayButton();
}

function syncPlayButton() {
  const on = !!player?.source;
  $('#rp-play').textContent = on ? '❚❚ Pausar' : '▶ Ouvir';
}
$('#rp-play').addEventListener('click', () => {
  if (player?.source) return stopPlayback();
  const { analysis } = report;
  play(view.t >= analysis.duration - 0.2 ? 0 : view.t);
});

/* ------------------------------------------------------------------ mapa */

function selectNote(index) {
  view.selected = index;
  const n = index == null ? null : report.analysis.notes[index];
  $('#rp-note').textContent = n
    ? `${midiLabel(n.target).pt} · ${n.grade === 'skip' ? '' : `${centsText(n.cents)} · `}${GRADE_TEXT[n.grade]} · ${n.dur.toFixed(1).replace('.', ',')} s`
    : 'Toque numa nota para ver os detalhes. Arraste para andar pela música.';
}

function draw() {
  if (!report || $('#an-report').hidden) return;
  drawOverview();
  drawDetail();
  $('#rp-clock').textContent = `${clock(view.t)} / ${clock(report.analysis.duration)}`;
  const slider = $('#rp-overview');
  slider.setAttribute('aria-valuemax', Math.round(report.analysis.duration));
  slider.setAttribute('aria-valuenow', Math.round(view.t));
  slider.setAttribute('aria-valuetext', clock(view.t));
}

function pitchRange() {
  const targets = report.analysis.notes.map((n) => n.target);
  const low = Math.min(...targets);
  const high = Math.max(...targets);
  return { center: (low + high) / 2, span: Math.max(12, high - low + 4) };
}

function drawOverview() {
  const { g, w, h } = prepare($('#rp-overview'));
  const { notes, duration } = report.analysis;
  const { center, span } = pitchRange();
  const y = scaleY(center, span, h);
  const x = (t) => (t / duration) * w;
  g.fillStyle = 'rgba(124,92,255,0.22)';
  g.fillRect(x(view.t - VIEW_S * PLAYHEAD), 0, x(VIEW_S), h);
  for (const n of notes) {
    g.fillStyle = COLOR[n.grade];
    g.fillRect(x(n.start), y(n.target) - 2, Math.max(1.5, x(n.dur) - 0.5), 4);
  }
  g.fillStyle = '#fff';
  g.fillRect(x(view.t) - 1, 0, 2, h);
}

const detailX = (w) => (t) => w * PLAYHEAD + ((t - view.t) / VIEW_S) * w;

function drawDetail() {
  const { g, w, h } = prepare($('#rp-detail'));
  if (!w) return;
  const { notes, contour, reference } = report.analysis;
  const { center, span } = pitchRange();
  drawKeys(g, w, h, center, span);
  const y = scaleY(center, span, h);
  const x = detailX(w);
  const bar = Math.max(9, Math.min(18, (h / span) * 0.95));
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 11px system-ui, sans-serif';
  notes.forEach((n, i) => {
    const left = x(n.start);
    const width = Math.max(3, x(n.end) - left - 1);
    if (left + width < 0 || left > w) return;
    const top = y(n.target) - bar / 2;
    g.beginPath();
    if (g.roundRect) g.roundRect(left, top, width, bar, 4); else g.rect(left, top, width, bar);
    g.globalAlpha = n.grade === 'skip' ? 0.3 : 0.6;
    g.fillStyle = COLOR[n.grade];
    g.fill();
    g.globalAlpha = 1;
    if (i === view.selected) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
    // Nome acima da barra; a seta diz o lado do erro sem depender da cor
    if (width > 22 && n.grade !== 'skip') {
      const arrow = n.grade === 'good' ? '' : n.cents < 0 ? ' ↓' : ' ↑';
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillText(midiLabel(n.target).pt + arrow, left + width / 2, top - 9 > 6 ? top - 9 : top + bar + 9);
    }
  });

  // Linha da voz, já descontada a referência de afinação da pessoa
  const points = [];
  const first = Math.max(0, Math.floor((view.t - VIEW_S * PLAYHEAD - contour.offset) / contour.hop) - 1);
  const last = Math.min(contour.midi.length - 1, first + Math.ceil(VIEW_S / contour.hop) + 2);
  for (let i = first; i <= last; i++) {
    const t = contour.offset + i * contour.hop;
    const m = contour.midi[i];
    points.push({ t, midi: Number.isNaN(m) ? null : m - reference.offset - reference.slope * t });
  }
  drawVoice(g, points, x, y);
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillRect(w * PLAYHEAD - 1, 0, 2, h);
}

function seek(t) {
  const playing = !!player?.source;
  stopPlayback();
  view.t = Math.max(0, Math.min(report.analysis.duration, t));
  if (playing) play(view.t); else draw();
}

const overview = $('#rp-overview');
const seekFrom = (e) => {
  const box = overview.getBoundingClientRect();
  seek(((e.clientX - box.left) / box.width) * report.analysis.duration);
};
overview.addEventListener('pointerdown', (e) => { overview.setPointerCapture(e.pointerId); stopPlayback(); seekFrom(e); });
overview.addEventListener('pointermove', (e) => { if (overview.hasPointerCapture(e.pointerId)) seekFrom(e); });
overview.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -2, ArrowRight: 2, ArrowDown: -2, ArrowUp: 2, PageDown: -10, PageUp: 10 }[e.key];
  if (!step) return;
  e.preventDefault();
  seek(view.t + step);
});

const detail = $('#rp-detail');
let drag = null;
detail.addEventListener('pointerdown', (e) => {
  detail.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, t: view.t, moved: false };
});
detail.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 6) return;
  if (!drag.moved) { drag.moved = true; drag.t = view.t; drag.x = e.clientX; stopPlayback(); return; }
  seek(drag.t - (dx / detail.clientWidth) * VIEW_S);
});
detail.addEventListener('pointercancel', () => { drag = null; });
detail.addEventListener('pointerup', (e) => {
  const tapped = drag && !drag.moved;
  drag = null;
  if (!tapped) return;
  const box = detail.getBoundingClientRect();
  const t = view.t + ((e.clientX - box.left) / box.width - PLAYHEAD) * VIEW_S;
  const i = report.analysis.notes.findIndex((n) => t >= n.start - 0.03 && t <= n.end + 0.03);
  selectNote(i < 0 ? null : i);
  draw();
});

window.addEventListener('resize', draw);
document.addEventListener('voxme:cleared', () => { stopPlayback(); report = null; });
