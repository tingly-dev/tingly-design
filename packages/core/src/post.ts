/**
 * Narration and captions as a post-production step (.design/motion-postproduction.md).
 *
 * A motion project can say when its scenes play; it cannot know which spoken sentence belongs
 * where. `timingOf` writes that map down; `post.json` puts the delivery's cues on it; this module
 * validates the cues, resolves them into absolute times and serializes SRT / VTT / ASS. It is
 * pure: the ffmpeg run and the filesystem live in the server's `post.ts`.
 */
import { MOTION_FILE, motionTimeline, parseMotion, sceneFile, sceneTiming, speedOf, type MotionAudio } from './motion';
import { parseDc, type DcNode } from './parse';
import type { ProjectFiles } from './project';

// ------------------------------------------------------------------ timing.json

export interface TimingScene {
  id: string;
  /** Seconds on the finished video (after `speed`). */
  start: number;
  end: number;
}

export interface TimingAudio {
  src: string;
  start: number;
  duration?: number;
  /** Linear 0–1, converted from the old `gain` in dB when that is all the file has. */
  volume: number;
}

export interface TimingJson {
  v: 1;
  title: string;
  source?: string;
  video: { fps: number; width: number; height: number; format: string; duration: number };
  speed: number;
  scenes: TimingScene[];
  text: Record<string, string>;
  audio: TimingAudio[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** A scene's visible text: a seed for the script, not the caption truth. */
export function sceneText(source: string | undefined): string {
  if (!source) return '';
  const doc = parseDc(source);
  const out: string[] = [];
  const walk = (nodes: DcNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'text') {
        const text = n.text.replace(/\s+/g, ' ').trim();
        if (text) out.push(text);
      } else if (n.kind === 'el' && n.tag !== 'script' && n.tag !== 'style') walk(n.children);
    }
  };
  walk(doc.children);
  return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

function timingAudio(a: MotionAudio): TimingAudio {
  const raw = a as MotionAudio & { duration?: unknown; volume?: unknown };
  const start = Number(a.start);
  const duration = Number(raw.duration);
  const volume = Number(raw.volume);
  const gain = Number(a.gain);
  // `volume` (the newer field) wins; the old `gain` is dB, 0 dB = 1.
  const linear = Number.isFinite(volume) ? volume : 10 ** ((Number.isFinite(gain) ? gain : 0) / 20);
  return {
    src: a.src,
    start: Number.isFinite(start) && start >= 0 ? round3(start) : 0,
    ...(Number.isFinite(duration) && duration > 0 ? { duration: round3(duration) } : {}),
    volume: round3(Math.min(1, Math.max(0, linear))),
  };
}

/**
 * The map a post folder starts from: each scene's start and end on the finished video, the visible
 * text, the piece's own audio clips, fps and size. Times are already divided by `speed`, so a post
 * tool never has to understand the piece's reading pace.
 */
export function timingOf(files: ProjectFiles, opts: { source?: string; format?: string } = {}): TimingJson {
  const motion = parseMotion(files[MOTION_FILE]);
  const speed = speedOf(motion.speed);
  const format = opts.format && motion.formats[opts.format] ? opts.format : Object.keys(motion.formats)[0];
  const size = motion.formats[format]?.size ?? [1920, 1080];
  const ids = motion.order.filter((id) => files[sceneFile(id)] !== undefined);
  const timeline = motionTimeline(ids.map((id) => ({ id, ...sceneTiming(files[sceneFile(id)]) })));
  const at = (ms: number) => round3(ms / speed / 1000);
  return {
    v: 1,
    title: motion.title,
    ...(opts.source ? { source: opts.source } : {}),
    video: { fps: motion.fps, width: size[0], height: size[1], format, duration: at(timeline.duration) },
    speed,
    scenes: timeline.scenes.map((s) => ({ id: s.id, start: at(s.start), end: at(s.start + s.duration) })),
    text: Object.fromEntries(ids.map((id) => [id, sceneText(files[sceneFile(id)])])),
    audio: motion.audio.map(timingAudio),
  };
}

// ------------------------------------------------------------------ post.json

export type PostSidecar = 'srt' | 'vtt';

export interface PostCaptionStyle {
  font?: string;
  /** Relative to the video's short side. */
  size?: number;
  /** Latin characters per line; a CJK character counts as two. */
  maxChars?: number;
  maxLines?: number;
  minSeconds?: number;
  maxSeconds?: number;
  position?: 'bottom' | 'top';
  /** Fraction of the video's width/height kept clear at the edges. */
  safeArea?: number;
  color?: string;
  outline?: string;
  /** Seconds a caption appears before its audio. */
  lead?: number;
  /** Seconds a caption stays after its audio. */
  hold?: number;
}

export interface PostCue {
  id: string;
  /** Seconds on the video; the one time truth. */
  start: number;
  /** Narration audio, relative to the post folder. Omitted for a silent caption. */
  audio?: string;
  /** Seconds into the source audio. */
  offset?: number;
  /** Seconds of source audio to take; the rest of the file when omitted. */
  duration?: number;
  /** Spoken and shown text. */
  text: string;
  /** Display text when it should differ from what is spoken. */
  caption?: string;
  /** A label for checks only; it never positions the cue. */
  scene?: string;
}

export interface PostJson {
  v: 1;
  video: string;
  timing?: string;
  output?: { file?: string; burn?: boolean; sidecar?: PostSidecar[] };
  mix?: { existingGain?: number; narrateGain?: number; loudness?: number };
  captions?: PostCaptionStyle;
  cues: PostCue[];
}

export const POST_CAPTIONS: Required<PostCaptionStyle> = {
  font: 'Noto Sans SC',
  size: 0.045,
  maxChars: 42,
  maxLines: 2,
  minSeconds: 0.8,
  maxSeconds: 7,
  position: 'bottom',
  safeArea: 0.08,
  color: '#ffffff',
  outline: '#000000',
  lead: 0.1,
  hold: 0,
};

export const POST_MIX = { existingGain: -6, narrateGain: 0 } as const;

/** Weighted characters per second of display: a warning above it. */
export const POST_MAX_CPS = 20;

export type PostIssueCode =
  | 'noPost' | 'badFolder' | 'badPost' | 'badVideo' | 'badTiming' | 'badCues' | 'badCue' | 'badId' | 'duplicateId'
  | 'badStart' | 'badAudio' | 'missingAudio' | 'badOffset' | 'badDuration' | 'noDuration' | 'noText'
  | 'overlap' | 'pastEnd' | 'long' | 'fast' | 'short' | 'longDuration'
  | 'badOutput' | 'badSidecar' | 'badGain' | 'badLoudness' | 'badCaption'
  | 'sceneDrift' | 'durationDrift' | 'videoMissing' | 'noVideoStream' | 'noFfprobe' | 'noFfmpeg' | 'ffmpeg';

export interface PostIssue {
  level: 'error' | 'warning';
  code: PostIssueCode;
  /** The cue this is about, when it is about one. */
  index?: number;
  /** The field, for the few issues that are not about a whole cue. */
  field?: string;
  /** Values the caller's wording needs. */
  params?: Record<string, string | number>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => {
  const n = Number(v);
  return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? (Number.isFinite(n) ? n : undefined) : undefined;
};

/** A path a post folder may hold: relative, forward slashes, no `..`, no drive or URL. */
export function isPostRel(path: string): boolean {
  const p = path.replace(/\\/g, '/');
  if (!p || p.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(p)) return false;
  return !p.split('/').some((part) => part === '..' || part === '');
}

/** Latin characters, counting a CJK / kana / hangul character as two. */
export function weightedLength(text: string): number {
  let n = 0;
  for (const ch of text.replace(/\s+/g, ' ').trim()) {
    const c = ch.codePointAt(0) ?? 0;
    n += c >= 0x2e80 && c <= 0xd7af ? 2 : 1;
  }
  return n;
}

/** How many lines the caption needs at `maxChars` per line, honouring typed line breaks. */
export function captionLines(text: string, maxChars: number): number {
  const lines = text.replace(/\r/g, '').split('\n');
  return lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(weightedLength(line) / Math.max(1, maxChars))), 0);
}

