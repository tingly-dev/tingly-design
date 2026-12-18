import { describe, expect, it } from 'vitest';
import { resolvePost, type PostJson } from '@dc/core';
import { assembleArgs, safeJoin, type MediaProbe } from '../src/post';

const probe = (over: Partial<MediaProbe> = {}): MediaProbe => ({ duration: 4, width: 640, height: 360, hasVideo: true, hasAudio: true, ...over });

const post = (over: Partial<PostJson> = {}): PostJson => ({
  v: 1,
  video: 'video.mp4',
  cues: [{ id: 'c1', start: 1, audio: 'audio/take.wav', offset: 0.5, duration: 2, text: 'Hi' }],
  ...over,
});

describe('assembleArgs', () => {
  it('copies the video untouched when nothing about the sound changes', () => {
    const plan = resolvePost(post({ cues: [], output: { burn: false }, mix: { existingGain: 0 } }));
    const args = assembleArgs(plan, probe(), { out: '/post/out/final.mp4' });
    expect(args).toContain('copy');
    expect(args).not.toContain('-filter_complex');
    expect(args).toContain('/post/out/final.mp4');
    expect(args).toContain('4');
  });

  it('burns captions and mixes narration over the lowered existing track', () => {
    const plan = resolvePost(post(), { audioDurations: { 'audio/take.wav': 3 } });
    const args = assembleArgs(plan, probe(), { out: '/post/out/final.mp4', assFile: 'captions/post.ass', fontsDir: 'fonts' });
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[0:v]subtitles=captions/post.ass:fontsdir=fonts[v]');
    expect(graph).toContain('[0:a]aformat=');
    expect(graph).toContain('volume=-6dB');
    expect(graph).toContain('atrim=start=0.5:duration=2');
    expect(graph).toContain('adelay=1000|1000');
    expect(graph).toContain('amix=inputs=2:normalize=0');
    expect(args).toContain('libx264');
    expect(args).toContain('aac');
    expect(args).toContain('/post/out/final.mp4');
  });

  it('adds one input per file, not per cue', () => {
    const cues = [
      { id: 'c1', start: 0, audio: 'audio/take.wav', offset: 0, duration: 1, text: 'a' },
      { id: 'c2', start: 2, audio: 'audio/take.wav', offset: 1, duration: 1, text: 'b' },
    ];
    const plan = resolvePost(post({ cues }), { audioDurations: { 'audio/take.wav': 5 } });
    const args = assembleArgs(plan, probe(), { out: '/post/out/final.mp4' });
    expect(args.filter((a) => a === '-i')).toHaveLength(2);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('amix=inputs=3:normalize=0');
    expect(graph).toContain('[1:a]');
    expect(graph).not.toContain('[2:a]');
  });

  it('copies video and normalizes the mix when asked', () => {
    const plan = resolvePost(post({ output: { burn: false }, mix: { loudness: -16 } }), { audioDurations: { 'audio/take.wav': 3 } });
    const args = assembleArgs(plan, probe(), { out: '/post/out/final.mp4' });
    expect(args).toContain('copy');
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('loudnorm=I=-16:TP=-1.5:LRA=11');
  });

  it('makes a silent track when there is no sound at all', () => {
    const plan = resolvePost(post({ cues: [{ id: 'c1', start: 0, duration: 2, text: 'a' }] }), {});
    const args = assembleArgs(plan, probe({ hasAudio: false }), { out: '/post/out/final.mp4' });
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('anullsrc=r=48000:cl=stereo');
  });

  it('defaults the music level to 0 when there is no narration', () => {
    expect(resolvePost(post({ cues: [] })).existingGain).toBe(0);
    expect(resolvePost(post(), { audioDurations: { 'audio/take.wav': 3 } }).existingGain).toBe(-6);
  });
});

describe('safeJoin', () => {
  it('keeps paths inside the post folder', () => {
    expect(safeJoin('/post', 'video.mp4')).toBe('/post/video.mp4');
    expect(safeJoin('/post', 'audio/take.wav')).toBe('/post/audio/take.wav');
  });

  it('refuses escapes', () => {
    expect(safeJoin('/post', '../x')).toBeNull();
    expect(safeJoin('/post', '/etc/passwd')).toBeNull();
    expect(safeJoin('/post', 'https://x/y')).toBeNull();
  });
});
