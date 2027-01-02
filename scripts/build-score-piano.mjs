#!/usr/bin/env node
/**
 * Cuts the piano pack the soundtrack renderer loads on demand (`packages/score-bank/score-piano.sf3`)
 * out of MuseScore General (MIT; licence in `packages/score-bank/LICENSE.md`): the one
 * "Grand Piano" preset (General MIDI program 0) made small enough to ship —
 *   - the mezzo-forte sample set only (the forte set is dropped; loudness comes from velocity),
 *   - the left channel only (mono), every sample kept once per `STEP` neighbouring zones,
 *   - each sample cut to `SECONDS` by register with a fade out and no loop (a held note dies away
 *     the way a piano's does; the sustain pedal re-strikes nothing, it only holds),
 *   - re-encoded as Ogg Vorbis (needs `ffmpeg` with libvorbis) at `QUALITY`.
 *
 *   node scripts/build-score-piano.mjs [path/to/MuseScore_General.sf3]
 *
 * With no argument the original is downloaded and checked against the pinned SHA-256. The output is
 * committed; run this only to change the cut (and then update the size in `.design/music-score.md` and the size and
 * SHA-256 in packages/score-bank/index.js, which its test checks).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AudioFiles, BasicSoundBank, GeneratorTypes, SoundBankLoader } from 'spessasynth_core';

const URL_ORIGINAL = 'https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3';
const SHA256 = '5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3';
const OUT = new URL('../packages/score-bank/score-piano.sf3', import.meta.url);

const QUALITY = Number(process.env.PIANO_Q ?? 3);
const STEP = Number(process.env.PIANO_STEP ?? 1);
/** how long a sample plays by the key it covers: low strings ring longer */
const secondsAt = (key) => (key < 48 ? 6 : key < 72 ? 5 : key < 90 ? 3.2 : 2);
const FADE = 0.5;

const arg = process.argv[2];
const bytes = arg ? readFileSync(arg) : Buffer.from(await (await fetch(URL_ORIGINAL)).arrayBuffer());
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== SHA256) throw new Error(`MuseScore_General.sf3 is not the pinned file (sha256 ${sha})`);

await BasicSoundBank.ready;
const bank = SoundBankLoader.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const piano = bank.presets.find((p) => p.program === 0 && p.bankMSB === 0 && !p.isGMGSDrum);
for (const p of [...bank.presets]) if (p !== piano) bank.deletePreset(p);
// the two mezzo-forte zones (low and high register) take every velocity
for (let i = piano.zones.length - 1; i >= 0; i--) if (i > 1) piano.deleteZone(i);
for (const z of piano.zones) {
  z.velRange = { min: 0, max: 127 };
  // the original's 7 dB cut sat under the other presets; 3 dB leaves it level with them
  z.setGenerator(GeneratorTypes.initialAttenuation, 30);
}

const tmp = mkdtempSync(join(tmpdir(), 'piano-'));
let n = 0;
let kept = 0;
for (const z of piano.zones) {
  const inst = z.instrument;
  // left channel only, centred
  for (let i = inst.zones.length - 1; i >= 0; i--) if (/\(R\)$/.test(inst.zones[i].sample.name)) inst.deleteZone(i, true);
  // merge each STEP neighbouring zones into the first one's sample, pitched from the middle
  const zs = inst.zones;
  for (let i = zs.length - 1; i >= 0; i--) {
    if (i % STEP === 0) continue;
    const base = zs[i - (i % STEP)];
    base.keyRange = { min: base.keyRange.min, max: Math.max(base.keyRange.max, zs[i].keyRange.max) };
    inst.deleteZone(i, true);
  }
  inst.globalZone.setGenerator(GeneratorTypes.pan, 0);
  for (const iz of inst.zones) {
    const s = iz.sample;
    s.unlinkSample?.();
    s.setSampleType?.(1);
    const rate = s.sampleRate;
    const audio = s.getAudioData();
    const mid = Math.round((iz.keyRange.min + iz.keyRange.max) / 2);
    const len = Math.min(audio.length, Math.round(secondsAt(mid) * rate));
    const fade = Math.round(FADE * rate);
    const cut = new Float32Array(len);
    for (let k = 0; k < len; k++) cut[k] = audio[k] * (k >= len - fade ? (len - k) / fade : 1);
    const wav = AudioFiles.writeWAV([cut], rate, { normalizeAudio: false });
    const inp = join(tmp, `${n}.wav`);
    const out = join(tmp, `${n}.ogg`);
    writeFileSync(inp, new Uint8Array(wav));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', inp, '-c:a', 'libvorbis', '-q:a', String(QUALITY), out]);
    s.setRawData(new Uint8Array(readFileSync(out)), len);
    s.loopStart = 0;
    s.loopEnd = len - 1;
    iz.setGenerator(GeneratorTypes.sampleModes, 0);
    iz.setGenerator(GeneratorTypes.pan, null);
    n++;
    kept++;
  }
}
rmSync(tmp, { recursive: true, force: true });
bank.removeUnusedElements();
const outBytes = new Uint8Array(bank.writeSF3());
writeFileSync(OUT, outBytes);
console.log(`${bank.presets.length} preset, ${kept} samples, ${outBytes.byteLength} bytes`);
