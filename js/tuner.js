// Afinador livre: mostra a nota cantada em tempo real, com nota alvo opcional.
import { midiLabel, freqToMidi, smoother, noteToMidi } from './notes.js';
import { Microphone } from './pitch.js';
import { singAt, stopAll, getAudioContext } from './synth.js';
import { prepare, scaleY, drawKeys, drawVoice, keepAwake } from './roll.js';
import { store } from './store.js';

const $ = (sel) => document.querySelector(sel);
const WINDOW_S = 6;        // segundos visíveis no gráfico
const SPAN = 16;           // semitons visíveis
const IN_TUNE = 10;        // cents: ponteiro verde
const HOLD = 25;           // cents: a nota conta como segura
const DROPOUT = 0.2;       // s: falhas curtas não zeram a contagem
const KEY_W = 42;

const mic = new Microphone();
const st = {
  on: false, target: null, drone: false, muteUntil: 0, center: null,
  points: [], smooth: smoother(0.08), hold: null, best: 0, release: () => {},
};

const seconds = (s) => `${s.toFixed(1).replace('.', ',')} s`;

export function enterTuner() {
  buildKeyboard();
  $('#tn-error').hidden = true;
  resetReadout();
  draw(0);
}

export function leaveTuner() {
  mic.stop();
  stopAll();
  st.release();
  st.on = false;
  st.drone = false;
  st.hold = null;
  updateControls();
}

function resetReadout() {
  $('#tn-note').textContent = '—';
  $('#tn-sub').textContent = st.on ? 'Cante um “áá”' : 'Toque em começar e cante';
  setStatus('', 'Esperando sua voz');
  $('#tn-mark').style.left = '50%';
}

function setStatus(kind, text) {
  const el = $('#tn-status');
  if (el.textContent !== text) el.textContent = text;
  el.dataset.kind = kind;
}

function updateControls() {
  $('#tn-toggle').classList.toggle('on', st.on);
  $('#tn-toggle-label').textContent = st.on ? 'Parar' : 'Começar a ouvir';
  $('#tn-target').textContent = st.target == null ? 'Nota alvo: livre' : `Nota alvo: ${midiLabel(st.target).pt}`;
  $('#tn-clear').hidden = st.target == null;
  $('#tn-drone').hidden = st.target == null;
  $('#tn-drone').setAttribute('aria-pressed', st.drone);
  document.querySelectorAll('#tn-keys button').forEach((b) =>
    b.setAttribute('aria-pressed', Number(b.dataset.midi) === st.target));
}

/* ---------------------------------------------------------------- teclado */

function buildKeyboard() {
  const keys = $('#tn-keys');
  const p = store.get().profile;
  if (!keys.childElementCount) {
    let x = 0;
    for (let m = noteToMidi('C2'); m <= noteToMidi('C6'); m++) {
      const black = [1, 3, 6, 8, 10].includes(m % 12);
      const b = document.createElement('button');
      b.dataset.midi = m;
      b.className = black ? 'key black' : 'key white';
      b.setAttribute('aria-label', midiLabel(m).pt);
      b.style.left = `${black ? x - 13 : x}px`;
      if (!black) { b.textContent = midiLabel(m).pt; x += KEY_W; }
      b.addEventListener('click', () => setTarget(m));
      keys.append(b);
    }
    keys.style.width = `${x}px`;
  }
  updateControls();
  const focus = st.target ?? (p ? (p.low + p.high) / 2 : noteToMidi('C4'));
  const el = keys.querySelector(`[data-midi="${Math.round(focus)}"]`);
  const box = keys.parentElement;
  box.scrollLeft = el.offsetLeft - box.clientWidth / 2;
}

function setTarget(midi) {
  st.target = midi;
  st.hold = null;
  st.center = midi;
  playTarget();
  updateControls();
  if (!st.on) draw(0);
}

function playTarget() {
  stopAll();
  if (st.target == null) return;
  const now = getAudioContext().currentTime + 0.05;
  if (st.drone) {
    singAt(st.target, now, 600);
    st.muteUntil = 0;
  } else {
    singAt(st.target, now, 1.4);
    st.muteUntil = now + 1.7; // não confundir o som do app com a voz
  }
}

