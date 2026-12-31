import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where everything lives, for both ways the server runs:
 *
 * - from the repository (`pnpm dev`, `pnpm start`): this file is
 *   apps/server/src/paths.ts and the editor, sandbox and projects sit in
 *   their workspace folders;
 * - from the bundle a host ships (`pnpm bundle`, see docs/en/embedding.md):
 *   server.mjs sits next to tingly-design.json, editor/, sdk/, sandbox/, scripts/
 *   and .claude/skills/. The bundle carries no sample projects.
 *
 * Kept apart from layout.ts so `config.ts` can read the config file without a
 * cycle: paths → config → layout.
 */

const here = dirname(fileURLToPath(import.meta.url));

/** The bundle's manifest: its presence is what tells the two layouts apart. */
export const MANIFEST = 'tingly-design.json';
export const BUNDLED = existsSync(join(here, MANIFEST));

/** The repository root, or the bundle folder. Claude Code runs here, so it finds .claude/skills and scripts/. */
export const ROOT = resolve(process.env.DC_ROOT ?? (BUNDLED ? here : join(here, '../../..')));
export const EDITOR_DIST = join(ROOT, BUNDLED ? 'editor' : 'apps/editor/dist');
export const SANDBOX_DIST = join(ROOT, BUNDLED ? 'sandbox' : 'packages/sandbox/dist');
/** The editor's script: the SDK build, which the standalone page (`editor/index.html`) runs as `<base>/sdk/spa.js`. */
export const SDK_DIST = BUNDLED ? join(ROOT, 'sdk') : join(EDITOR_DIST, 'sdk');

/**
 * Where people's own data lives when nobody said: the repository's projects/ when run from
 * source; ~/.tingly-design/ for the bundle (an npm install), never inside the package, which
 * an upgrade replaces. A host passes DC_PROJECTS and decides for itself.
 */
export const DATA_HOME = join(homedir(), '.tingly-design');
export const PROJECTS_DIR = resolve(process.env.DC_PROJECTS ?? (BUNDLED ? join(DATA_HOME, 'projects') : join(ROOT, 'projects')));

/**
 * DC_CONFIG: the one JSON file every setting lives in (see config.ts and .design/config-env.md).
 * Default: .tingly-design/config.json beside the projects folder, or ~/.tingly-design/config.json
 * for the bundle when no projects folder was named.
 */
export const DEFAULT_CONFIG_DIR = BUNDLED && !process.env.DC_PROJECTS ? DATA_HOME : join(PROJECTS_DIR, '..', '.tingly-design');
export const CONFIG_FILE = process.env.DC_CONFIG?.trim() || join(DEFAULT_CONFIG_DIR, 'config.json');
/** The flat AI settings file earlier versions wrote; read once, then never again. */
export const LEGACY_AI_FILE = join(dirname(CONFIG_FILE), 'ai.json');
