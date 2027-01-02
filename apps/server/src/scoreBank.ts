/**
 * Where the soundtrack score's sound bank is (`.design/optional-features.md`). The bank is the private
 * workspace package `packages/score-bank`, and the bundle carries it only when built with
 * `pnpm bundle --with-score-bank`, so the server looks, first match wins:
 *
 *   1. `tools.scoreBank` in the config file: a folder holding `score-bank.sf3` (and `score-piano.sf3` for the
 *      piano). When set it is the only place looked in, so a deployment says exactly which bank it uses, and a
 *      folder without one means "missing".
 *   2. the bundle's own `assets/`, when it was built with the switch;
 *   3. the source tree's `packages/score-bank/`, when the server runs from source.
 *
 * A found folder is kept; a miss is looked up again next time, so a folder filled while the server runs is seen.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONFIG } from './config';
import { BUNDLED, ROOT } from './paths';
import { logWarn } from './log';

const BANK = 'score-bank.sf3';

export type ScoreBankVia = 'config' | 'bundle' | 'source';
export interface ScoreBankPlace {
  /** the folder holding score-bank.sf3 (and score-piano.sf3 when it has the piano pack) */
  dir: string;
  via: ScoreBankVia;
}

/** The places looked in, in order. */
export function scoreBankCandidates(configured: string | undefined = CONFIG.tools.scoreBank): ScoreBankPlace[] {
  if (configured) return [{ dir: resolve(configured), via: 'config' }];
  return BUNDLED ? [{ dir: join(ROOT, 'assets'), via: 'bundle' }] : [{ dir: join(ROOT, 'packages/score-bank'), via: 'source' }];
}

let found: ScoreBankPlace | null = null;
let warned = false;

/** The bank's folder, or null when this server has none. */
export function findScoreBank(): ScoreBankPlace | null {
  if (found && existsSync(join(found.dir, BANK))) return found;
  found = null;
  for (const c of scoreBankCandidates()) if (existsSync(join(c.dir, BANK))) return (found = c);
  if (!warned && CONFIG.tools.scoreBank) logWarn('score.bankMissing', { config: 'tools.scoreBank', dir: resolve(CONFIG.tools.scoreBank) });
  warned = true;
  return null;
}

/** For tests: forget the folder found so far. */
export function forgetScoreBank(): void {
  found = null;
  warned = false;
}
