/**
 * A motion piece's sound: the files it may keep (`audio/`), what makes a clip
 * entry valid, and the edit helpers the timeline and the inspector use. The mix
 * plan itself lives in `@dc/export` so the preview, the browser export and the
 * server's ffmpeg read the same numbers (`.design/motion-audio.md`).
 */
import type { MotionAudio, MotionJson } from './motion';
import { speedOf } from './motion';
import { isScorePath } from './score';

/** The audio formats a project may keep, and how they are served. */
export const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
};

export const AUDIO_EXTENSIONS = Object.keys(AUDIO_TYPES);
export const AUDIO_ACCEPT = AUDIO_EXTENSIONS.map((e) => '.' + e).join(',');
/** One sound file's limit; a 10-minute WAV is about 58 MB, so compressed formats are the comfortable ones. */
export const AUDIO_MAX_BYTES = 50 * 1024 * 1024;

const AUDIO_PATH_RE = /^audio\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}\.(mp3|m4a|wav|oga|ogg|opus|flac)$/i;

/** A path the project may keep a sound at: `audio/<name>.<ext>`, one folder, no `..`. */
export function isAudioPath(rel: string): boolean {
  return AUDIO_PATH_RE.test(rel);
}

/** A file name's stem made safe for `audio/`: letters, digits, `-` and `_`. */
export function audioStem(name: string): string {
  return name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sound';
}

/** The clip's linear amplitude: `volume` (0–1) when given, else a legacy `gain` in dB. */
export function audioVolume(clip: MotionAudio): number {
  const v = Number(clip.volume);
  if (Number.isFinite(v)) return Math.min(4, Math.max(0, v));
  const g = Number(clip.gain);
  if (Number.isFinite(g)) return Math.min(4, Math.max(0, 10 ** (g / 20)));
  return 1;
}

const finite = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export interface AudioIssue {
  level: 'error' | 'warning';
  /** `audio-bad-src`, `audio-missing`, `audio-bad-start`… (see `.design/motion-audio.md`). */
  code: string;
  /** The clip's index in `motion.json`'s `audio` array. */
  index: number;
  params?: Record<string, string | number>;
}

/**
 * What is wrong with the piece's sound: paths, numbers, fades and the two
 * warnings about a clip that cannot be heard. `present` answers whether a
 * project-relative path exists; without it the missing-file rule is skipped.
 * `pieceDuration` is the finished video's length in seconds, for the past-end rule. `scores` lets a
 * clip's `src` be a score file (`.design/music-score.md`; off by default, the feature is in trial).
 */
export function audioIssues(m: MotionJson, o: { present?: (rel: string) => boolean; pieceDuration?: number; scores?: boolean } = {}): AudioIssue[] {
  const out: AudioIssue[] = [];
  m.audio.forEach((a, index) => {
    const src = typeof a?.src === 'string' ? a.src : '';
    // a score (`scores/<id>.score.json`) is a clip's source only while soundtrack scores are switched on
    if (!isAudioPath(src) && !(o.scores && isScorePath(src))) {
      out.push({ level: 'error', code: 'audio-bad-src', index, params: { src: src || '?' } });
      return;
    }
    if (o.present && !o.present(src)) out.push({ level: 'error', code: 'audio-missing', index, params: { src } });
    const start = finite(a.start);
    const offset = finite(a.offset);
    const duration = finite(a.duration);
    const volume = finite(a.volume);
    if (a.start != null && (start == null || start < 0)) out.push({ level: 'error', code: 'audio-bad-start', index });
    if (a.offset != null && (offset == null || offset < 0)) out.push({ level: 'error', code: 'audio-bad-offset', index });
    if (a.duration != null && (duration == null || duration <= 0)) out.push({ level: 'error', code: 'audio-bad-duration', index });
    if (a.volume != null && (volume == null || volume < 0 || volume > 1)) out.push({ level: 'error', code: 'audio-bad-volume', index });
    const fadeIn = finite(a.fadeIn);
    const fadeOut = finite(a.fadeOut);
    if ((a.fadeIn != null && (fadeIn == null || fadeIn < 0)) || (a.fadeOut != null && (fadeOut == null || fadeOut < 0))) {
      out.push({ level: 'error', code: 'audio-bad-fade', index });
    }
    const fi = Math.max(0, fadeIn ?? 0);
    const fo = Math.max(0, fadeOut ?? 0);
    if (fo > 0 && (duration == null || duration <= 0)) out.push({ level: 'warning', code: 'audio-fade-no-duration', index });
    else if (duration != null && duration > 0 && fi + fo > duration) out.push({ level: 'warning', code: 'audio-fade-overlap', index, params: { fades: +(fi + fo).toFixed(2), clip: +duration.toFixed(2) } });
    if (o.pieceDuration != null) {
      const at = Math.max(0, start ?? 0);
      if (at >= o.pieceDuration) out.push({ level: 'warning', code: 'audio-past-end', index, params: { start: +at.toFixed(2), end: +o.pieceDuration.toFixed(2) } });
    }
    const g = finite(a.gain);
    if (a.volume == null && g != null && g > 0) out.push({ level: 'warning', code: 'audio-gain-hot', index, params: { gain: g } });
  });
  if (m.audio.length && Math.abs(speedOf(m.speed) - 1) > 1e-6) out.push({ level: 'warning', code: 'audio-speed', index: -1, params: { speed: speedOf(m.speed) } });
  return out;
}

// ---------------------------------------------------------------- edits (pure)

/** `clips` with `clip` added at the end (a new array; extra keys on old clips stay). */
export function withAudioClip(clips: MotionAudio[], clip: MotionAudio): MotionAudio[] {
  return [...clips, clip];
}

/** `clips` with clip `index` changed by `patch`; an index out of range leaves the array as it was. */
export function withAudioField(clips: MotionAudio[], index: number, patch: Partial<MotionAudio>): MotionAudio[] {
  if (index < 0 || index >= clips.length) return clips;
  return clips.map((c, i) => (i === index ? { ...c, ...patch } : c));
}

/** `clips` without clip `index`; an index out of range leaves the array as it was. */
export function withoutAudioClip(clips: MotionAudio[], index: number): MotionAudio[] {
  if (index < 0 || index >= clips.length) return clips;
  return clips.filter((_, i) => i !== index);
}

/** A clip's played length in seconds, when it has one; null when it runs to the file's end. */
export function audioLength(clip: MotionAudio): number | null {
  const d = finite(clip.duration);
  return d != null && d > 0 ? d : null;
}

/** Trimming from the left: move `start` and `offset` together so the content stays where it is. */
export function trimAudioStart(clip: MotionAudio, seconds: number): Partial<MotionAudio> {
  const delta = Math.max(0, finite(seconds) ?? 0);
  const len = audioLength(clip);
  const d = Math.min(delta, len != null ? Math.max(0, len - 0.1) : delta);
  return { start: Math.max(0, (finite(clip.start) ?? 0) + d), offset: Math.max(0, (finite(clip.offset) ?? 0) + d), ...(len != null ? { duration: Math.max(0.1, len - d) } : {}) };
}
