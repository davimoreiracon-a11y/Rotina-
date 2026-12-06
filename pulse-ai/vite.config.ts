import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

/**
 * Service worker próprio (sem Workbox): gera public sw.js com a lista de
 * recursos estáticos do build. Só o "app shell" é cacheado — nenhuma
 * resposta de API (dados de saúde) passa pelo Cache Storage.
 */
function pulseServiceWorker(): Plugin {
  return {
    name: 'pulse-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const assets = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const shell = ['./', './index.html', './manifest.webmanifest', ...assets.map((a) => './' + a)];
      const version = createHash('sha256').update(shell.join('|')).digest('hex').slice(0, 12);
      const template = readFileSync(new URL('./src/pwa/sw-template.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template
          .replace('__PULSE_VERSION__', version)
          .replace('__PULSE_SHELL__', JSON.stringify([...new Set(shell)])),
      });
    },
  };
}

/**
 * Content-Security-Policy via <meta> (o GitHub Pages não permite cabeçalhos próprios).
 * Scripts só do próprio site; conexões só ao próprio site e ao Supabase configurado.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'pulse-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const api = process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).origin : '';
      const ws = api.replace(/^http/, 'ws');
      const csp = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        `connect-src 'self' ${api} ${ws}`.trim(),
        "worker-src 'self'",
        "manifest-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join('; ');
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pulseServiceWorker(), contentSecurityPolicy()],
  build: {
    outDir: '../pulse',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: { supabase: ['@supabase/supabase-js'] },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as never);
