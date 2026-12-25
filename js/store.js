// Dados guardados só neste aparelho (localStorage). Nada é enviado.
const KEY = 'voxme';
const DAY = 86400000;

const empty = () => ({
  profile: null,   // { sex, low, high, estimated }
  tests: [],       // { date, sex, low, high }
  best: {},        // por vocalize: { stars, score, times, total }
  days: [],        // dias com treino: 'AAAA-MM-DD'
  mode: 'echo',
  length: 'short',
  singWith: 'backing', // análise vocal: 'backing' (com base) ou 'acapella'
  lateMs: 0,       // ajuste fino entre a voz e a base ao ouvir, em ms
  analyses: [],    // resumo de cada análise vocal (o áudio não é guardado)
});

let data = load();

function load() {
  try {
    return { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return empty(); // sem localStorage (modo privado) ou dados corrompidos
  }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* segue só em memória */ }
}

export const store = {
  get: () => data,
  set(patch) { Object.assign(data, patch); save(); },
  clear() { data = empty(); save(); },

  /** Guarda um teste de extensão. Devolve as notas novas conquistadas. */
  addTest({ sex, low, high }, now = new Date()) {
    const test = { date: now.toISOString(), sex, low: Math.round(low), high: Math.round(high) };
    const before = data.tests.filter((t) => t.sex === sex);
    const gained = { low: null, high: null };
    if (before.length) {
      if (test.low < Math.min(...before.map((t) => t.low))) gained.low = test.low;
      if (test.high > Math.max(...before.map((t) => t.high))) gained.high = test.high;
    }
    data.tests.push(test);
    data.profile = { sex, low: test.low, high: test.high, estimated: false };
    save();
    return gained;
  },

  addAnalysis(entry, now = new Date()) {
    data.analyses = [...data.analyses, { date: now.toISOString(), ...entry }].slice(-50);
    save();
  },

  addResult(id, { score, stars }, now = new Date()) {
    const b = data.best[id] || { stars: 0, score: 0, times: 0, total: 0 };
    data.best[id] = {
      stars: Math.max(b.stars, stars),
      score: Math.max(b.score, score),
      times: b.times + 1,
      total: b.total + score,
    };
    const day = dayKey(now);
    if (!data.days.includes(day)) data.days.push(day);
    save();
  },
};

/** Data local no formato AAAA-MM-DD */
export function dayKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Dias seguidos de treino. Hoje ainda sem treino não quebra a sequência. */
export function streak(days, now = new Date()) {
  const set = new Set(days);
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export const daysSince = (iso, now = new Date()) => Math.floor((now - new Date(iso)) / DAY);
