import { describe, expect, it } from 'vitest';
import { audioFilters } from '../src/renderAudio';

describe('the server audio graph', () => {
  it('is empty for a piece without sound', () => {
    expect(audioFilters([], 6)).toEqual([]);
  });

  it('trims, fades, sets the volume and delays each clip by samples, then mixes', () => {
    const f = audioFilters([{ src: 'audio/a.mp3', when: 1.5, offset: 2, playFor: 3, volume: 0.5, fadeIn: 0.2, fadeOut: 0.4, initialGain: 0 }], 5);
    expect(f[0]).toBe(
      '[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=2.000000:duration=3.000000,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.200000,afade=t=out:st=2.600000:d=0.400000,volume=0.500000,adelay=72000S:all=1[a0]',
    );
    expect(f[1]).toBe('[a0]amix=inputs=1:normalize=0:duration=longest,aresample=48000:async=1:first_pts=0,apad=whole_dur=5.000000,atrim=0:5.000000[a]');
  });

  it('leaves out a zero delay and an open-ended trim, and numbers several inputs', () => {
    const f = audioFilters(
      [
        { src: 'audio/a.mp3', when: 0, offset: 0, volume: 1, fadeIn: 0, fadeOut: 0, initialGain: 1 },
        { src: 'audio/b.mp3', when: 2, offset: 1, playFor: 2, volume: 0.25, fadeIn: 0, fadeOut: 0, initialGain: 1 },
      ],
      4,
    );
    expect(f[0]).toContain('atrim=start=0.000000,asetpts=PTS-STARTPTS,volume=1.000000[a0]');
    expect(f[0]).not.toContain('adelay');
    expect(f[1]).toContain('[2:a]');
    expect(f[1]).toContain('adelay=96000S:all=1[a1]');
    expect(f[2]).toBe('[a0][a1]amix=inputs=2:normalize=0:duration=longest,aresample=48000:async=1:first_pts=0,apad=whole_dur=4.000000,atrim=0:4.000000[a]');
  });
});
