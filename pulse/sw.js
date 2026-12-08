/* Pulse AI — service worker
 *
 * Política de cache:
 *  - Somente o "app shell" (HTML, JS, CSS, ícones) do próprio domínio é cacheado.
 *  - Requisições a outros domínios (Supabase: autenticação e dados de saúde) NUNCA
 *    passam pelo cache: o SW não as intercepta.
 *  - Dados já sincronizados ficam em IndexedDB por usuário (apagados no logout),
 *    não no Cache Storage.
 */
const VERSION = 'da323e9341d1';
const CACHE = 'pulse-shell-' + VERSION;
const SHELL = ["./","./index.html","./manifest.webmanifest","./assets/index-BTwM1zcW.css","./assets/supabase-CE_DhTe5.js","./assets/index-AB9x8AaQ.js","./assets/SleepScreen-_kltrLyP.js","./assets/HealthScreen-3-9gMdZb.js","./assets/ManualEntry-DkMPiZVy.js","./assets/ActivityScreen-r-6FFt80.js","./assets/charts-kyxHhjGn.js","./assets/IntelligenceScreen-l4e0IFQN.js","./assets/ProfileSheet-4Yhq8Cut.js"];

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
