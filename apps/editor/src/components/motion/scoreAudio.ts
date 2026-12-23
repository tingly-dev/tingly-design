/**
 * A soundtrack score drawn into samples in the browser: the preview plays them and the browser
 * export mixes them in (`.design/music-score.md`). The notes come from core, the sound from
 * `@dc/export/score`, which is loaded only when a score is first heard so the editor's first screen
 * does not carry the synthesizer; the sound bank comes from the server (`api/score-bank`).
 */
import { expandScore, parseScore, scoreIssues, isScorePath } from '@dc/core';
import { apiAuth, browserTransport } from '../../api';

export { isScorePath };

let bank: Promise<ArrayBuffer> | undefined;
function loadBank(): Promise<ArrayBuffer> {
  bank ??= browserTransport({ tokenSource: () => apiAuth.token })
    .call('api/score-bank')
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    })
    .catch((e) => {
      bank = undefined;
      throw e;
    });
  return bank;
}

export interface ScoreSound {
  sampleRate: number;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
}

const drawn = new Map<string, Promise<ScoreSound | null>>();

/** The score file's text as samples; null when the score has errors (the checker says which). Same text, same samples, drawn once. */
export function drawScore(text: string): Promise<ScoreSound | null> {
  let p = drawn.get(text);
  if (!p) {
    p = (async () => {
      const score = parseScore(text);
      if (!score || scoreIssues(score).some((i) => i.level === 'error')) return null;
      const { renderScore } = await import('@dc/export/score');
      return renderScore(expandScore(score), await loadBank());
    })();
    // a failure (the bank unreachable) is not remembered, so the next try asks again
    p.catch(() => drawn.delete(text));
    drawn.set(text, p);
    if (drawn.size > 8) drawn.delete(drawn.keys().next().value as string);
  }
  return p;
}

/** The score as a WAV file's bytes, for the exporter to decode like any sound file. */
export async function scoreWav(text: string): Promise<ArrayBuffer | null> {
  const sound = await drawScore(text);
  if (!sound) return null;
  const { scoreToWav } = await import('@dc/export/score');
  return scoreToWav(sound);
}
