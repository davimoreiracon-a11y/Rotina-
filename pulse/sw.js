/* Pulse AI — service worker
 *
 * Política de cache:
 *  - Somente o "app shell" (HTML, JS, CSS, ícones) do próprio domínio é cacheado.
 *  - Requisições a outros domínios (Supabase: autenticação e dados de saúde) NUNCA
 *    passam pelo cache: o SW não as intercepta.
 *  - Dados já sincronizados ficam em IndexedDB por usuário (apagados no logout),
 *    não no Cache Storage.
 */
const VERSION = 'bb07f799e2ab';
const CACHE = 'pulse-shell-' + VERSION;
const SHELL = ["./","./index.html","./manifest.webmanifest","./assets/index-CnnV06qY.css","./assets/supabase-CE_DhTe5.js","./assets/index-91JksFbf.js","./assets/SleepScreen-COh6GyqY.js","./assets/HealthScreen-DSO2qT7D.js","./assets/ManualEntry-D3Y1DzBb.js","./assets/ActivityScreen-Dm8zPs19.js","./assets/charts-j87b7SLQ.js","./assets/IntelligenceScreen-R1VGmFHp.js","./assets/ProfileSheet-FmNUvwby.js"];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pulse-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase e qualquer API externa: rede direta
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;

  // Navegação: rede primeiro (versão nova), cache como fallback offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true }).then((r) => r || caches.match('./'))),
    );
    return;
  }
  // Recursos com hash no nome: cache primeiro.
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic' && url.pathname.includes('/assets/')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })),
  );
});
