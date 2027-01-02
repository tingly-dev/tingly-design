#!/usr/bin/env node
/**
 * Cuts the sound bank the soundtrack renderer ships (`packages/score-bank/score-bank.sf3`) out of
 * MuseScore General (MIT; see `packages/score-bank/LICENSE.md`): only the General MIDI
 * programs and drum kits `SCORE_INSTRUMENTS` (core's `score.ts`) names, samples kept compressed.
 *
 *   node scripts/build-score-bank.mjs [path/to/MuseScore_General.sf3]
 *
 * With no argument the original is downloaded and checked against the pinned SHA-256. The output is
 * committed; run this only to change the instrument list (and then rebuild the note's size table, and the
 * size and SHA-256 in packages/score-bank/index.js, which its test checks).
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { SoundBankLoader } from 'spessasynth_core';

const URL_ORIGINAL = 'https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3';
const SHA256 = '5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3';
const OUT = new URL('../packages/score-bank/score-bank.sf3', import.meta.url);

// General MIDI programs and drum kits; keep in step with SCORE_INSTRUMENTS
const MELODIC = [4, 14, 24, 38, 39, 45, 80, 81, 89, 94, 98, 49, 48, 44, 42, 46, 56, 57, 60, 62, 52, 53, 54, 47, 116, 55, 9, 11, 12, 8, 10, 108, 115, 118, 97, 119, 122, 121];
const DRUMS = [0, 24, 25, 48];

const arg = process.argv[2];
const bytes = arg ? readFileSync(arg) : Buffer.from(await (await fetch(URL_ORIGINAL)).arrayBuffer());
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== SHA256) throw new Error(`MuseScore_General.sf3 is not the pinned file (sha256 ${sha})`);

const bank = SoundBankLoader.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
for (const p of [...bank.presets]) {
  const keep = p.isGMGSDrum ? DRUMS.includes(p.program) : p.bankMSB === 0 && MELODIC.includes(p.program);
  if (!keep) bank.deletePreset(p);
}
bank.removeUnusedElements();
const out = new Uint8Array(bank.writeSF3());
writeFileSync(OUT, out);
console.log(`${bank.presets.length} presets, ${out.byteLength} bytes`);
