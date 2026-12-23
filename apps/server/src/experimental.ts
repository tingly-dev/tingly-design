import { CONFIG } from './config';

/**
 * Features in trial, off unless the config file's `experimental` section or `DC_EXPERIMENTAL`
 * names them (`.design/music-score.md` §12). Read per call so a test can turn one on.
 */
export const experimentalOn = {
  /** the soundtrack score: `scores/<id>.score.json` as a clip's source (`.design/music-score.md`) */
  score: (): boolean => CONFIG.experimental.score,
};
