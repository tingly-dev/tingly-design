import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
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

/**
 * The editor's own faces under names a host's page cannot already use (`TD-Inter Variable`, `TD-KaTeX_Main`, …).
 * The SDK build renames them in its stylesheet and in `@tingly/ui`'s font stack; the standalone page runs that same
 * build's script, so its stylesheet takes the same names.
 */
export const renameFonts = (value: string): string => value.replace(/(?<!TD-)(?:Inter Variable|KaTeX_\w+)/g, (name) => `TD-${name}`);
const tdFonts = {
  postcssPlugin: 'td-fonts',
  Declaration(decl: { prop: string; value: string }) {
    // only on a change: postcss visits a changed declaration again
    const value = /^(font(-family)?|--[\w-]+)$/.test(decl.prop) ? renameFonts(decl.value) : decl.value;
    if (value !== decl.value) decl.value = value;
  },
};

/** What the SDK's chunks import from React (it is external there), each served to the standalone page as a module. */
const VENDOR = { react: 'react', 'react-jsx-runtime': 'react/jsx-runtime', 'react-dom': 'react-dom', 'react-dom-client': 'react-dom/client' } as const;
const VENDOR_ID = '\0td-vendor:';

/**
 * The production standalone page is a shell over the SDK build (`.design/sdk-package.md`, "One editor build"):
 * this build writes `index.html`, the page's stylesheet (`src/shell.ts`, its faces in the SDK's `sdk/fonts/`) and React as ES modules; the page
 * names those modules in an import map and runs `sdk/spa.js`, which `vite.sdk.config.ts` builds into `dist/sdk/`.
 */
function spaShell(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: 'td-spa-shell',
    apply: 'build',
    config: () => ({
      build: {
        // every face a file, as in the SDK, so the two stylesheets share all of sdk/fonts/
        assetsInlineLimit: (file: string) => (file.endsWith('.woff2') ? false : undefined),
        rolldownOptions: {
          input: { index: 'index.html', ...Object.fromEntries(Object.keys(VENDOR).map((name) => [`vendor-${name}`, VENDOR_ID + name])) },
          output: {
            entryFileNames: (chunk: { name: string }) => (chunk.name.startsWith('vendor-') ? 'vendor/[name]-[hash].js' : 'assets/[name]-[hash].js'),
            // the same faces as the SDK's styles.css, by the same content-hashed names: the page reads sdk/fonts/, which
            // the SDK build (run after this one) writes, so the bundle carries each face once (checked in vite.sdk.config.ts)
            assetFileNames: (asset: { names: string[] }) => (asset.names.some((n) => n.endsWith('.woff2')) ? 'sdk/fonts/[name]-[hash][extname]' : 'assets/[name]-[hash][extname]'),
          },
          // the vendor modules export exactly what React does, so the SDK's chunks find every name they import
          preserveEntrySignatures: 'strict',
        },
      },
    }),
    resolveId: (id) => (id.startsWith(VENDOR_ID) ? id : null),
    load(id) {
      if (!id.startsWith(VENDOR_ID)) return null;
      const spec = VENDOR[id.slice(VENDOR_ID.length) as keyof typeof VENDOR];
      const names = Object.keys(require(spec) as object).filter((k) => k !== 'default' && k !== '__esModule' && /^[A-Za-z_$][\w$]*$/.test(k));
      return `import m from '${spec}';\nexport default m;\nexport const { ${names.join(', ')} } = m;\n`;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('/src/main.tsx', '/src/shell.ts'),
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html'];
        if (!page || page.type !== 'asset') return this.error('index.html was not built');
        const imports: Record<string, string> = {};
        let shell: string | undefined;
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
          if (chunk.name === 'index') shell = chunk.fileName;
          else if (chunk.name.startsWith('vendor-')) imports[VENDOR[chunk.name.slice(7) as keyof typeof VENDOR]] = `./${chunk.fileName}`;
        }
        if (!shell || Object.keys(imports).length !== Object.keys(VENDOR).length) return this.error('the shell or a vendor module is missing');
        const tag = new RegExp(`<script type="module"[^>]*src="\\./${shell.replace(/[.]/g, '\\.')}"[^>]*></script>`);
        const html = String(page.source);
        if (!tag.test(html)) return this.error(`no script tag for ${shell} in index.html`);
        // the shell's script only carried the stylesheet; the editor is the SDK build's
        page.source = html.replace(tag, '').replace('</body>', `<script type="importmap">${JSON.stringify({ imports })}</script>\n<script type="module" src="./sdk/spa.js"></script>\n</body>`);
        delete bundle[shell];
      },
    },
  };
}

// 127.0.0.1, not localhost: the server listens on IPv4 loopback, and localhost may resolve to ::1 first
const api = `http://127.0.0.1:${process.env.DC_SERVER_PORT ?? 8787}`;

export default defineConfig(({ command }) => ({
  // relative asset URLs: the same build runs at / or under a host's prefix such as /design/ (src/base.ts)
  base: './',
  plugins: [react(), spaShell()],
  css: { postcss: { plugins: command === 'build' ? [woff2Only, tdFonts] : [woff2Only] } },
  // the SDK build writes dist/sdk/ after this one (package.json's build), so this build empties dist/ first
  build: { emptyOutDir: true },
  // loaded on first use inside a doc; pre-bundled so the dev server never reloads the page mid-edit when one is first drawn
  optimizeDeps: { include: ['katex', 'mermaid'] },
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/sandbox': { target: api, changeOrigin: false },
    },
  },
}));