$('#tn-clear').addEventListener('click', () => {
  st.target = null;
  st.drone = false;
  st.hold = null;
  st.muteUntil = 0;
  stopAll();
  updateControls();
  if (!st.on) draw(0);
});

$('#tn-drone').addEventListener('click', () => {
  st.drone = !st.drone;
  if (st.drone) playTarget(); else stopAll();
  updateControls();
});

/* ----------------------------------------------------------------- escuta */

$('#tn-toggle').addEventListener('click', async () => {
  if (st.on) { leaveTuner(); resetReadout(); return; }
  $('#tn-error').hidden = true;
  Object.assign(st, { points: [], smooth: smoother(0.08), hold: null, best: 0 });
  try {
    if (!(await mic.start(onFrame))) return;
  } catch (err) {
    $('#tn-error').textContent = Microphone.errorMessage(err);
    $('#tn-error').hidden = false;
    return;
  }
  st.on = true;
  st.release = keepAwake();
  updateControls();
  resetReadout();
  showHold(0);
});

function onFrame({ freq }, nowMs) {
  const t = nowMs / 1000;
  const muted = getAudioContext().currentTime < st.muteUntil;
  const midi = st.smooth(t, freq && !muted ? freqToMidi(freq) : null);
  st.points.push({ t, midi });
  while (st.points.length && st.points[0].t < t - WINDOW_S) st.points.shift();

  if (midi != null) readout(midi, freq);
  else if (muted) setStatus('', 'Ouça a nota…');
  else setStatus('', 'Esperando sua voz');
  updateHold(midi, t);
  draw(t);
}

function readout(midi, freq) {
  const ref = st.target ?? Math.round(midi);
  const cents = Math.round((midi - ref) * 100);
  const { pt, en } = midiLabel(midi);
  $('#tn-note').textContent = pt;
  $('#tn-sub').textContent = `${en} · ${freq.toFixed(0)} Hz`;
  $('#tn-mark').style.left = `${50 + Math.max(-50, Math.min(50, cents))}%`;

  const abs = Math.abs(cents);
  const dir = cents < 0 ? 'suba' : 'desça';
  if (abs <= IN_TUNE) setStatus('good', '✓ Afinado');
  else if (abs <= 50) setStatus('near', `${cents < 0 ? '↑ Um pouco baixo' : '↓ Um pouco alto'}: ${dir}`);
  else {
    const n = Math.max(1, Math.round(abs / 100));
    setStatus('miss', `${cents < 0 ? '↑ Suba' : '↓ Desça'} ${n} semiton${n === 1 ? '' : 's'}`);
  }
}

function updateHold(midi, t) {
  const h = st.hold;
  if (midi != null) {
    const ref = st.target ?? (h ? h.ref : Math.round(midi));
    if (Math.abs(midi - ref) * 100 <= HOLD) {
      if (h && h.ref === ref) h.last = t;
      else st.hold = { ref, start: t, last: t };
    }
  }
  if (st.hold && t - st.hold.last > DROPOUT) st.hold = null;
  const held = st.hold ? st.hold.last - st.hold.start : 0;
  st.best = Math.max(st.best, held);
  showHold(held);
}

function showHold(held) {
  $('#tn-hold').textContent = seconds(held);
  $('#tn-best').textContent = seconds(st.best);
}

function draw(t) {
  const { g, w, h } = prepare($('#tn-canvas'));
  if (!w) return;
  const last = st.points.findLast?.((p) => p.midi != null);
  const p = store.get().profile;
  const want = last ? last.midi : st.target ?? (p ? (p.low + p.high) / 2 : 60);
  if (st.center == null) st.center = want;
  // Só acompanha a voz quando ela chega perto da borda, para o fundo não tremer
  if (Math.abs(want - st.center) > SPAN * 0.3) st.center += (want - st.center) * 0.12;

  drawKeys(g, w, h, st.center, SPAN);
  const y = scaleY(st.center, SPAN, h);
  if (st.target != null) {
    const band = Math.max(8, (h / SPAN) * 0.5);
    g.fillStyle = 'rgba(63,198,176,0.35)';
    g.fillRect(0, y(st.target) - band / 2, w, band);
  }
  drawVoice(g, st.points, (pt) => w - 10 - ((t - pt) / WINDOW_S) * (w - 10), y);
}
