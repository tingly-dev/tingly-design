import { defineConfig } from 'vite';

// Separate from the SPA: the host owns React, routing and stylesheet loading.
export default defineConfig({
  base: './',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: '../../dist/tingly-design/sdk',
    emptyOutDir: false,
    lib: { entry: 'src/sdk/index.ts', formats: ['es'], fileName: () => 'react.js', cssFileName: 'styles' },
    rolldownOptions: {
      onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning); },
      external: /^react(?:-dom)?(?:\/|$)/,
      plugins: [{
        name: 'sdk-browser-entry',
        transform(code, id) {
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
        generateBundle(_, bundle) {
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
