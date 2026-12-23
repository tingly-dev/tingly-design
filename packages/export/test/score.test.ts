import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderScore, scoreToWav, type ScoreRenderInput } from '../src/score';

const bytes = readFileSync(new URL('../assets/score-bank.sf3', import.meta.url));
const bank = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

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

  it('writes a 16-bit stereo WAV of the right length', async () => {
    const wav = new Uint8Array(scoreToWav(await renderScore({ ...INPUT, duration: 1 }, bank)));
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(wav.length).toBe(44 + 44100 * 2 * 2);
  }, 60_000);
});
