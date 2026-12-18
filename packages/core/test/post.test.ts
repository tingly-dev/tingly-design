import { describe, expect, it } from 'vitest';
import {
  POST_CAPTIONS,
  captionLines,
  isPostRel,
  parsePost,
  resolvePost,
  sceneText,
  serializeAss,
  serializeSrt,
  serializeVtt,
  starterPost,
  timingOf,
  validatePost,
  weightedLength,
  type PostJson,
} from '../src';

const A = '<section id="a" data-duration="4s" data-transition="fade 500ms"><h1>Intro</h1><p>One canvas.</p><script>var x = 1</script></section>';
const B = '<section id="b" data-duration="2s"><h1>Outro</h1></section>';

const files = {
  'motion.json': JSON.stringify({
    v: 1,
    title: 'Demo',
    formats: { wide: { size: [1920, 1080] } },
    fps: 30,
    order: ['a', 'b'],
    audio: [{ src: 'audio/music.mp3', start: 0.5, gain: -6 }],
    speed: 2,
  }),
  'scenes/a.html': A,
  'scenes/b.html': B,
};

const base = (over: Partial<PostJson> = {}): PostJson => ({
  v: 1,
  video: 'video.mp4',
  output: { file: 'out/demo.mp4', burn: true, sidecar: ['srt', 'vtt'] },
  mix: { existingGain: -6, narrateGain: 0 },
  cues: [
    { id: 'c1', start: 0, audio: 'a.wav', duration: 2, text: 'Hello' },
    { id: 'c2', start: 2.5, duration: 2, text: 'World' },
  ],
  ...over,
});

describe('timingOf', () => {
  it('lays the scenes out in finished-video seconds, after speed', () => {
    const t = timingOf(files, { source: 'demo' });
    expect(t.video).toEqual({ fps: 30, width: 1920, height: 1080, format: 'wide', duration: 2.75 });
    expect(t.scenes).toEqual([
      { id: 'a', start: 0, end: 2 },
      { id: 'b', start: 1.75, end: 2.75 },
    ]);
    expect(t.text.a).toBe('Intro One canvas.');
    expect(t.text.b).toBe('Outro');
    expect(t.speed).toBe(2);
    expect(t.source).toBe('demo');
    expect(t.audio).toEqual([{ src: 'audio/music.mp3', start: 0.5, volume: 0.501 }]);
  });

  it('reads a newer volume field over the old gain', () => {
    const t = timingOf({ ...files, 'motion.json': files['motion.json'].replace('"gain":-6', '"volume":0.25') });
    expect(t.audio[0].volume).toBe(0.25);
  });

  it('falls back to one scene and a default size', () => {
    const t = timingOf({ 'motion.json': JSON.stringify({ v: 1, order: [] }) });
    expect(t.video.format).toBe('wide');
    expect(t.scenes).toEqual([]);
    expect(t.video.duration).toBe(0);
  });
});

describe('sceneText', () => {
  it('joins visible text and skips scripts', () => {
    expect(sceneText(A)).toBe('Intro One canvas.');
  });
  it('handles a missing scene', () => {
    expect(sceneText(undefined)).toBe('');
  });
});

describe('cue paths and text weight', () => {
  it('keeps relative paths only', () => {
    expect(isPostRel('audio/x.mp3')).toBe(true);
    expect(isPostRel('out/x.mp4')).toBe(true);
    expect(isPostRel('/etc/passwd')).toBe(false);
    expect(isPostRel('../x')).toBe(false);
    expect(isPostRel('C:/x')).toBe(false);
    expect(isPostRel('https://x/y')).toBe(false);
  });

  it('counts a CJK character as two', () => {
    expect(weightedLength('ab')).toBe(2);
    expect(weightedLength('中文')).toBe(4);
    expect(captionLines('12345678', 4)).toBe(2);
    expect(captionLines('one\ntwo', 40)).toBe(2);
  });
});

describe('parsePost', () => {
  it('reads a valid file', () => {
    const { post, issues } = parsePost(JSON.stringify(base()));
    expect(issues).toEqual([]);
    expect(post?.cues[0].start).toBe(0);
    expect(post?.output?.burn).toBe(true);
  });

  it('reports invalid JSON and bad fields by index', () => {
    expect(parsePost('{nope').issues[0].code).toBe('badPost');
    const { issues } = parsePost(
      JSON.stringify({ ...base(), video: '../x', cues: [{ id: '', start: -1, audio: '../a', offset: -2, duration: 0, text: '' }] }),
    );
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('badVideo');
    expect(codes).toContain('badId');
    expect(codes).toContain('badStart');
    expect(codes).toContain('badAudio');
    expect(codes).toContain('badOffset');
    expect(codes).toContain('badDuration');
    expect(codes).toContain('noText');
    expect(issues.every((i) => i.code === 'badVideo' || i.index === 0 || i.field === 'video' || i.code === 'badTiming')).toBe(true);
  });

  it('reports a bad output path, and a duplicate id when validated', () => {
    const { post, issues } = parsePost(JSON.stringify({ ...base(), output: { file: '/x.mp4' }, cues: [base().cues[0], base().cues[0]] }));
    expect(issues.map((i) => i.code)).toContain('badOutput');
    expect(validatePost(post!).map((i) => i.code)).toContain('duplicateId');
  });
});

