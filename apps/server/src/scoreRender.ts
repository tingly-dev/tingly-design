import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expandScore, parseScore, scoreIssues, SYNTH_VERSION, isScorePath } from '@dc/core';
import { renderScore, scorePacksOf, scoreToWav, type ScorePack } from '@dc/export/score';
import { BUNDLED, ROOT } from './paths';
import { logInfo, logWarn } from './log';

/** Where a rendered score is kept: derived, so a dot folder the file list, the zip and git leave out. */
export const SCORE_CACHE = 'scores/.cache/';

/** The sound bank (`packages/export/assets/score-bank.sf3`, a cut of MuseScore General, MIT); the bundle carries it in `assets/`. */
export const SCORE_BANK_FILE = join(ROOT, BUNDLED ? 'assets' : 'packages/export/assets', 'score-bank.sf3');

let bank: ArrayBuffer | undefined;
/** The bank's bytes, read once. */
export function scoreBank(): ArrayBuffer {
  if (!bank) {
    const b = readFileSync(SCORE_BANK_FILE);
    bank = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  }
  return bank;
}

const packs = new Map<ScorePack, ArrayBuffer>();
/** A sound pack's bytes (`assets/score-<pack>.sf3`, the piano: a cut of the same MuseScore General), read once. */
export function scorePack(pack: ScorePack): ArrayBuffer {
  let b = packs.get(pack);
  if (!b) {
    const f = readFileSync(join(ROOT, BUNDLED ? 'assets' : 'packages/export/assets', `score-${pack}.sf3`));
    b = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer;
    packs.set(pack, b);
  }
  return b;
}

export class ScoreError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/**
 * A score file as a WAV in the project's cache: made again only when its notes change (the key is the
 * expanded notes and the synthesizer's version, not the file's formatting). Returns the cache path
 * relative to the project. Throws `ScoreError` when the file is missing or has errors.
 */
export async function renderScoreFile(dir: string, rel: string): Promise<{ rel: string; seconds: number }> {
  if (!isScorePath(rel) || !existsSync(join(dir, rel))) throw new ScoreError('score-missing', `${rel} is not in the project`);
  const score = parseScore(readFileSync(join(dir, rel), 'utf8'));
  if (!score) throw new ScoreError('score-bad-json', `${rel} is not a JSON object`);
  const errors = scoreIssues(score).filter((i) => i.level === 'error');
  if (errors.length) throw new ScoreError(errors[0].code, `${rel}: ${errors[0].code} at ${errors[0].path}`);
  const x = expandScore(score);
  const key = createHash('sha1').update(JSON.stringify(x)).update(`synth${SYNTH_VERSION}`).digest('hex').slice(0, 16);
  const out = `${SCORE_CACHE}${key}.wav`;
  if (!existsSync(join(dir, out))) {
    const t0 = Date.now();
    const wav = scoreToWav(await renderScore(x, scoreBank(), { packs: Object.fromEntries(scorePacksOf(x).map((k) => [k, scorePack(k)])) }));
    mkdirSync(join(dir, SCORE_CACHE), { recursive: true });
    writeFileSync(join(dir, out), new Uint8Array(wav));
    logInfo('score.render', { file: rel, seconds: +x.duration.toFixed(2), ms: Date.now() - t0 });
  }
  return { rel: out, seconds: x.duration };
}

/** True for a path {@link renderScoreFile} made. */
export const isScoreRender = (rel: string): boolean => rel.startsWith(SCORE_CACHE) && rel.endsWith('.wav');

/**
 * `motion.audio` with each score clip pointed at its rendered WAV, for a render that mixes sound in.
 * A score that cannot be rendered is left out of the mix and logged; the rest of the sound still plays.
 */
export async function withRenderedScores<T extends { audio: { src: string }[] }>(motion: T, dir: string): Promise<T> {
  if (!motion.audio.some((c) => isScorePath(c.src))) return motion;
  const audio: T['audio'] = [];
  for (const c of motion.audio) {
    if (!isScorePath(c.src)) {
      audio.push(c);
      continue;
    }
    try {
      audio.push({ ...c, src: (await renderScoreFile(dir, c.src)).rel });
    } catch (e) {
      logWarn('score.skip', { file: c.src, error: (e as Error).message });
    }
  }
  return { ...motion, audio };
}
