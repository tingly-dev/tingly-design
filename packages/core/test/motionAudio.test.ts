import { describe, expect, it } from 'vitest';
import { AUDIO_MAX_BYTES, audioIssues, checkProject, isAudioPath, newMotion, parseMotion, trimAudioStart, withAudioClip, withAudioField, withoutAudioClip } from '../src';

const parse = (audio: unknown[], extra: Record<string, unknown> = {}) =>
  parseMotion(JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: [], audio, ...extra }));

describe('audio entries', () => {
  it('keeps the clip fields, unknown keys and the legacy gain', () => {
    const m = parse([{ src: 'audio/a.mp3', start: 1, duration: 2, offset: 0.5, volume: 0.4, fadeIn: 0.2, fadeOut: 0.3, muted: true, extra: 'x' }]);
    expect(m.audio[0]).toMatchObject({ src: 'audio/a.mp3', start: 1, duration: 2, offset: 0.5, volume: 0.4, fadeIn: 0.2, fadeOut: 0.3, muted: true, extra: 'x' });
    expect(parse([{ src: 'audio/old.mp3', gain: -6 }]).audio[0].gain).toBe(-6);
  });

  it('accepts only one flat audio/ folder with a known extension', () => {
    expect(isAudioPath('audio/music.mp3')).toBe(true);
    expect(isAudioPath('audio/My-Song_1.m4a')).toBe(true);
    expect(isAudioPath('audio/a.flac')).toBe(true);
    expect(isAudioPath('audio/../x.mp3')).toBe(false);
    expect(isAudioPath('audio/sub/x.mp3')).toBe(false);
    expect(isAudioPath('assets/x.mp3')).toBe(false);
    expect(isAudioPath('audio/x.gif')).toBe(false);
    expect(AUDIO_MAX_BYTES).toBe(50 * 1024 * 1024);
  });

  it('adds, changes and removes clips without touching the rest', () => {
    const a = { src: 'audio/a.mp3', start: 0 };
    const b = { src: 'audio/b.mp3' };
    const added = withAudioClip([a], b);
    expect(added).toEqual([a, b]);
    expect(withAudioField(added, 1, { start: 2, volume: 0.5 })).toEqual([a, { src: 'audio/b.mp3', start: 2, volume: 0.5 }]);
    expect(withAudioField(added, 9, { start: 2 })).toEqual(added);
    expect(withoutAudioClip(added, 0)).toEqual([b]);
    expect(withoutAudioClip(added, 9)).toEqual(added);
  });

  it('trims the head by moving start and offset together, keeping at least 0.1 s', () => {
    expect(trimAudioStart({ src: 'audio/a.mp3', start: 5, offset: 2, duration: 3 }, 1)).toEqual({ start: 6, offset: 3, duration: 2 });
    const almost = trimAudioStart({ src: 'audio/a.mp3', start: 5, offset: 2, duration: 3 }, 10);
    expect(almost.start).toBeCloseTo(7.9);
    expect(almost.offset).toBeCloseTo(4.9);
    expect(almost.duration).toBeCloseTo(0.1);
    expect(trimAudioStart({ src: 'audio/a.mp3', start: 1 }, 2)).toEqual({ start: 3, offset: 2 });
  });

  it('reports bad values by index', () => {
    const m = parse([
      { src: 'audio/a.mp3', start: -1, duration: 0, volume: 2, fadeIn: 'x' },
      'not an object',
      { src: 'https://example.com/a.mp3' },
    ]);
    const codes = audioIssues(m).map((i) => `${i.index}:${i.code}`);
    expect(codes).toEqual(expect.arrayContaining(['0:audio-bad-start', '0:audio-bad-duration', '0:audio-bad-volume', '0:audio-bad-fade']));
    // parseMotion keeps the two objects with a src; the bare string is dropped, and the `audio` check reports non-objects from the raw JSON
    expect(m.audio).toHaveLength(2);
    expect(audioIssues(m).map((i) => i.code)).toContain('audio-bad-src');
  });

  it('reports a missing file only when the caller can look', () => {
    const m = parse([{ src: 'audio/a.mp3' }]);
    expect(audioIssues(m).some((i) => i.code === 'audio-missing')).toBe(false);
    expect(audioIssues(m, { present: () => false }).map((i) => i.code)).toContain('audio-missing');
  });

  it('warns about fades, the end of the piece, hot gain and speed', () => {
    const m = parse([{ src: 'audio/a.mp3', start: 5, duration: 1, fadeIn: 0.6, fadeOut: 0.6, gain: 3 }], { speed: 2 });
    const codes = audioIssues(m, { pieceDuration: 4 }).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['audio-fade-overlap', 'audio-past-end', 'audio-gain-hot', 'audio-speed']));
    expect(audioIssues(parse([{ src: 'audio/a.mp3', fadeOut: 1 }])).map((i) => i.code)).toContain('audio-fade-no-duration');
  });
});

describe('checkProject covers sound', () => {
  const files = (audio: unknown[]) => {
    const { motion, scenes } = newMotion('T');
    return { 'motion.json': JSON.stringify({ ...motion, audio }), 'scenes/title.html': scenes.title };
  };
  it('names a missing file and a bad entry', () => {
    const problems = checkProject('motion', files([{ src: 'audio/music.mp3' }, { start: 1 }]), { present: () => false });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'audio', rule: 'audio-missing', params: expect.objectContaining({ index: 0, src: 'audio/music.mp3' }) }),
        expect.objectContaining({ code: 'audio', rule: 'audio-bad-item', params: { index: 1 } }),
      ]),
    );
  });
  it('passes a sound that is there', () => {
    expect(checkProject('motion', files([{ src: 'audio/music.mp3', start: 1, duration: 2, volume: 0.8 }]), { present: () => true }).filter((p) => p.code === 'audio')).toEqual([]);
  });
});
