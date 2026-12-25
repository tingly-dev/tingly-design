import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderScore, scorePacksOf, scoreToWav, type ScoreRenderInput } from '@dc/export/score';

const bytes = readFileSync(new URL('../../../packages/export/assets/score-bank.sf3', import.meta.url));
const bank = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

const pianoBytes = readFileSync(new URL('../../../packages/export/assets/score-piano.sf3', import.meta.url));
const packs = { piano: pianoBytes.buffer.slice(pianoBytes.byteOffset, pianoBytes.byteOffset + pianoBytes.byteLength) as ArrayBuffer };

const INPUT: ScoreRenderInput = {
  duration: 4,
  parts: [
    { program: 25, drums: true, vol: 1, pan: 0 },
    { program: 89, drums: false, vol: 0.8, pan: 0 },
    { program: 38, drums: false, vol: 1, pan: -0.3 },
  ],
  events: [
    ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((at) => ({ at, dur: 0.1, part: 0, note: 36, vel: 0.9 })),
    { at: 0, dur: 4, part: 1, note: 57, vel: 0.7 },
    { at: 0, dur: 4, part: 1, note: 60, vel: 0.7 },
    { at: 0, dur: 2, part: 2, note: 45, vel: 0.9 },
  ],
  master: { volume: 0.8, fadeOut: 0.5, reverb: 0.15 },
};
const sha = (a: Float32Array) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

describe('score renderer', () => {
  it('renders the same samples every time and makes a sound', async () => {
    const a = await renderScore(INPUT, bank);
    const b = await renderScore(INPUT, bank);
    expect(a.left.length).toBe(4 * 44100);
    expect(sha(a.left)).toBe(sha(b.left));
    expect(sha(a.right)).toBe(sha(b.right));
    const peak = a.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(1);
    // the end fades to silence, and a note changes the sound
    expect(Math.abs(a.left[a.left.length - 1])).toBeLessThan(0.01);
    const c = await renderScore({ ...INPUT, events: INPUT.events.slice(0, 8) }, bank);
    expect(sha(c.left)).not.toBe(sha(a.left));
  }, 60_000);

  it('sounds exactly as the first bank did for the instruments it had (old pieces keep their sound)', async () => {
    const a = await renderScore(INPUT, bank);
    // the left channel's SHA-1 when rendered with the 14-preset bank this one grew from
    expect(sha(a.left)).toBe('bab3b731885c644a9b0623f97ee99c13114087ca');
  }, 60_000);

  it('has every instrument the format names, and a level or filter move is heard', async () => {
    const mk = (controls?: ScoreRenderInput['controls']): ScoreRenderInput => ({ duration: 2, parts: [{ program: 122, drums: false, vol: 1, pan: 0 }], events: [{ at: 0, dur: 2, part: 0, note: 57, vel: 0.9 }], controls, master: { volume: 0.8, fadeOut: 0, reverb: 0 } });
    const plain = await renderScore(mk(), bank);
    const swelled = await renderScore(mk([{ at: 0, part: 0, cc: 11, value: 20 }, { at: 1, part: 0, cc: 11, value: 127 }, { at: 0, part: 0, cc: 74, value: 10 }]), bank);
    expect(sha(swelled.left)).not.toBe(sha(plain.left));
    const rms = (r: Float32Array, a: number, b: number) => Math.sqrt(r.slice(a, b).reduce((n, v) => n + v * v, 0) / (b - a));
    expect(rms(swelled.left, 44100, 88200)).toBeGreaterThan(rms(swelled.left, 0, 44100));
  }, 60_000);

  it('writes a 16-bit stereo WAV of the right length', async () => {
    const wav = new Uint8Array(scoreToWav(await renderScore({ ...INPUT, duration: 1 }, bank)));
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(wav.length).toBe(44 + 44100 * 2 * 2);
  }, 60_000);
});