describe('validatePost', () => {
  const opts = { videoDuration: 6, audioDurations: { 'a.wav': 5 } };

  it('accepts a clean post', () => {
    const { post } = parsePost(JSON.stringify(base()));
    expect(validatePost(post!, opts)).toEqual([]);
  });

  it('reports an overlap', () => {
    const { post } = parsePost(JSON.stringify(base({ cues: [{ id: 'c1', start: 0, duration: 3, text: 'a' }, { id: 'c2', start: 2, duration: 2, text: 'b' }] })));
    const issues = validatePost(post!, opts);
    expect(issues.find((i) => i.code === 'overlap')).toMatchObject({ level: 'error', index: 1, params: { prev: 0 } });
  });

  it('warns past the end and on a missing duration', () => {
    const { post } = parsePost(JSON.stringify(base({ cues: [{ id: 'c1', start: 5, duration: 2, text: 'a' }, { id: 'c2', start: 0, text: 'b' }] })));
    const issues = validatePost(post!, opts);
    expect(issues.find((i) => i.code === 'pastEnd')?.level).toBe('warning');
    expect(issues.find((i) => i.code === 'noDuration')?.level).toBe('error');
  });

  it('warns on long, fast and short captions', () => {
    const long = 'x'.repeat(120);
    const { post } = parsePost(JSON.stringify(base({ cues: [{ id: 'c1', start: 0, duration: 0.5, text: long }] })));
    const issues = validatePost(post!, opts);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['long', 'fast', 'short']));
  });

  it('warns when a scene label drifts', () => {
    const { post } = parsePost(JSON.stringify(base({ cues: [{ id: 'c1', start: 1.5, duration: 2, scene: 'a', text: 'a' }] })));
    const issues = validatePost(post!, { ...opts, scenes: { a: { start: 0, end: 2 } } });
    expect(issues.find((i) => i.code === 'sceneDrift')?.level).toBe('warning');
  });

  it('warns when timing.json and the video disagree', () => {
    const { post } = parsePost(JSON.stringify(base()));
    expect(validatePost(post!, { ...opts, timingDuration: 4 }).find((i) => i.code === 'durationDrift')).toBeTruthy();
  });
});

describe('resolvePost', () => {
  it('takes a cue length from its audio file and fills defaults', () => {
    const { post } = parsePost(
      JSON.stringify({
        v: 1,
        video: 'video.mp4',
        cues: [{ id: 'c1', start: 1, audio: 'take.wav', offset: 2, text: 'Hi' }],
      }),
    );
    const plan = resolvePost(post!, { audioDurations: { 'take.wav': 6 } });
    expect(plan.output).toBe('out/video.mp4');
    expect(plan.burn).toBe(true);
    expect(plan.sidecar).toEqual(['srt', 'vtt']);
    expect(plan.captions).toEqual(POST_CAPTIONS);
    expect(plan.cues[0]).toMatchObject({ start: 1, end: 5, resolvedDuration: 4, displayText: 'Hi' });
  });

  it('prefers the caption over the spoken text', () => {
    const { post } = parsePost(JSON.stringify({ v: 1, video: 'video.mp4', cues: [{ id: 'c1', start: 0, duration: 2, text: 'spoken', caption: 'shown' }] }));
    expect(resolvePost(post!).cues[0].displayText).toBe('shown');
  });
});

describe('captions', () => {
  const plan = () => {
    const { post } = parsePost(
      JSON.stringify({
        v: 1,
        video: 'video.mp4',
        captions: { lead: 0.2, hold: 0.1, position: 'top', color: '#112233', outline: '#445566' },
        cues: [{ id: 'c1', start: 1, duration: 2, text: 'Hello {world}\nAgain' }],
      }),
    );
    return resolvePost(post!);
  };

  it('writes SRT with millisecond commas', () => {
    expect(serializeSrt(plan())).toBe('1\n00:00:00,800 --> 00:00:03,100\nHello {world}\nAgain\n');
  });

  it('writes VTT with a header and dots', () => {
    const vtt = serializeVtt(plan());
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:00.800 --> 00:00:03.100');
  });

  it('writes ASS with the video size, colour, position and escaped text', () => {
    const ass = serializeAss(plan(), { width: 1920, height: 1080 });
    expect(ass).toContain('PlayResX: 1920');
    expect(ass).toContain('PlayResY: 1080');
    expect(ass).toContain('&H00332211');
    expect(ass).toContain('&H00665544');
    expect(ass).toContain(',8,');
    expect(ass).toContain('Hello \\{world\\}\\NAgain');
  });

  it('escapes backslashes too', () => {
    const { post } = parsePost(JSON.stringify({ v: 1, video: 'video.mp4', cues: [{ id: 'c1', start: 0, duration: 2, text: 'a\\b' }] }));
    expect(serializeAss(resolvePost(post!), { width: 640, height: 360 })).toContain('a\\\\b');
  });
});

describe('starterPost', () => {
  it('drafts one cue per scene and leaves the duration to be filled', () => {
    const timing = timingOf(files, { source: 'demo' });
    const post = starterPost(timing);
    expect(post.output?.file).toBe('out/demo.mp4');
    expect(post.cues.map((c) => c.id)).toEqual(['a', 'b']);
    expect(post.cues[0]).toMatchObject({ start: 0, scene: 'a', text: 'Intro One canvas.' });
    expect(post.cues[0].duration).toBeUndefined();
  });
});
