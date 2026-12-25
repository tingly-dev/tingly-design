/**
 * Which moments of a motion piece to look at (`motion_look`, `.design/motion-look.md`): the agent's
 * picture of its own work is one contact sheet of a few frames, and this chooses the frames. Pure:
 * the same piece model the outline reads, times in the finished video's milliseconds (what the
 * player's `seek` takes), each with a short label saying why it was chosen. Drawing them is the
 * server's, with the machine's Chrome.
 */
import { sceneGridOf } from './beatGrid';
import { buildMotionModel } from './motionModel';
import { parseMotion, sceneFile, speedOf } from './motion';

export interface LookFrame {
  /** Finished-video ms */
  t: number;
  label: string;
}

export interface LookOptions {
  /** Exactly these moments (video ms) */
  at?: number[];
  /** Every N ms of the video */
  every?: number;
  /** What to pick when neither is given: the beats (named beats and the music's bars), the scenes (each one's middle), or evenly spread. Default: beats if there are any, else scenes. */
  by?: 'beats' | 'scenes' | 'even';
  /** The most frames on the sheet (default 12) */
  max?: number;
  format?: string;
}

export const LOOK_MAX = 24;

const spread = (list: LookFrame[], max: number): LookFrame[] => {
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.round((i * (list.length - 1)) / (max - 1))]);
};

export function lookFrames(files: Record<string, string | undefined>, o: LookOptions = {}): { frames: LookFrame[]; duration: number } {
  const motion = parseMotion(files['motion.json']);
  const sources: Record<string, string | undefined> = {};
  for (const id of motion.order) sources[id] = files[sceneFile(id)];
  const model = buildMotionModel(motion, sources, o.format);
  const rate = speedOf(motion.speed);
  const duration = model.duration / rate;
  const max = Math.max(1, Math.min(LOOK_MAX, Math.round(o.max ?? 12)));
  const clamp = (t: number) => Math.max(0, Math.min(Math.round(t), Math.max(0, Math.round(duration) - 1)));
  const sec = (t: number) => `${(t / 1000).toFixed(2).replace(/\.?0+$/, '')}s`;
  if (o.at?.length) return { frames: o.at.slice(0, LOOK_MAX).map((t) => ({ t: clamp(t), label: sec(clamp(t)) })), duration };
  if (o.every && o.every > 0) {
    const out: LookFrame[] = [];
    for (let t = 0; t < duration && out.length < LOOK_MAX; t += o.every) out.push({ t: clamp(t), label: sec(clamp(t)) });
    return { frames: out, duration };
  }
  const scenes = (): LookFrame[] => model.scenes.map((s) => ({ t: clamp((s.start + s.duration / 2) / rate), label: `${s.id} ${sec(clamp((s.start + s.duration / 2) / rate))}` }));
  const beats = (): LookFrame[] => {
    const out: LookFrame[] = [];
    for (const s of model.scenes) for (const b of s.beats ?? []) out.push({ t: clamp((s.start + b.at) / rate), label: `${s.id}.${b.name}` });
    const motionGrid = motion.grid;
    if (motionGrid) {
      // a bar line of the music at most once every 1.5 s, so a long piece does not fill the sheet with bars
      let last = -1e9;
      model.scenes.forEach((s) => {
        const g = sceneGridOf(motionGrid, s.start, rate)!;
        g.downbeats.forEach((d, i) => {
          if (d < 0 || d > s.duration) return;
          const t = clamp((s.start + d) / rate);
          if (t - last < 1500) return;
          last = t;
          out.push({ t, label: `bar ${i + 1}` });
        });
      });
    }
    return out.sort((a, b) => a.t - b.t);
  };
  let list: LookFrame[];
  if (o.by === 'even') list = [];
  else if (o.by === 'scenes') list = scenes();
  else {
    list = beats();
    if (!list.length && o.by !== 'beats') list = scenes();
  }
  if (!list.length) list = Array.from({ length: max }, (_, i) => ({ t: clamp((duration * (i + 0.5)) / max), label: sec(clamp((duration * (i + 0.5)) / max)) }));
  return { frames: spread(list, max), duration };
}
