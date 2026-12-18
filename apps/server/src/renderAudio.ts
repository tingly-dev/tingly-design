/**
 * The ffmpeg audio graph for a motion piece: one input per planned clip,
 * trimmed, faded, at its volume and placed at its time, mixed into one track
 * as long as the video. Pure strings, so the arguments can be checked without
 * Chrome or ffmpeg (`.design/motion-audio.md`).
 */
import type { AudioPlanClip } from '@dc/export/audio';

const secs = (v: number) => v.toFixed(6);

/**
 * Filter lines for a plan made by `audioPlan`: `[1:a]…[a0]` per clip (input 0
 * is the video frames), then `[a0][a1]…amix…[a]`. Empty when there is no sound.
 */
export function audioFilters(plan: AudioPlanClip[], seconds: number): string[] {
  const out: string[] = [];
  plan.forEach((x, i) => {
    const trim = `atrim=start=${secs(x.offset)}${x.playFor != null ? `:duration=${secs(x.playFor)}` : ''}`;
    const fadeIn = x.fadeIn > 0 ? `,afade=t=in:st=0:d=${secs(x.fadeIn)}` : '';
    const fadeOut = x.playFor != null && x.fadeOut > 0 ? `,afade=t=out:st=${secs(x.playFor - x.fadeOut)}:d=${secs(x.fadeOut)}` : '';
    // samples, not milliseconds: a start never rounds to half a frame
    const delay = x.when > 0 ? `,adelay=${Math.round(x.when * 48000)}S:all=1` : '';
    out.push(`[${i + 1}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,${trim},asetpts=PTS-STARTPTS${fadeIn}${fadeOut},volume=${secs(x.volume)}${delay}[a${i}]`);
  });
  if (plan.length) {
    // amix drops the silence adelay puts before the first clip (ffmpeg 8), so the track would start late and end
    // with the last clip: fill it from 0 and pad it to the video's length, so the sound track is the whole video
    out.push(`${plan.map((_, i) => `[a${i}]`).join('')}amix=inputs=${plan.length}:normalize=0:duration=longest,aresample=48000:async=1:first_pts=0,apad=whole_dur=${secs(seconds)},atrim=0:${secs(seconds)}[a]`);
  }
  return out;
}
