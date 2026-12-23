/**
 * The editor's preview of a motion piece's sound: the same plan the exporter
 * uses, scheduled on a live AudioContext so play, pause, scrub and the stage's
 * clock stay together (`.design/motion-audio.md`). Decoded buffers are cached
 * for the open piece; a file that cannot be read is reported as missing.
 */
import { useEffect, useRef, useState } from 'react';
import { audioPlan } from '@dc/export';
import type { MotionAudio } from '@dc/core';
import { drawScore, isScorePath } from './scoreAudio';

export interface AudioPreview {
  /** Play the piece's sound from `fromMs` (finished-video milliseconds), in step with the stage. */
  play: (fromMs: number) => void;
  pause: () => void;
  /** Correct the sound if the stage has drifted away from it (called as the stage reports its time). */
  check: (ms: number) => void;
  /** Files `motion.json` names that could not be read. */
  missing: Set<string>;
  /** The decoded length of each file, for the lane's clip widths. */
  durations: Map<string, number>;
}

/** `scores`: the text of each score file the piece may name, by path (empty while scores are off). */
export function useAudioPreview(o: { clips: MotionAudio[]; base: string; muted: boolean; scores?: Record<string, string> }): AudioPreview {
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [durations, setDurations] = useState<Map<string, number>>(new Map());
  const ctx = useRef<AudioContext | null>(null);
  const master = useRef<GainNode | null>(null);
  const buffers = useRef(new Map<string, AudioBuffer>());
  const loading = useRef(new Map<string, Promise<AudioBuffer | null>>());
  const sources = useRef<AudioBufferSourceNode[]>([]);
  /** where the sound's clock was last put: the context time and the piece time it stands for */
  const clock = useRef<{ at: number; from: number } | null>(null);
  const checked = useRef(0);
  const clips = useRef(o.clips);
  const base = useRef(o.base);
  const muted = useRef(o.muted);
  const scores = useRef(o.scores ?? {});
  scores.current = o.scores ?? {};
  clips.current = o.clips;
  base.current = o.base;
  muted.current = o.muted;

  const ensure = (): AudioContext | null => {
    if (ctx.current) return ctx.current;
    try {
      const c = new AudioContext({ latencyHint: 'interactive' });
      const g = c.createGain();
      g.gain.value = muted.current ? 0 : 1;
      g.connect(c.destination);
      ctx.current = c;
      master.current = g;
      return c;
    } catch {
      return null;
    }
  };

  const stop = () => {
    for (const s of sources.current) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    sources.current = [];
    clock.current = null;
  };

  /** a score's buffer is kept under its text, so an edit to the score is heard at once */
  const keyOf = (src: string) => (isScorePath(src) && scores.current[src] !== undefined ? `${src}\n${scores.current[src]}` : src);
  const load = (src: string): Promise<AudioBuffer | null> => {
    const k = keyOf(src);
    const have = buffers.current.get(k);
    if (have) return Promise.resolve(have);
    const pending = loading.current.get(k);
    if (pending) return pending;
    const p = (async () => {
      const c = ensure();
      if (!c) return null;
      try {
        let buffer: AudioBuffer;
        if (isScorePath(src)) {
          const sound = scores.current[src] !== undefined ? await drawScore(scores.current[src]) : null;
          if (!sound) throw new Error('score');
          buffer = c.createBuffer(2, sound.left.length, sound.sampleRate);
          buffer.copyToChannel(sound.left, 0);
          buffer.copyToChannel(sound.right, 1);
        } else {
          const r = await fetch(new URL(src, base.current).href);
          if (!r.ok) throw new Error(String(r.status));
          buffer = await c.decodeAudioData(await r.arrayBuffer());
        }
        buffers.current.set(k, buffer);
        setDurations((d) => new Map(d).set(src, buffer.duration));
        setMissing((m) => (m.has(src) ? new Set([...m].filter((x) => x !== src)) : m));
        return buffer;
      } catch {
        setMissing((m) => new Set(m).add(src));
        return null;
      } finally {
        loading.current.delete(k);
      }
    })();
    loading.current.set(k, p);
    return p;
  };

  // read every file the piece names as soon as it opens (after the first render, so the page is not blocked)
  const key = JSON.stringify(o.clips.map((c) => [c.src, c.muted ?? false, isScorePath(c.src) ? o.scores?.[c.src] : 0]));
  useEffect(() => {
    for (const c of clips.current) if (c.src && c.muted !== true) void load(c.src);
    // a clip removed while it plays stops with the edit
    if (clock.current) stop();
  }, [key, o.base]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!master.current || !ctx.current) return;
    const now = ctx.current.currentTime;
    master.current.gain.setTargetAtTime(o.muted ? 0 : 1, now, 0.01);
  }, [o.muted]);

  useEffect(
    () => () => {
      stop();
      void ctx.current?.close().catch(() => undefined);
      ctx.current = null;
      master.current = null;
    },
    [],
  );

  const play = (fromMs: number) => {
    const c = ensure();
    if (!c) return;
    void c.resume().catch(() => undefined);
    stop();
    const from = Math.max(0, fromMs) / 1000;
    const plan = audioPlan(clips.current, { from });
    const lead = 0.03;
    const at = c.currentTime + lead;
    for (const p of plan) {
      const buffer = buffers.current.get(keyOf(p.src));
      if (!buffer) {
        void load(p.src);
        continue;
      }
      const src = c.createBufferSource();
      src.buffer = buffer;
      const gain = c.createGain();
      gain.gain.value = 0;
      const t0 = at + p.when;
      gain.gain.setValueAtTime(p.initialGain, t0);
      if (p.fadeIn > 0) gain.gain.linearRampToValueAtTime(p.volume, t0 + p.fadeIn);
      else gain.gain.setValueAtTime(p.volume, t0);
      if (p.playFor != null && p.fadeOut > 0) {
        const end = t0 + p.playFor;
        gain.gain.setValueAtTime(p.volume, Math.max(t0, end - p.fadeOut));
        gain.gain.linearRampToValueAtTime(0, end);
      }
      src.connect(gain).connect(master.current!);
      src.start(t0, p.offset, p.playFor);
      sources.current.push(src);
    }
    clock.current = { at: c.currentTime + lead, from };
    checked.current = performance.now();
  };

  const pause = () => stop();

  const check = (ms: number) => {
    if (!clock.current || !ctx.current) return;
    const now = performance.now();
    if (now - checked.current < 250) return;
    checked.current = now;
    const expected = clock.current.from + (ctx.current.currentTime - clock.current.at);
    if (Math.abs(expected - ms / 1000) > 0.08) play(ms);
  };

  return { play, pause, check, missing, durations };
}
