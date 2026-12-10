import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { CONFIG } from './config';
import { BUNDLED, CONFIG_FILE, DATA_HOME, EDITOR_DIST, MANIFEST, PROJECTS_DIR, ROOT, SANDBOX_DIST } from './paths';

/**
 * Where everything the server needs lives, re-exported from paths.ts (which config.ts can
 * import without a cycle), plus the values that come from the configuration file.
 */

export { BUNDLED, CONFIG_FILE, DATA_HOME, EDITOR_DIST, MANIFEST, PROJECTS_DIR, ROOT, SANDBOX_DIST };

/** A path to show or hand to Claude Code: relative to ROOT when inside it, absolute otherwise. */
export function fromRoot(abs: string): string {
  const rel = relative(ROOT, abs);
  if (rel === '') return '.';
  return rel.startsWith('..') || isAbsolute(rel) ? abs : rel;
}
/** False when a host keeps the projects elsewhere: Claude Code then needs --add-dir for them. */
export const PROJECTS_INSIDE_ROOT = fromRoot(PROJECTS_DIR) !== PROJECTS_DIR;

/** The path prefix the server answers under (`DC_BASE_PATH`, or `server.basePath` in the config). '' at the root. */
export const BASE_PATH = CONFIG.server.basePath;

/** The version a host sees in /api/health and the ready line. */
export const VERSION: string = (() => {
  for (const f of [join(ROOT, MANIFEST), join(ROOT, 'package.json')]) {
    try {
      const v = JSON.parse(readFileSync(f, 'utf8')).version;
      if (typeof v === 'string') return v;
    } catch {
      // try the next one
    }
  }
  return '0.0.0';
})();

/**
 * The host contract's version: bumped when the launch environment, the ready line,
 * /api/health or the postMessage protocol change incompatibly.
 */
export const PROTOCOL = 2;

/** The CSP `frame-ancestors` list (`server.frameAncestors`); unset leaves the header off. */
export const FRAME_ANCESTORS = CONFIG.server.frameAncestors;
