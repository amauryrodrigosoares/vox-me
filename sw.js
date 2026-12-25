// Service worker: deixa o app funcionando offline depois da primeira visita.
const CACHE = 'voxme-v7';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'js/analysis-worker.js',
  'js/analysis.js',
  'js/app.js',
  'js/backing.js',
  'js/coach.js',
  'js/exercises.js',
  'js/hold.js',
  'js/notes.js',
  'js/pitch.js',
  'js/progress.js',
  'js/recorder-worklet.js',
  'js/reference.js',
  'js/review.js',
  'js/roll.js',
  'js/scale.js',
  'js/store.js',
  'js/synth.js',
  'js/train.js',
  'js/tuner.js',
  'js/voices.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Rede primeiro (para pegar atualizações), cache como reserva offline
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // no-cache: confere a versão no servidor, para não misturar arquivos novos e antigos
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