describe('a score file on disk', () => {
  it('is drawn once into the project cache, again only when its notes change, and a broken one is left out of the mix', async () => {
    const { mkdtemp, mkdir, writeFile, readFile, stat } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { renderScoreFile, withRenderedScores, ScoreError } = await import('../src/scoreRender');
    const dir = await mkdtemp(join(tmpdir(), 'td-score-'));
    await mkdir(join(dir, 'scores'));
    const score = { v: 1, bpm: 120, key: 'A minor', sections: [{ name: 'a', bars: 1 }], parts: [{ id: 'pad', inst: 'pad.warm', chords: 'i' }] };
    await writeFile(join(dir, 'scores/t.score.json'), JSON.stringify(score));
    const a = await renderScoreFile(dir, 'scores/t.score.json');
    expect(a.seconds).toBe(2);
    expect(a.rel).toMatch(/^scores\/\.cache\/[0-9a-f]{16}\.wav$/);
    const wav = await readFile(join(dir, a.rel));
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    // the same notes written differently are the same sound, from the same file
    await writeFile(join(dir, 'scores/t.score.json'), JSON.stringify(score, null, 4));
    expect((await renderScoreFile(dir, 'scores/t.score.json')).rel).toBe(a.rel);
    const before = (await stat(join(dir, a.rel))).mtimeMs;
    await renderScoreFile(dir, 'scores/t.score.json');
    expect((await stat(join(dir, a.rel))).mtimeMs).toBe(before);
    // other notes, another file
    await writeFile(join(dir, 'scores/t.score.json'), JSON.stringify({ ...score, bpm: 90 }));
    expect((await renderScoreFile(dir, 'scores/t.score.json')).rel).not.toBe(a.rel);

    // a piece's sound: the score clip points at its render; a score with errors and a missing one are dropped
    await writeFile(join(dir, 'scores/bad.score.json'), JSON.stringify({ ...score, bpm: 1 }));
    const motion = { audio: [{ src: 'audio/x.mp3' }, { src: 'scores/t.score.json', volume: 0.5 }, { src: 'scores/bad.score.json' }, { src: 'scores/gone.score.json' }] };
    const mixed = await withRenderedScores(motion, dir);
    expect(mixed.audio.map((c) => c.src)).toEqual(['audio/x.mp3', expect.stringMatching(/^scores\/\.cache\//)]);
    expect(mixed.audio[1]).toMatchObject({ volume: 0.5 });
    await expect(renderScoreFile(dir, 'scores/bad.score.json')).rejects.toBeInstanceOf(ScoreError);
  }, 60_000);
});

describe('the bank holds every instrument of the format', () => {
  it('has a preset for each program and kit SCORE_INSTRUMENTS names', async () => {
    const { SCORE_INSTRUMENTS } = await import('@dc/core');
    const { SoundBankLoader } = await import('spessasynth_core');
    const loaded = SoundBankLoader.fromArrayBuffer(bank);
    for (const [name, i] of Object.entries(SCORE_INSTRUMENTS) as [string, { program: number; drums?: true }][]) {
      if (name === 'piano') continue; // its own pack, checked below
      const has = loaded.presets.some((p) => (i.drums ? p.isGMGSDrum && p.program === i.program : !p.isGMGSDrum && p.bankMSB === 0 && p.program === i.program));
      expect(has, name).toBe(true);
    }
  });
});

describe('the piano pack', () => {
  const PIANO: ScoreRenderInput = {
    duration: 3,
    parts: [{ program: 0, drums: false, vol: 1, pan: 0 }],
    events: [{ at: 0, dur: 1, part: 0, note: 60, vel: 0.3 }, { at: 1.5, dur: 1, part: 0, note: 60, vel: 0.95 }],
    controls: [{ at: 0, part: 0, cc: 64, value: 127 }],
    master: { volume: 0.8, fadeOut: 0.3, reverb: 0.15 },
  };

  it('has the one grand piano preset, and the main bank has none (so old scores cannot change)', async () => {
    const { SoundBankLoader } = await import('spessasynth_core');
    const loaded = SoundBankLoader.fromArrayBuffer(packs.piano);
    expect(loaded.presets.filter((p) => !p.isGMGSDrum).map((p) => [p.bankMSB, p.program])).toEqual([[0, 0]]);
    expect(SoundBankLoader.fromArrayBuffer(bank).presets.some((p) => !p.isGMGSDrum && p.bankMSB === 0 && p.program === 0)).toBe(false);
    expect(packs.piano.byteLength).toBeLessThan(3_000_000);
  });

  it('is asked for only by a score that plays it, renders the same every time, and a harder touch is louder', async () => {
    expect(scorePacksOf(PIANO)).toEqual(['piano']);
    expect(scorePacksOf(INPUT)).toEqual([]);
    await expect(renderScore(PIANO, bank)).rejects.toThrow(/piano/);
    const a = await renderScore(PIANO, bank, { packs });
    const b = await renderScore(PIANO, bank, { packs });
    expect(sha(a.left)).toBe(sha(b.left));
    const peak = (from: number, to: number) => a.left.subarray(Math.round(from * 44100), Math.round(to * 44100)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(0, 1.2)).toBeGreaterThan(0.01);
    expect(peak(1.5, 2.5)).toBeGreaterThan(peak(0, 1.2) * 1.5);
  });

  it('the pedal keeps a note sounding after its key is let go', async () => {
    const held = await renderScore(PIANO, bank, { packs });
    const loose = await renderScore({ ...PIANO, controls: [] }, bank, { packs });
    const tail = (r: { left: Float32Array }) => r.left.subarray(Math.round(1.1 * 44100), Math.round(1.4 * 44100)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(tail(held)).toBeGreaterThan(tail(loose) * 3);
  });
});

describe('the skill recipes render', () => {
  it('each recipe makes sound', async () => {
    const { readdirSync } = await import('node:fs');
    const { expandScore, parseScore } = await import('@dc/core');
    const dir = new URL('../../../.claude/skills/motion/reference/score-recipes/', import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.score.json'))) {
      const x = expandScore(parseScore(readFileSync(new URL(f, dir), 'utf8'))!);
      const r = await renderScore(x, bank, { packs: scorePacksOf(x).length ? packs : {} });
      const peak = r.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak, f).toBeGreaterThan(0.1);
    }
  }, 120_000);
});
