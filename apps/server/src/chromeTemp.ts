/**
 * The short temporary folder Chrome runs in. Chromium's single-instance socket lives under
 * TMPDIR and its path has a hard limit (108 bytes, less a NUL); a person's TMPDIR can be far
 * deeper than that, so Chrome gets a `td-…` folder of its own under the system's short root (or
 * `TD_TMPDIR`, for someone who needs another disk). One folder per job, so two exports at once
 * never share a profile. `.design/chrome-launch.md` is the design.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export type TempEnv = Record<string, string | undefined>;

const SOCKET_PATH_MAX = 100;
const SOCKET_NAME = '.org.chromium.Chromium.XXXXXX';
const isWin = process.platform === 'win32';

function expand(value: string, env: TempEnv): string {
  const home = env.HOME || env.USERPROFILE || '';
  const v = value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (v === '~') return home;
  if (v.startsWith('~/') || v.startsWith('~\\')) return join(home, v.slice(2));
  return v;
}

/** Whether Chrome's socket would fit under `dir`. Windows uses a named pipe; there the profile path is the limit. */
export function chromeTempFits(dir: string): boolean {
  return isWin ? dir.length <= 160 : join(dir, 'tmp', SOCKET_NAME).length <= SOCKET_PATH_MAX;
}

function tempRoots(env: TempEnv): string[] {
  const explicit = env.TD_TMPDIR?.trim();
  if (explicit) return [resolve(expand(explicit, env))];
  const roots = isWin ? [env.TEMP, env.TMP, tmpdir()] : ['/tmp', env.TMPDIR, tmpdir()];
  return [...new Set(roots.filter((r): r is string => Boolean(r && r.trim())).map((r) => resolve(r)))];
}

/**
 * A fresh `td-<prefix>-<pid>-<random>` folder under a short root, made before anyone writes in it.
 * `TD_TMPDIR` is honoured, but refused when it would make the socket path too long: Chrome would
 * fail in a way nobody could read.
 */
export function makeTempDir(prefix = 'job', env: TempEnv = process.env): string {
  const tried: string[] = [];
  for (const root of tempRoots(env)) {
    if (!env.TD_TMPDIR?.trim() && !existsSync(root)) continue;
    for (let i = 0; i < 8; i++) {
      const dir = join(root, `td-${prefix}-${process.pid}-${randomBytes(4).toString('hex')}`);
      // refuse before creating anything: Chrome would fail later with a message nobody could act on
      if (!chromeTempFits(dir)) {
        if (env.TD_TMPDIR?.trim()) throw new Error(`TD_TMPDIR is too long for Chrome: ${dir}/tmp/${SOCKET_NAME} is over ${SOCKET_PATH_MAX} characters. Use a shorter folder, such as /tmp.`);
        tried.push(`${root} (path too long)`);
        break;
      }
      try {
        mkdirSync(root, { recursive: true });
        mkdirSync(dir);
        return dir;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
        tried.push(`${root} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
        break;
      }
    }
  }
  throw new Error(`Could not make a short temporary folder for Chrome (tried ${tried.join(', ') || 'no writable folder'}).`);
}

/** `--keep-temp` / `TD_KEEP_TEMP=1`: leave the folders for a look instead of removing them. */
export const keepChromeTemp = (env: TempEnv = process.env): boolean => /^(1|true|yes|on)$/i.test((env.TD_KEEP_TEMP ?? '').trim());