/** Parse without judging: every value that can be read is kept, so errors still point at the right cue. */
export function parsePost(text: string | undefined): { post: PostJson | null; issues: PostIssue[] } {
  if (text == null) return { post: null, issues: [{ level: 'error', code: 'badPost', params: { detail: 'missing' } }] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { post: null, issues: [{ level: 'error', code: 'badPost', params: { detail: (e as Error).message } }] };
  }
  if (!isObject(raw)) return { post: null, issues: [{ level: 'error', code: 'badPost', params: { detail: 'not an object' } }] };
  const issues: PostIssue[] = [];
  if (raw.v !== undefined && raw.v !== 1) issues.push({ level: 'error', code: 'badPost', params: { detail: 'v must be 1' } });
  const video = str(raw.video);
  if (!video || !isPostRel(video)) issues.push({ level: 'error', code: 'badVideo', field: 'video' });
  const cuesRaw = raw.cues;
  if (!Array.isArray(cuesRaw)) issues.push({ level: 'error', code: 'badCues', field: 'cues' });
  const cues: PostCue[] = [];
  for (const [i, value] of (Array.isArray(cuesRaw) ? cuesRaw : []).entries()) {
    if (!isObject(value)) {
      issues.push({ level: 'error', code: 'badCue', index: i });
      cues.push({ id: '', start: 0, text: '' });
      continue;
    }
    const id = str(value.id) ?? '';
    const start = num(value.start);
    const audio = str(value.audio);
    const offset = num(value.offset);
    const duration = num(value.duration);
    const text = typeof value.text === 'string' ? value.text : '';
    const caption = str(value.caption);
    const scene = str(value.scene);
    if (!id) issues.push({ level: 'error', code: 'badId', index: i });
    if (start === undefined || start < 0) issues.push({ level: 'error', code: 'badStart', index: i, field: 'start' });
    if (audio !== undefined && !isPostRel(audio)) issues.push({ level: 'error', code: 'badAudio', index: i, field: 'audio' });
    if (offset !== undefined && offset < 0) issues.push({ level: 'error', code: 'badOffset', index: i, field: 'offset' });
    if (duration !== undefined && duration <= 0) issues.push({ level: 'error', code: 'badDuration', index: i, field: 'duration' });
    if (!text.trim()) issues.push({ level: 'error', code: 'noText', index: i });
    cues.push({
      id,
      start: start ?? 0,
      ...(audio !== undefined ? { audio } : {}),
      ...(offset !== undefined ? { offset } : {}),
      ...(duration !== undefined ? { duration } : {}),
      text,
      ...(caption !== undefined ? { caption } : {}),
      ...(scene !== undefined ? { scene } : {}),
    });
  }
  const output = isObject(raw.output) ? raw.output : {};
  const outputFile = str(output.file);
  if (outputFile !== undefined && !isPostRel(outputFile)) issues.push({ level: 'error', code: 'badOutput', field: 'output.file' });
  const sidecar = output.sidecar;
  if (sidecar !== undefined && (!Array.isArray(sidecar) || sidecar.some((s) => s !== 'srt' && s !== 'vtt'))) {
    issues.push({ level: 'error', code: 'badSidecar', field: 'output.sidecar' });
  }
  const mix = isObject(raw.mix) ? raw.mix : {};
  for (const field of ['existingGain', 'narrateGain', 'loudness'] as const) {
    if (mix[field] !== undefined && num(mix[field]) === undefined) issues.push({ level: 'error', code: field === 'loudness' ? 'badLoudness' : 'badGain', field: `mix.${field}` });
  }
  const captions = isObject(raw.captions) ? raw.captions : {};
  const captionIssues: [string, (v: unknown) => boolean][] = [
    ['font', (v) => typeof v === 'string' && !!v.trim()],
    ['size', (v) => num(v) !== undefined && num(v)! > 0],
    ['maxChars', (v) => num(v) !== undefined && num(v)! > 0],
    ['maxLines', (v) => num(v) !== undefined && num(v)! > 0],
    ['minSeconds', (v) => num(v) !== undefined && num(v)! >= 0],
    ['maxSeconds', (v) => num(v) !== undefined && num(v)! > 0],
    ['position', (v) => v === 'bottom' || v === 'top'],
    ['safeArea', (v) => num(v) !== undefined && num(v)! >= 0 && num(v)! < 0.5],
    ['color', (v) => /^#[0-9a-f]{6}$/i.test(String(v))],
    ['outline', (v) => /^#[0-9a-f]{6}$/i.test(String(v))],
    ['lead', (v) => num(v) !== undefined && num(v)! >= 0],
    ['hold', (v) => num(v) !== undefined && num(v)! >= 0],
  ];
  for (const [field, ok] of captionIssues) if (captions[field] !== undefined && !ok(captions[field])) issues.push({ level: 'error', code: 'badCaption', field: `captions.${field}` });
  const timing = str(raw.timing);
  if (timing !== undefined && !isPostRel(timing)) issues.push({ level: 'error', code: 'badTiming' });
  // keep only values that were read correctly; defaults fill the rest when the plan is resolved
  const captionStyle: PostCaptionStyle = {
    ...(str(captions.font) ? { font: str(captions.font) } : {}),
    ...(num(captions.size) !== undefined ? { size: num(captions.size) } : {}),
    ...(num(captions.maxChars) !== undefined ? { maxChars: num(captions.maxChars) } : {}),
    ...(num(captions.maxLines) !== undefined ? { maxLines: num(captions.maxLines) } : {}),
    ...(num(captions.minSeconds) !== undefined ? { minSeconds: num(captions.minSeconds) } : {}),
    ...(num(captions.maxSeconds) !== undefined ? { maxSeconds: num(captions.maxSeconds) } : {}),
    ...(captions.position === 'bottom' || captions.position === 'top' ? { position: captions.position } : {}),
    ...(num(captions.safeArea) !== undefined ? { safeArea: num(captions.safeArea) } : {}),
    ...(str(captions.color) ? { color: str(captions.color) } : {}),
    ...(str(captions.outline) ? { outline: str(captions.outline) } : {}),
    ...(num(captions.lead) !== undefined ? { lead: num(captions.lead) } : {}),
    ...(num(captions.hold) !== undefined ? { hold: num(captions.hold) } : {}),
  };
  return {
    post: {
      v: 1,
      video: video ?? '',
      ...(timing !== undefined ? { timing } : {}),
      ...(Object.keys(output).length
        ? {
            output: {
              ...(outputFile !== undefined ? { file: outputFile } : {}),
              ...(typeof output.burn === 'boolean' ? { burn: output.burn } : {}),
              ...(Array.isArray(sidecar) ? { sidecar: sidecar.filter((s): s is PostSidecar => s === 'srt' || s === 'vtt') } : {}),
            },
          }
        : {}),
      ...(Object.keys(mix).length
        ? {
            mix: {
              ...(num(mix.existingGain) !== undefined ? { existingGain: num(mix.existingGain) } : {}),
              ...(num(mix.narrateGain) !== undefined ? { narrateGain: num(mix.narrateGain) } : {}),
              ...(num(mix.loudness) !== undefined ? { loudness: num(mix.loudness) } : {}),
            },
          }
        : {}),
      ...(Object.keys(captions).length ? { captions: captionStyle } : {}),
      cues,
    },
    issues,
  };
}

export interface PostValidateOptions {
  /** Seconds of the finished video, when it is known (the server probes it). */
  videoDuration?: number;
  /** Length of each audio file, keyed by its path in the post folder. */
  audioDurations?: Record<string, number>;
  /** The timing manifest's scene windows, for the drift warning. */
  scenes?: Record<string, { start: number; end: number }>;
  /** The timing manifest's duration, for the drift warning. */
  timingDuration?: number;
}

/** What is wrong with a parsed post: fields, cue overlaps, bounds and caption readability. */
export function validatePost(post: PostJson, opts: PostValidateOptions = {}): PostIssue[] {
  const issues: PostIssue[] = [];
  const captions = { ...POST_CAPTIONS, ...post.captions };
  const ids = new Set<string>();
  const spans: { index: number; start: number; end: number }[] = [];
  for (const [i, cue] of post.cues.entries()) {
    if (cue.id) {
      if (ids.has(cue.id)) issues.push({ level: 'error', code: 'duplicateId', index: i, params: { id: cue.id } });
      ids.add(cue.id);
    }
    if (cue.audio && opts.audioDurations && !(cue.audio in opts.audioDurations)) {
      issues.push({ level: 'error', code: 'missingAudio', index: i, field: 'audio', params: { path: cue.audio } });
    }
    const length = cue.audio ? opts.audioDurations?.[cue.audio] : undefined;
    const available = length !== undefined ? Math.max(0, length - (cue.offset ?? 0)) : undefined;
    const duration = cue.duration ?? available;
    if (duration === undefined) {
      issues.push({ level: 'error', code: 'noDuration', index: i });
      continue;
    }
    if (duration <= 0) continue; // already reported as a bad duration
    const start = cue.start;
    const end = start + duration;
    spans.push({ index: i, start, end });
    if (opts.videoDuration !== undefined) {
      if (start >= opts.videoDuration) issues.push({ level: 'warning', code: 'pastEnd', index: i, params: { start: round3(start), end: round3(end), duration: round3(opts.videoDuration) } });
      else if (end > opts.videoDuration + 0.05) issues.push({ level: 'warning', code: 'pastEnd', index: i, params: { start: round3(start), end: round3(end), duration: round3(opts.videoDuration) } });
    }
    const text = cue.caption ?? cue.text;
    const weighted = weightedLength(text);
    const lines = captionLines(text, captions.maxChars);
    if (lines > captions.maxLines || weighted > captions.maxChars * captions.maxLines) {
      issues.push({ level: 'warning', code: 'long', index: i, params: { lines, chars: weighted, maxLines: captions.maxLines, maxChars: captions.maxChars } });
    }
    const shown = Math.max(0.1, duration + captions.lead + captions.hold);
    const cps = weighted / shown;
    if (cps > POST_MAX_CPS) issues.push({ level: 'warning', code: 'fast', index: i, params: { cps: Math.round(cps * 10) / 10, max: POST_MAX_CPS } });
    if (duration < captions.minSeconds) issues.push({ level: 'warning', code: 'short', index: i, params: { duration: round3(duration), min: captions.minSeconds } });
    if (duration > captions.maxSeconds) issues.push({ level: 'warning', code: 'longDuration', index: i, params: { duration: round3(duration), max: captions.maxSeconds } });
    if (cue.scene && opts.scenes?.[cue.scene]) {
      const scene = opts.scenes[cue.scene];
      if (Math.abs(start - scene.start) > 0.25) {
        issues.push({ level: 'warning', code: 'sceneDrift', index: i, params: { scene: cue.scene, start: round3(scene.start), cue: round3(start) } });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start || a.index - b.index);
  for (let k = 1; k < spans.length; k++) {
    const prev = spans[k - 1];
    const cur = spans[k];
    if (cur.start < prev.end - 0.001) {
      issues.push({ level: 'error', code: 'overlap', index: cur.index, params: { prev: prev.index, start: round3(cur.start), end: round3(prev.end), overlap: round3(prev.end - cur.start) } });
    }
  }
  if (opts.videoDuration !== undefined && opts.timingDuration !== undefined && Math.abs(opts.videoDuration - opts.timingDuration) > 0.1) {
    issues.push({ level: 'warning', code: 'durationDrift', params: { video: round3(opts.videoDuration), timing: round3(opts.timingDuration) } });
  }
  return issues;
}

/** A cue with its length and display times resolved, ready for ffmpeg and the serializers. */
export interface PlannedCue extends PostCue {
  end: number;
  resolvedDuration: number;
  displayText: string;
}

export interface PostPlan {
  video: string;
  output: string;
  burn: boolean;
  sidecar: PostSidecar[];
  existingGain: number;
  narrateGain: number;
  loudness?: number;
  captions: Required<PostCaptionStyle>;
  cues: PlannedCue[];
}

/** Turn a parsed post into the one plan the mix, the captions and `--print-plan` share. */
export function resolvePost(post: PostJson, opts: PostValidateOptions = {}): PostPlan {
  const captions = { ...POST_CAPTIONS, ...post.captions };
  const stem = (post.video.split('/').pop() ?? 'video').replace(/\.[^.]+$/, '') || 'post';
  const hasNarration = post.cues.some((c) => !!c.audio);
  return {
    video: post.video,
    output: post.output?.file ?? `out/${stem}.mp4`,
    burn: post.output?.burn ?? true,
    sidecar: post.output?.sidecar ?? ['srt', 'vtt'],
    existingGain: post.mix?.existingGain ?? (hasNarration ? POST_MIX.existingGain : 0),
    narrateGain: post.mix?.narrateGain ?? POST_MIX.narrateGain,
    ...(post.mix?.loudness !== undefined ? { loudness: post.mix.loudness } : {}),
    captions,
    cues: post.cues.map((cue) => {
      const length = cue.audio ? opts.audioDurations?.[cue.audio] : undefined;
      const duration = cue.duration ?? (length !== undefined ? Math.max(0, length - (cue.offset ?? 0)) : 0);
      return { ...cue, end: round3(cue.start + duration), resolvedDuration: round3(duration), displayText: cue.caption ?? cue.text };
    }),
  };
}

// ------------------------------------------------------------------ captions

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');
const clock = (seconds: number, sep: string = ',') => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return `${pad(ms / 3600000)}:${pad((ms / 60000) % 60)}:${pad((ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
};
const assClock = (seconds: number) => {
  const cs = Math.max(0, Math.round(seconds * 100));
  return `${pad(cs / 360000)}:${pad((cs / 6000) % 60)}:${pad((cs / 100) % 60)}.${pad(cs % 100)}`;
};

const shown = (cue: PlannedCue, captions: Required<PostCaptionStyle>) => {
  const start = Math.max(0, cue.start - captions.lead);
  const end = Math.max(start + 0.1, cue.end + captions.hold);
  return { start, end };
};

const lines = (text: string) => text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);

/** SubRip: an index, a time line, the text, a blank line. */
export function serializeSrt(plan: PostPlan): string {
  const out = plan.cues
    .filter((cue) => cue.displayText.trim())
    .map((cue, i) => {
      const { start, end } = shown(cue, plan.captions);
      const text = lines(cue.displayText).join('\n');
      return `${i + 1}\n${clock(start)} --> ${clock(end)}\n${text}\n`;
    });
  return out.join('\n');
}

/** WebVTT: a header, then time lines with `.` before milliseconds. */
export function serializeVtt(plan: PostPlan): string {
  const out = plan.cues
    .filter((cue) => cue.displayText.trim())
    .map((cue) => {
      const { start, end } = shown(cue, plan.captions);
      return `${clock(start, '.')} --> ${clock(end, '.')}\n${lines(cue.displayText).join('\n')}\n`;
    });
  return `WEBVTT\n\n${out.join('\n')}`;
}

const assColor = (hex: string, fallback: string): string => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return fallback;
  return `&H00${m[3]}${m[2]}${m[1]}`.toUpperCase();
};

const escAss = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');

/** Advanced SubStation Alpha: what libass burns. Font, colour, outline, safe area and position. */
export function serializeAss(plan: PostPlan, video: { width: number; height: number }): string {
  const c = plan.captions;
  const font = c.font.replace(/,/g, ' ');
  const px = Math.max(8, Math.round(c.size * Math.min(video.width, video.height)));
  const primary = assColor(c.color, '&H00FFFFFF');
  const outline = assColor(c.outline, '&H00000000');
  const align = c.position === 'top' ? 8 : 2;
  const marginV = Math.round(c.safeArea * video.height);
  const marginX = Math.round(c.safeArea * video.width);
  const events = plan.cues
    .filter((cue) => cue.displayText.trim())
    .map((cue) => {
      const { start, end } = shown(cue, c);
      return `Dialogue: 0,${assClock(start)},${assClock(end)},Default,,0,0,0,,${escAss(cue.displayText)}`;
    });
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${video.width}`,
    `PlayResY: ${video.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font},${px},${primary},${primary},${outline},&H64000000,0,0,0,0,100,100,0,0,1,2,0,${align},${marginX},${marginX},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ starter

const safeStem = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'post';

/** A `post.json` to start from: one draft cue per scene, with no duration yet (so `--check` asks to fill it). */
export function starterPost(timing: TimingJson, opts: { stem?: string } = {}): PostJson {
  return {
    v: 1,
    video: 'video.mp4',
    timing: 'timing.json',
    output: { file: `out/${safeStem(opts.stem ?? timing.source ?? timing.title)}.mp4`, burn: true, sidecar: ['srt', 'vtt'] },
    mix: { existingGain: POST_MIX.existingGain, narrateGain: POST_MIX.narrateGain },
    captions: { ...POST_CAPTIONS },
    cues: timing.scenes.map((s) => ({
      id: s.id,
      start: s.start,
      scene: s.id,
      text: timing.text[s.id] || s.id,
    })),
  };
}
