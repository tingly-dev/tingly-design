// Ported from Tingly Box's homepage (homepage/vite.config.ts, ef996d0ba).
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { LANGS, langPath, redirectScript } from './src/products.ts';

const page = (path: string) => fileURLToPath(new URL(`${path}index.html`, import.meta.url));

// The site root's first script opens the language picked last (src/products.ts).
const langRedirect = (): Plugin => ({
  name: 'lang-redirect',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace('/* lang-redirect */', redirectScript()),
  },
});

// GitHub Pages serves the site from /tingly-design/; relative asset URLs keep the
// build portable (custom domain, local preview) without hard-coding that base.
export default defineConfig({
  base: './',
  plugins: [langRedirect()],
  build: {
    // One page per language: / and /zh/.
    rolldownOptions: {
      input: Object.fromEntries(LANGS.map((l) => [l.id, page(langPath(l))])),
    },
  },
});
