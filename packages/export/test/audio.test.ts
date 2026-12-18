import { describe, expect, it } from 'vitest';
import { audioPlan } from '../src/audio';

describe('audioPlan', () => {
  it('places a clip at its start, from its offset, for its length', () => {
    expect(audioPlan([{ src: 'audio/a.mp3', start: 2, offset: 1, duration: 3 }])).toEqual([
      { src: 'audio/a.mp3', when: 2, offset: 1, playFor: 3, volume: 1, fadeIn: 0, fadeOut: 0, initialGain: 1 },
    ]);
  });

  it('joins a clip part-way when the range starts inside it', () => {
    const [c] = audioPlan([{ src: 'audio/a.mp3', start: 2, offset: 1, duration: 5 }], { from: 4 });
    expect(c).toMatchObject({ when: 0, offset: 3, playFor: 3 });
  });

  it('cuts a clip at the range end, and leaves out one that starts after it', () => {
    expect(audioPlan([{ src: 'audio/a.mp3', start: 2, duration: 5 }], { to: 4 })[0]).toMatchObject({ when: 2, playFor: 2 });
    expect(audioPlan([{ src: 'audio/a.mp3', start: 2 }], { to: 4 })[0]).toMatchObject({ when: 2, playFor: 2 });
    expect(audioPlan([{ src: 'audio/a.mp3', start: 6 }], { to: 4 })).toEqual([]);
    expect(audioPlan([{ src: 'audio/a.mp3', start: 0, duration: 2 }], { from: 3 })).toEqual([]);
  });

  it('skips muted clips and reads the legacy gain when volume is absent', () => {
    expect(audioPlan([{ src: 'audio/a.mp3', muted: true }])).toEqual([]);
    expect(audioPlan([{ src: 'audio/a.mp3', gain: -6 }])[0].volume).toBeCloseTo(0.5012, 3);
    expect(audioPlan([{ src: 'audio/a.mp3', gain: -6, volume: 0.4 }])[0].volume).toBe(0.4);
  });

  it('starts a fade-in at silence, or where the range enters it', () => {
    expect(audioPlan([{ src: 'audio/a.mp3', duration: 4, fadeIn: 1 }])[0]).toMatchObject({ initialGain: 0, fadeIn: 1, fadeOut: 0 });
    const [c] = audioPlan([{ src: 'audio/a.mp3', duration: 4, fadeIn: 1, volume: 0.8 }], { from: 0.5 });
    expect(c.initialGain).toBeCloseTo(0.4);
    expect(c.fadeIn).toBeCloseTo(0.5);
    const past = audioPlan([{ src: 'audio/a.mp3', duration: 4, fadeIn: 1 }], { from: 2 })[0];
    expect(past.fadeIn).toBe(0);
    expect(past.initialGain).toBe(1);
  });

  it('keeps the fades inside the clip and drops a fade-out without a length', () => {
    const [c] = audioPlan([{ src: 'audio/a.mp3', duration: 1, fadeIn: 0.8, fadeOut: 0.8 }]);
    expect(c.fadeIn).toBeCloseTo(0.8);
    expect(c.fadeOut).toBeCloseTo(0.2);
    expect(audioPlan([{ src: 'audio/a.mp3', fadeOut: 1 }])[0]).toMatchObject({ fadeOut: 0, playFor: undefined });
  });

  it('clamps negative times and ignores a clip without a source', () => {
    expect(audioPlan([{ src: 'audio/a.mp3', start: -3, offset: -1, duration: 2 }])[0]).toMatchObject({ when: 0, offset: 0, playFor: 2 });
    expect(audioPlan([{ start: 1 }])).toEqual([]);
  });
});
