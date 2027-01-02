/**
 * Turns a score's notes into sound, offline and the same on every run (`.design/music-score.md`).
 *
 * The notes come from core's `expandScore` (plain data, so this file needs no core); the sound comes
 * from SpessaSynth (Apache-2.0), a SoundFont synthesizer in plain JavaScript that needs no Web Audio,
 * so the editor's preview, the browser export and the server's ffmpeg export render the same
 * samples. The bank is `score-bank.sf3` in `packages/score-bank` (left out of the bundle unless built with `--with-score-bank`), a cut of MuseScore General (MIT), handed in as bytes
 * so each host fetches or reads it its own way. The piano is a second, smaller bank (`score-piano.sf3` in the same package) that a host hands in only for a score that plays it. A new synthesizer or bank is a new `synth` version
 * of the score format, never a silent change to the old one.
 */
import { AudioFiles, SoundBankLoader, SpessaSynthProcessor } from 'spessasynth_core';

/** The part of core's `ScoreExpanded` the renderer reads. */
export interface ScoreRenderInput {
  duration: number;
  parts: { program: number; drums: boolean; vol: number; pan: number }[];
  /** Seconds; `note` is a MIDI note (a General MIDI percussion key for a drum part); `vel` 0–1. */
  events: { at: number; dur: number; part: number; note: number; vel: number }[];
  /** Seconds; a controller change on a pitched part (11 expression, 74 filter brightness). */
  controls?: { at: number; part: number; cc: number; value: number }[];
  master: { volume: number; fadeOut: number; reverb: number };
}

/** Sound packs beyond the main bank, loaded only for a score that plays them (`score-<pack>.sf3`). */
export const SCORE_PACKS = ['piano'] as const;
export type ScorePack = (typeof SCORE_PACKS)[number];

/** The packs a score needs: the piano pack for any pitched part on General MIDI program 0. */
export function scorePacksOf(x: Pick<ScoreRenderInput, 'parts'>): ScorePack[] {
  return x.parts.some((p) => !p.drums && p.program === 0) ? ['piano'] : [];
}

export interface RenderedScore {
  sampleRate: number;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
}

/** The channel a drum kit plays on (General MIDI's tenth). */
const DRUM_CHANNEL = 9;
const BLOCK = 128;

/** Below 0.9 the sample is left alone; above it the peak is bent toward 1 instead of cut flat. */
function limit(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.9) return x;
  const y = 0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1);
  return x < 0 ? -y : y;
}

/** Channel for part `i`: drums on 9, the others in order on the remaining channels. */
function channelsOf(parts: ScoreRenderInput['parts']): number[] {
  let next = 0;
  return parts.map((p) => {
    if (p.drums) return DRUM_CHANNEL;
    const ch = next === DRUM_CHANNEL ? ++next : next;
    next = ch + 1;
    return ch;
  });
}

/**
 * The score as stereo samples, exactly `duration` seconds long. A new synthesizer is made for every
 * render, because one that has played keeps its reverb and voices and would sound a little different.
 */
export async function renderScore(x: ScoreRenderInput, bank: ArrayBuffer, opts: { sampleRate?: number; packs?: Partial<Record<ScorePack, ArrayBuffer>> } = {}): Promise<RenderedScore> {
  const sampleRate = opts.sampleRate ?? 44100;
  const total = Math.max(1, Math.round(x.duration * sampleRate));
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const synth = new SpessaSynthProcessor(sampleRate);
  synth.setSystemParameter('eventsEnabled', false);
  synth.setSystemParameter('autoAllocateVoices', true);
  synth.setSystemParameter('reverbGain', Math.max(0, x.master.reverb) * 5);
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(bank), 'score');
  for (const pack of scorePacksOf(x)) {
    const bytes = opts.packs?.[pack];
    if (!bytes) throw new Error(`the ${pack} sound pack is needed and was not given`);
    synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(bytes), pack);
  }
  await synth.ready;

  const channel = channelsOf(x.parts);
  x.parts.forEach((p, i) => {
    const ch = channel[i];
    if (p.drums) synth.programChange(ch, p.program);
    else synth.programChange(ch, p.program);
    // a drum channel is shared by every drum part, so a part's volume goes into its velocities instead
    synth.controllerChange(ch, 7, p.drums ? 127 : Math.round(Math.min(1, Math.max(0, p.vol)) * 127));
    synth.controllerChange(ch, 10, Math.round(64 + Math.min(1, Math.max(-1, p.pan)) * 63));
  });

  // notes as (sample, off first, channel, note, velocity): a note that ends where the next starts is released first
  const queue: { at: number; on: boolean; ch: number; note: number; vel: number; cc?: number }[] = [];
  for (const c of x.controls ?? []) {
    const part = x.parts[c.part];
    if (!part || part.drums) continue;
    const at = Math.round(c.at * sampleRate);
    if (at < total) queue.push({ at, on: false, ch: channel[c.part], note: 0, vel: Math.min(127, Math.max(0, Math.round(c.value))), cc: c.cc });
  }
  for (const e of x.events) {
    const part = x.parts[e.part];
    if (!part) continue;
    const at = Math.round(e.at * sampleRate);
    const end = Math.min(total, Math.max(at + 1, Math.round((e.at + e.dur) * sampleRate)));
    if (at >= total) continue;
    const vel = Math.min(127, Math.max(1, Math.round(e.vel * (part.drums ? part.vol : 1) * 127)));
    queue.push({ at, on: true, ch: channel[e.part], note: e.note, vel }, { at: end, on: false, ch: channel[e.part], note: e.note, vel: 0 });
  }
  queue.sort((a, b) => a.at - b.at || Number(b.cc != null) - Number(a.cc != null) || Number(a.on) - Number(b.on));

  let k = 0;
  for (let i = 0; i < total; ) {
    const end = Math.min(total, i + BLOCK);
    while (k < queue.length && queue[k].at < end) {
      const q = queue[k++];
      if (q.cc != null) synth.controllerChange(q.ch, q.cc as Parameters<typeof synth.controllerChange>[1], q.vel);
      else if (q.on) synth.noteOn(q.ch, q.note, q.vel);
      else synth.noteOff(q.ch, q.note);
    }
    synth.process(left, right, i, end - i);
    i = end;
  }

  // master volume, the fade at the end (a short one always, so a held note never clicks) and a soft ceiling
  const volume = Math.min(1, Math.max(0, x.master.volume));
  const fade = Math.min(total, Math.max(Math.round(0.02 * sampleRate), Math.round(x.master.fadeOut * sampleRate)));
  for (let i = 0; i < total; i++) {
    const g = volume * (i >= total - fade ? (total - i) / fade : 1);
    left[i] = limit(left[i] * g);
    right[i] = limit(right[i] * g);
  }
  return { sampleRate, left, right };
}

/** A 16-bit stereo WAV file of rendered samples. */
export function scoreToWav(r: RenderedScore): ArrayBuffer {
  return AudioFiles.writeWAV([r.left, r.right], r.sampleRate);
}
