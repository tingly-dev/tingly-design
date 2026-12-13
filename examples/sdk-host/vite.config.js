import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig(({ isPreview }) => {
  if (!isPreview) return {
    plugins: [{
      name: 'sandbox-assets',
      buildStart() {
        cpSync('node_modules/tingly-design/sandbox', 'public/design/sandbox', { recursive: true });
      },
    }],
  };

  // Local demo only. Never put a shared backend credential in client code.
  const { BACKEND, DC_API_TOKEN } = process.env;
  if (!/^http:\/\/127\.0\.0\.1:\d+\/(td|sdk)$/.test(BACKEND) || !DC_API_TOKEN) {
    throw new Error('Set BACKEND (loopback URL ending in /td or /sdk) and DC_API_TOKEN');
  }
  return {
    preview: {
      host: '127.0.0.1', strictPort: true, cors: false,
      proxy: {
        '^/design/api/': {
          target: BACKEND,
          rewrite: path => path.slice('/design'.length),
          changeOrigin: true,
          headers: { authorization: `Bearer ${DC_API_TOKEN}` },
        },
      },
    },
  };
});
