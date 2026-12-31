import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Keep only the woff2 source of every @font-face that offers one. KaTeX lists woff2, woff and ttf
 * for each of its 20 faces; every browser the editor runs in reads woff2, so the other two are
 * never fetched by the SPA and, in the SDK's library build (which inlines every asset not marked
 * `?no-inline`, see `fontFiles` in vite.sdk.config.ts), would sit in styles.css as base64.
 */
export const woff2Only = {
  postcssPlugin: 'woff2-only',
  AtRule: {
    'font-face'(rule: { walkDecls(prop: string, each: (decl: { value: string }) => void): void }) {
      rule.walkDecls('src', (decl) => {
        const sources = decl.value.split(/,(?![^(]*\))/).map((s) => s.trim());
        const woff2 = sources.filter((s) => /format\(\s*["']?woff2["']?\s*\)/.test(s));
        if (woff2.length && woff2.length < sources.length) decl.value = woff2.join(', ');
      });
    },
  },
};

// 127.0.0.1, not localhost: the server listens on IPv4 loopback, and localhost may resolve to ::1 first
const api = `http://127.0.0.1:${process.env.DC_SERVER_PORT ?? 8787}`;

export default defineConfig({
  // relative asset URLs: the same build runs at / or under a host's prefix such as /design/ (src/base.ts)
  base: './',
  plugins: [react()],
  css: { postcss: { plugins: [woff2Only] } },
  // loaded on first use inside a doc; pre-bundled so the dev server never reloads the page mid-edit when one is first drawn
  optimizeDeps: { include: ['katex', 'mermaid'] },
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/sandbox': { target: api, changeOrigin: false },
    },
  },
});
