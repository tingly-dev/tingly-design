import type { Health } from './api';

/**
 * Features in trial: off until the server says so (`experimental` in its health answer, from the
 * config file or `DC_EXPERIMENTAL`) or this browser asks (`?score=1`, kept in local storage; `?score=0`
 * takes it back). `.design/music-score.md` §12.
 */
const KEY = 'dc.experimental.score';
let fromServer = false;

/** The server's answer to a health probe. */
export function setExperimental(health: Pick<Health, 'experimental'> | null | undefined): void {
  fromServer = health?.experimental?.score === true;
}

function fromBrowser(): boolean | null {
  try {
    const q = new URLSearchParams(location.search).get('score');
    if (q === '1' || q === '0') localStorage.setItem(KEY, q);
    const v = localStorage.getItem(KEY);
    return v === '1' ? true : v === '0' ? false : null;
  } catch {
    return null;
  }
}

/** Soundtrack scores are on: a score clip is drawn on the Sound lane, can be heard and is mixed into exports. */
export const scoreEnabled = (): boolean => fromBrowser() ?? fromServer;
