/**
 * A piece's sound, from `motion.json` to samples: the plan (what plays when,
 * from where, how loud) and the offline mix the browser exporter writes. The
 * editor's preview reads the same plan, so what is heard and what is exported
 * cannot drift (`.design/motion-audio.md`).
 *
 * Nothing here knows about the editor or the server: a clip is data in, an
 * AudioBuffer out.
 */

/** A clip as `motion.json` writes it (`gain` is the older decibel field). */
export interface AudioSpec {
  src?: string;
  start?: number;
  offset?: number;
  duration?: number;
  volume?: number;
  gain?: number;
  fadeIn?: number;
  fadeOut?: number;
  muted?: boolean;
}

/** A clip placed on one render range: all times are seconds from its start. */
export interface AudioPlanClip {
  src: string;
  /** When the clip starts, relative to the range. */
  when: number;
  /** Where in the source it starts. */
  offset: number;
  /** How long it plays; undefined = to the source's end. */
  playFor?: number;
  /** Linear amplitude (0–1; legacy gain may give more). */
  volume: number;
  /** Seconds of ramp at each end of the played part. */
  fadeIn: number;
  fadeOut: number;
  /** Amplitude at `when` when the range starts inside a fade. */
  initialGain: number;
}

/** A planned clip with its file's bytes, as the exporter decodes it. */
export interface AudioClip extends AudioPlanClip {
  data: ArrayBuffer;
}

/** A clip as the editor hands it to the exporter: the file's bytes and what the file says. */
export interface AudioFileClip extends AudioSpec {
  src: string;
  data: ArrayBuffer;
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Place `specs` on a render range (`from`/`to` seconds of the finished
 * video; the whole piece when neither is given). A clip that began before the
 * range is joined part-way in, one that starts after `to` is left out, and a
 * clip crossing the end is cut. Times written in the file are the finished
 * video's seconds: `speed` does not retime sound.
 */
export function audioPlan(specs: AudioSpec[], range: { from?: number; to?: number } = {}): AudioPlanClip[] {
  const rangeStart = Math.max(0, num(range.from) ?? 0);
  const rangeEnd = num(range.to);
  const out: AudioPlanClip[] = [];
  for (const spec of specs) {
    if (!spec || typeof spec.src !== 'string' || !spec.src || spec.muted === true) continue;
    const start = Math.max(0, num(spec.start) ?? 0);
    const offset0 = Math.max(0, num(spec.offset) ?? 0);
    const len = num(spec.duration);
    const duration = len != null && len > 0 ? len : undefined;
    const clipEnd = duration != null ? start + duration : Infinity;
    if (clipEnd <= rangeStart) continue;
    if (rangeEnd != null && start >= rangeEnd) continue;
    const from = Math.max(start, rangeStart);
    const headSkip = from - start;
    const offset = offset0 + headSkip;
    let playFor = duration != null ? duration - headSkip : undefined;
    if (rangeEnd != null) {
      const room = rangeEnd - from;
      playFor = playFor == null ? room : Math.min(playFor, room);
    }
    if (playFor != null && playFor <= 0) continue;
    const volume = spec.volume != null ? clamp(num(spec.volume) ?? 1, 0, 4) : clamp(10 ** ((num(spec.gain) ?? 0) / 20), 0, 4);
    const fadeIn0 = Math.max(0, num(spec.fadeIn) ?? 0);
    const fadeOut0 = Math.max(0, num(spec.fadeOut) ?? 0);
    let fadeIn = playFor != null ? Math.min(fadeIn0, playFor) : fadeIn0;
    let initialGain = volume;
    if (headSkip > 0 && fadeIn0 > 0) {
      if (headSkip >= fadeIn0) fadeIn = 0;
      else {
        fadeIn = fadeIn0 - headSkip;
        initialGain = volume * (headSkip / fadeIn0);
      }
    } else if (fadeIn > 0) {
      initialGain = 0;
    }
    // a fade-out needs to know where the clip ends; the check reports the missing duration
    const fadeOut = playFor != null ? Math.min(fadeOut0, Math.max(0, playFor - fadeIn)) : 0;
    out.push({ src: spec.src, when: from - rangeStart, offset, playFor, volume, fadeIn, fadeOut, initialGain });
  }
  return out;
}

/**
 * The planned clips decoded and mixed into one stereo track as long as `seconds`.
 * Each clip is placed at its `when`, joined at its `offset`, and its fades are
 * linear ramps. Clips whose bytes cannot be decoded are skipped.
 */
export async function mixAudio(clips: AudioClip[], seconds: number, sampleRate = 48000): Promise<AudioBuffer | null> {
  if (!clips.length || typeof OfflineAudioContext === 'undefined') return null;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * sampleRate)), sampleRate);
  let used = 0;
  for (const c of clips) {
    if (c.when >= seconds) continue;
    let buffer: AudioBuffer;
    try {
      buffer = await ctx.decodeAudioData(c.data.slice(0));
    } catch {
      continue;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(c.initialGain, c.when);
    if (c.fadeIn > 0) gain.gain.linearRampToValueAtTime(c.volume, c.when + c.fadeIn);
    else gain.gain.setValueAtTime(c.volume, c.when);
    if (c.playFor != null && c.fadeOut > 0) {
      const end = c.when + c.playFor;
      gain.gain.setValueAtTime(c.volume, Math.max(c.when, end - c.fadeOut));
      gain.gain.linearRampToValueAtTime(0, end);
    }
    src.connect(gain).connect(ctx.destination);
    src.start(c.when, c.offset, c.playFor);
    used++;
  }
  return used ? ctx.startRendering() : null;
}

/** Sample counts that add up to `seconds` of silence, a second each (the last one shorter). */
export function silentChunks(seconds: number, sampleRate = 48000): number[] {
  let left = Math.max(1, Math.ceil(seconds * sampleRate));
  const out: number[] = [];
  while (left > 0) {
    const n = Math.min(left, sampleRate);
    out.push(n);
    left -= n;
  }
  return out;
}
