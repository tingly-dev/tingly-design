import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'vite';
import { renameFonts, woff2Only } from './vite.config';

/**
 * Ship the fonts as files beside styles.css. Library mode inlines every asset as base64, which put ~640 KB of
 * woff2 (Inter's subsets, KaTeX's 20 faces) into the stylesheet every host loads up front, used or not. `?no-inline`
 * is Vite's opt-out: the face is emitted under assets/ and styles.css names it by a relative URL, so a browser
 * fetches only the faces a page draws (unicode-range, KaTeX only with a formula) and a host's bundler copies them.
 */
const fontFiles = {
  postcssPlugin: 'design-sdk-font-files',
  AtRule: {
    'font-face'(rule: { walkDecls(prop: string, each: (decl: { value: string }) => void): void }) {
      rule.walkDecls('src', (decl) => {
        decl.value = decl.value.replace(/url\((['"]?)(?!data:)([^'")?#]+\.woff2)\1\)/g, (_, q, path) => `url(${q}${path}?no-inline${q})`);
      });
    },
  },
};

// The one editor build: the SDK's entries, where the host owns React, routing and stylesheet loading, and the
// standalone page's `spa` entry (not exported; `vite.config.ts` builds the shell that runs it), sharing every chunk.
export default defineConfig({
  base: './',
  // Prefix at build time rather than requiring @scope support from the host WebView.
  css: { postcss: { plugins: [woff2Only, fontFiles, {
    postcssPlugin: 'design-sdk-scope',
    Once(root) {
      const scope = ':where([data-design-editor], [data-design-portals])';
      // @font-face and @keyframes register names globally even with scoped selectors.
      // Hosts commonly zero every element's margin and padding (`* { margin: 0; padding: 0 }`); the editor's
      // controls rely on the browser's own (a button's 1px 6px, a checkbox's 3px). Give them back first, at
      // zero specificity, so any rule of the editor still wins and only a host's bare reset loses.
      if (root.source?.input.file?.endsWith('/src/styles.css')) root.prepend({ selector: ':where(*)', nodes: [
        { prop: 'margin', value: 'revert' }, { prop: 'padding', value: 'revert' },
      ] });
      // Custom properties (`--ui`) carry font stacks too.
      root.walkDecls(/^(font(-family)?|--[\w-]+)$/, decl => {
        decl.value = renameFonts(decl.value);
      });
      const animations = new Set<string>();
      root.walkAtRules('keyframes', rule => {
        animations.add(rule.params);
        rule.params = `td-sdk-${rule.params}`;
      });
      root.walkDecls(/^animation(-name)?$/, decl => {
        decl.value = decl.value.replace(/[\w-]+/g, name => animations.has(name) ? `td-sdk-${name}` : name);
      });
      root.walkRules(rule => {
        if (rule.parent?.type === 'atrule' && rule.parent.name.endsWith('keyframes')) return;
        // Portals need the tokens and typography, not the full-page background or dimensions.
        if (rule.selector === 'body') {
          const typography = rule.cloneBefore({ selector: scope });
          typography.walkDecls(d => { if (['overflow', 'background'].includes(d.prop)) d.remove(); });
          rule.selector = '[data-design-editor]';
          return;
        }
        rule.selectors = [...new Set(rule.selectors.map(selector => {
          if (['html', '#root', 'body'].includes(selector)) return '[data-design-editor]';
          if (/^(:root|body)\b/.test(selector)) return selector.replace(/^(:root|body)\b/, scope);
          return `${scope} ${selector}`;
        }))];
      });
    },
  }] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    // inside the standalone build, which serves it as <base>/sdk/; scripts/sdk.mjs copies it into the bundle's sdk/
    outDir: 'dist/sdk',
    emptyOutDir: true,
    lib: { entry: { react: 'src/sdk/index.ts', create: 'src/sdk/create.tsx', document: 'src/sdk/document.tsx', spa: 'src/spa.tsx' }, formats: ['es'], fileName: (_, entry) => `${entry}.js`, cssFileName: 'styles' },
    rolldownOptions: {
      onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning); },
      external: /^react(?:-dom)?(?:\/|$)/,
      // ES library mode mangles but keeps whitespace; drop it too, as the SDK's esbuild entries (client, portal,
      // preview) already do. Comments still keep the pure annotations a host's bundler tree-shakes by.
      // Name assets explicitly: with library mode's implicit `[name].[ext]`, Vite writes the CSS's font URLs as if
      // styles.css sat in assetsDir (`../x.woff2`). Fonts go to sdk/fonts/ with a content hash; styles.css stays put.
      output: { minify: { codegen: true }, assetFileNames: ({ names }) => names.some(n => n.endsWith('.woff2')) ? 'fonts/[name]-[hash][extname]' : '[name][extname]' },
      plugins: [{
        name: 'sdk-browser-entry',
        transform(code, id) {
          if (id.endsWith('/packages/tingly-ui/src/theme/fonts.ts')) return code.replaceAll('Inter Variable', 'TD-Inter Variable');
          // CommonJS dependencies otherwise emit a browser-time require of external peers.
          if (id.includes('/node_modules/') && /\.[cm]?js$/.test(id)) {
            const imports = new Map<string, string>();
            const transformed = code.replace(/\brequire\((['"])(react(?:-dom)?(?:\/[\w-]+)?)\1\)/g, (_, _quote, name) => {
              if (!imports.has(name)) imports.set(name, `__sdkPeer${imports.size}`);
              return imports.get(name)!;
            });
            if (imports.size) return [...imports].map(([name, local]) => `import * as ${local} from '${name}';`).join('\n') + '\n' + transformed;
          }
          if (id.endsWith('/src/sdk/index.ts')) return `import '@fontsource-variable/inter/wght.css'; import '../styles.css';\n${code}`;
        },
        writeBundle() {
          // The standalone page's stylesheet (vite.config.ts, built first) names its faces in sdk/fonts/; each must be one this build wrote.
          const assets = resolve(import.meta.dirname, 'dist/assets');
          for (const css of existsSync(assets) ? readdirSync(assets).filter(f => f.endsWith('.css')) : []) {
            for (const [, font] of readFileSync(join(assets, css), 'utf8').matchAll(/url\(["']?\.\.\/sdk\/fonts\/([^"')]+)["']?\)/g)) {
              if (!existsSync(resolve(import.meta.dirname, 'dist/sdk/fonts', font))) this.error(`dist/assets/${css} names sdk/fonts/${font}, which the SDK build did not write`);
            }
          }
        },
        generateBundle(_, bundle) {
          // The document entry is a Markdown value and nothing else: no editor store, request client, Portal or MUI in its static graph.
          const seen = new Set<string>();
          const walk = (name: string) => {
            const chunk = bundle[name];
            if (!chunk || chunk.type !== 'chunk' || seen.has(name)) return;
            seen.add(name);
            for (const id of chunk.moduleIds) {
              if (/\/apps\/editor\/src\/(store\/|api\.ts|editEngine|Console|components\/(?!docs\/|Toasts))|\/packages\/portal\/|\/node_modules\/(@mui|@emotion)\//.test(id)) this.error(`Unexpected document SDK module ${id}`);
            }
            chunk.imports.forEach(walk);
          };
          walk('document.js');
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk') continue;
            if (/\(["']react(?:-dom)?(?:\/[\w-]+)?["']\)/.test(chunk.code)) {
              this.error(`Runtime React require in ${chunk.fileName}`);
            }
            for (const id of chunk.moduleIds) {
              if (/\/node_modules\/(react|react-dom|hono)\/|\/apps\/server\//.test(id)) this.error(`Unexpected SDK module ${id}`);
            }
          }
        },
      }],
    },
  },
});
