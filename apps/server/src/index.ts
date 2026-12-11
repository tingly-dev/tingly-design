/**
 * The server entry in the repository (`pnpm dev`, `pnpm start`), configured by the
 * environment and the config file like the bundle's `node server.mjs`
 * (docs/en/embedding.md). The bundle's server.mjs runs `tingly-design serve`
 * (cli.ts), which starts the server the same way.
 */
import { CONFIG } from './config';
import { runServer } from './serve';

await runServer({
  // `PORT` and `DC_HOST` win; `server.port` / `server.host` are the config's defaults
  port: CONFIG.server.port ?? 8787,
  host: CONFIG.server.host || '127.0.0.1',
});
