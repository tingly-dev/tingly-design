/**
 * What the motion exporter needs from outside its sandboxed frame, which has no
 * network: the project's fonts as inline CSS, and its audio files' bytes.
 */
import type { AudioFileClip } from '@dc/export';
import type { MotionJson } from '@dc/core';
import { frameFonts } from './motionImage';
import { isScorePath, scoreWav } from './scoreAudio';

export async function exportInputs(motion: MotionJson, scenes: Record<string, string>, base: string, scores: Record<string, string> = {}): Promise<{ fontCss: string; audio: AudioFileClip[] }> {
  const audio: AudioFileClip[] = [];
  for (const a of motion.audio) {
    if (isScorePath(a.src)) {
      // a score is not a file the server serves: its notes are drawn here into a sound the exporter decodes like any other
      const wav = scores[a.src] !== undefined ? await scoreWav(scores[a.src]).catch(() => null) : null;
      if (wav) audio.push({ ...a, src: a.src, data: wav });
      continue;
    }
    if (!/^[A-Za-z0-9_./-]+$/.test(a.src) || a.src.includes('..')) continue;
    try {
      // base carries the asset revision as a query; resolving keeps `?v=…` in front of the path
      const r = await fetch(new URL(a.src, base).href);
      if (r.ok) audio.push({ ...a, src: a.src, data: await r.arrayBuffer() });
    } catch {
      /* a missing file leaves the video without it; the checker reports missing audio */
    }
  }
  return { fontCss: await frameFonts(motion, scenes, base), audio };
}

/** Scenes the server's Chrome draws better when the machine has it: a video layer is not seeked in the browser, and an embed is drawn there from the picture its frame hands over (.design/export.md). */
export function exactScenes(scenes: Record<string, string>): string[] {
  return Object.entries(scenes)
    .filter(([, src]) => /<x-embed\b|<video\b/i.test(src))
    .map(([id]) => id);
}
