// Progresso: sequência de dias, evolução da extensão e estrelas por vocalize.
import { midiLabel, intervalText } from './notes.js';
import { store, streak, daysSince } from './store.js';
import { VOCALIZES, gradeText } from './exercises.js';
import { starsText } from './train.js';

const $ = (sel) => document.querySelector(sel);
const MAX_TESTS = 8;
const RETEST_DAYS = 7;
const shortDate = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function enterProgress() {
  const { tests, best, days, profile } = store.get();
  const done = Object.values(best);
  $('#pg-streak').textContent = streak(days);
  $('#pg-times').textContent = done.reduce((n, b) => n + b.times, 0);
  $('#pg-stars').textContent = `${done.reduce((n, b) => n + b.stars, 0)}/${VOCALIZES.length * 3}`;

  const sex = profile?.sex;
  const mine = tests.filter((t) => t.sex === sex);
  renderRange(mine.slice(-MAX_TESTS));
  const last = mine.at(-1);
  $('#pg-retest').textContent = last ? 'Refazer o teste' : 'Fazer o teste de extensão';
  $('#pg-retest-note').textContent = !last
    ? 'Faça o teste para começar a acompanhar sua extensão.'
    : daysSince(last.date) >= RETEST_DAYS
      ? `Seu último teste foi há ${daysSince(last.date)} dias. Que tal medir de novo?`
      : 'Refaça uma vez por semana, com a voz aquecida, para ver a evolução.';

  $('#pg-vocalizes').innerHTML = VOCALIZES.map((v) => {
    const b = best[v.id];
    return `<tr><th scope="row">${v.name}</th>
      <td class="stars" aria-label="${b?.stars || 0} de 3 estrelas">${starsText(b?.stars || 0)}</td>
      <td>${b ? gradeText(b.total / b.times) : '—'}</td>
      <td>${b?.times || 0}</td></tr>`;
  }).join('');
}

/** Uma barra vertical por teste, da nota mais grave à mais aguda */
function renderRange(tests) {
  const box = $('#pg-range');
  $('#pg-range-wrap').hidden = !tests.length;
  if (!tests.length) return;

  const min = Math.min(...tests.map((t) => t.low)) - 3;
  const max = Math.max(...tests.map((t) => t.high)) + 3;
  const pct = (m) => ((m - min) / (max - min)) * 100;
  let grid = '';
  for (let m = Math.ceil(min / 12) * 12; m <= max; m += 12) {
    grid += `<div class="rg-line" style="bottom:${pct(m)}%"><span>${midiLabel(m).pt}</span></div>`;
  }
  const cols = tests.map((t) => {
    const text = `${shortDate(t.date)}: ${midiLabel(t.low).pt} a ${midiLabel(t.high).pt}, ${intervalText(t.high - t.low)}`;
    return `<div class="rg-col" tabindex="0" role="img" aria-label="${text}" data-tip="${text}">
      <div class="rg-bar" style="bottom:${pct(t.low)}%;height:${pct(t.high) - pct(t.low)}%">
        <span class="rg-high">${midiLabel(t.high).pt}</span><span class="rg-low">${midiLabel(t.low).pt}</span>
      </div></div>`;
  }).join('');
  box.innerHTML = `
    <div class="rg-plot">${grid}<div class="rg-cols">${cols}</div></div>
    <div class="rg-dates">${tests.map((t) => `<span>${shortDate(t.date)}</span>`).join('')}</div>
    <p class="note rg-tip" aria-live="polite"></p>`;

  const tip = box.querySelector('.rg-tip');
  const show = (t) => { tip.textContent = `${shortDate(t.date)}: ${intervalText(t.high - t.low)}, de ${midiLabel(t.low).pt} a ${midiLabel(t.high).pt}`; };
  show(tests.at(-1));
  box.querySelectorAll('.rg-col').forEach((col, i) => {
    for (const ev of ['pointerenter', 'focus', 'click']) col.addEventListener(ev, () => show(tests[i]));
  });
}

$('#pg-clear').addEventListener('click', () => {
  if (!confirm('Apagar testes, estrelas e histórico deste aparelho? Não dá para desfazer.')) return;
  store.clear();
  document.dispatchEvent(new CustomEvent('voxme:cleared'));
  enterProgress();
});
