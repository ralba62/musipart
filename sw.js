/*
 * Musipart – fonctionnement hors ligne.
 * Les fichiers de l'appli sont gardés dans le cache du navigateur après la première visite.
 * Les pages sont toujours redemandées au réseau d'abord : les mises à jour arrivent toutes seules.
 * Aucune partition n'est jamais mise en cache ni envoyée : elles restent dans la page.
 */
const VERSION = 'musipart-2026-12-16-3';
const SHELL = [
  './', 'index.html', 'analyse.js', 'conducteur.html', 'conducteur.js', 'conducteur-moteur.js', 'conducteur-gravure.js', 'mentions-legales.html', 'manifest.webmanifest',
  'logo.png', 'favicon.png', 'favicon.ico', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'lib/tesseract/tesseract.min.js', 'lib/tesseract/worker.min.js',
  'lib/pdfjs/pdf.min.mjs', 'lib/pdfjs/pdf.worker.min.mjs',
  'lib/pdfjs/wasm/jbig2.wasm', 'lib/pdfjs/wasm/openjpeg.wasm',
  'lib/pdf-lib.min.js', 'lib/jszip.min.js',
  'lib/lang/eng.traineddata.gz', 'lib/lang/fra.traineddata.gz',
  // Moteur OCR : le navigateur choisit la variante adaptée au processeur
  'lib/core/tesseract-core-lstm.wasm.js', 'lib/core/tesseract-core-simd-lstm.wasm.js', 'lib/core/tesseract-core-relaxedsimd-lstm.wasm.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isPage = req.mode === 'navigate' || /\.(html|js|mjs|webmanifest)$/.test(new URL(req.url).pathname) && !/\/lib\//.test(req.url);
  if (isPage) {
    // Réseau d'abord (mises à jour), cache si hors ligne
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else {
    // Bibliothèques et images : cache d'abord 
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })));
  }
});
