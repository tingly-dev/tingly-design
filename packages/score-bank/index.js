/**
 * The sound bank Tingly Design draws soundtrack scores with (`.design/music-score.md`), as files
 * beside this module: `score-bank.sf3` (a cut of MuseScore General, MIT; licence in LICENSE.md) and
 * `score-piano.sf3`, the piano pack a score loads only when it plays the piano. A private workspace
 * package, never published: the main bundle carries these files only when built with
 * `pnpm bundle --with-score-bank` (`.design/optional-features.md`). This entry names them with their
 * sizes and SHA-256, which its test checks.
 */
import { fileURLToPath } from 'node:url';

/** Each file: its absolute path, its size in bytes and its SHA-256 (hex). */
export const files = {
  bank: { path: fileURLToPath(new URL('./score-bank.sf3', import.meta.url)), bytes: 8029870, sha256: 'b86b4e163225dc49b94666af8db94ad2c750b0bf6dd59dd22fe355b695a2be72' },
  piano: { path: fileURLToPath(new URL('./score-piano.sf3', import.meta.url)), bytes: 1407538, sha256: 'ccb1f441bca3c660abfdcb23a22e6301b7d4655331f12174f8368643f6aaf6dd' },
};

/** The folder holding both files. */
export const dir = fileURLToPath(new URL('.', import.meta.url));
