/**
 * The post folder's runner (.design/motion-postproduction.md): read `post.json`, probe the video and
 * its narration, validate the cues through core, write the captions, and run ffmpeg for the finished
 * video. It also writes the `timing.json` + starter `post.json` an export hands over.
 *
 * The pure decisions (what a cue means, what is wrong with it, how SRT / VTT / ASS look) live in
 * `@dc/core`'s `post.ts`; this file owns the filesystem and ffmpeg only.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  isPostRel,
  parsePost,
  resolvePost,
  serializeAss,
  serializeSrt,
  serializeVtt,
  starterPost,
  validatePost,
  type PostIssue,
  type PostJson,
  type PostPlan,
  type TimingJson,
} from '@dc/core';

export function ffmpegPath(): string {
  return process.env.DC_FFMPEG || 'ffmpeg';
}

let ffmpegChecked: Promise<boolean> | null = null;
/** `ffmpeg` on PATH (or DC_FFMPEG). Asked once. */
export function hasFfmpeg(): Promise<boolean> {
  ffmpegChecked ??= new Promise((ok) => execFile(ffmpegPath(), ['-version'], (err) => ok(!err)));
  return ffmpegChecked;
}

export function ffprobePath(): string {
  return process.env.DC_FFPROBE || 'ffprobe';
}

let ffprobeChecked: Promise<boolean> | null = null;
/** `ffprobe` on PATH (or DC_FFPROBE). Asked once. */
export function hasFfprobe(): Promise<boolean> {
  ffprobeChecked ??= new Promise((ok) => execFile(ffprobePath(), ['-version'], (err) => ok(!err)));
  return ffprobeChecked;
}

function run(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((ok) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const raw = (err as NodeJS.ErrnoException | null)?.code;
      const code = !err ? 0 : typeof raw === 'number' ? raw : 1;
      ok({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

export interface MediaProbe {
  duration: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

/** What ffprobe says about a file: duration, the first video frame's size, and whether it carries each stream. */
export async function probe(file: string): Promise<MediaProbe | null> {
  const r = await run(ffprobePath(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (r.code !== 0) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(r.stdout);
  } catch {
    return null;
  }
  const j = raw as Record<string, unknown>;
  const streams = Array.isArray(j.streams) ? (j.streams as Record<string, unknown>[]) : [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const format = (j.format ?? {}) as Record<string, unknown>;
  const duration = Number(format.duration) || Number(video?.duration) || Number(audio?.duration) || 0;
  return {
    duration,
    width: Number(video?.width) || 0,
    height: Number(video?.height) || 0,
    hasVideo: !!video,
    hasAudio: !!audio,
  };
}

/** A path inside the post folder, or null when it is absolute, `..` or a URL. */
export function safeJoin(dir: string, rel: string): string | null {
  if (!isPostRel(rel)) return null;
  const p = resolve(dir, rel);
  const r = relative(resolve(dir), p);
  return r && !r.startsWith('..') && !isAbsolute(r) ? p : null;
}

export interface PostCheck {
  dir: string;
  post: PostJson | null;
  timing?: TimingJson;
  plan?: PostPlan;
  issues: PostIssue[];
  video?: MediaProbe;
  /** Length of each narration file that was found, keyed by its path in the post folder. */
  audio: Record<string, number>;
}

function readTiming(text: string): TimingJson | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const video = raw.video as Record<string, unknown> | undefined;
    if (!video || !Array.isArray(raw.scenes)) return null;
    if (!Number.isFinite(Number(video.duration))) return null;
    return raw as unknown as TimingJson;
  } catch {
    return null;
  }
}

/** Everything the assemble step and `--check` need, without writing anything. */
export async function postCheck(input: string): Promise<PostCheck> {
  const dir = resolve(input);
  const issues: PostIssue[] = [];
  let text: string;
  try {
    text = await readFile(resolve(dir, 'post.json'), 'utf8');
  } catch {
    return { dir, post: null, issues: [{ level: 'error', code: 'noPost' }], audio: {} };
  }
  const parsed = parsePost(text);
  issues.push(...parsed.issues);
  if (!parsed.post) return { dir, post: null, issues, audio: {} };
  const post = parsed.post;

  let timing: TimingJson | undefined;
  if (post.timing) {
    const timingPath = safeJoin(dir, post.timing);
    if (!timingPath) issues.push({ level: 'error', code: 'badTiming' });
    else {
      try {
        const raw = await readFile(timingPath, 'utf8');
        const t = readTiming(raw);
        if (t) timing = t;
        else issues.push({ level: 'warning', code: 'badTiming' });
      } catch {
        issues.push({ level: 'warning', code: 'badTiming' });
      }
    }
  }

  let video: MediaProbe | undefined;
  const videoPath = safeJoin(dir, post.video);
  if (!videoPath || !existsSync(videoPath)) {
    issues.push({ level: 'error', code: 'videoMissing', field: 'video', params: { path: post.video } });
  } else if (!(await hasFfprobe())) {
    issues.push({ level: 'error', code: 'noFfprobe' });
  } else {
    const p = await probe(videoPath);
    if (!p || !p.hasVideo) issues.push({ level: 'error', code: 'noVideoStream', field: 'video', params: { path: post.video } });
    else video = p;
  }

  const audio: Record<string, number> = {};
  const ffprobe = await hasFfprobe();
  if (ffprobe) {
    const files = [...new Set(post.cues.map((c) => c.audio).filter((a): a is string => !!a))];
    await Promise.all(
      files.map(async (rel) => {
        const p = safeJoin(dir, rel);
        if (!p || !existsSync(p)) return;
        const measured = await probe(p);
        if (measured) audio[rel] = measured.duration;
      }),
    );
  }

  issues.push(
    ...validatePost(post, {
      ...(video ? { videoDuration: video.duration } : {}),
      ...(ffprobe ? { audioDurations: audio } : {}),
      ...(timing
        ? {
            scenes: Object.fromEntries(timing.scenes.map((s) => [s.id, { start: s.start, end: s.end }])),
            timingDuration: timing.video.duration,
          }
        : {}),
    }),
  );

  const plan = issues.some((i) => i.level === 'error') ? undefined : resolvePost(post, { ...(ffprobe ? { audioDurations: audio } : {}) });
  return { dir, post, ...(timing ? { timing } : {}), ...(plan ? { plan } : {}), issues, ...(video ? { video } : {}), audio };
}

export interface PostPlanResult {
  dir: string;
  issues: PostIssue[];
  plan?: PostPlan;
  video?: MediaProbe;
  timing?: TimingJson;
}

/** The check plus the resolved plan, for `--print-plan` and `--json`. */
export async function postPlan(input: string): Promise<PostPlanResult> {
  const c = await postCheck(input);
  return {
    dir: c.dir,
    issues: c.issues,
    ...(c.plan ? { plan: c.plan } : {}),
    ...(c.video ? { video: c.video } : {}),
    ...(c.timing ? { timing: c.timing } : {}),
  };
}

export class PostError extends Error {
  constructor(
    public issues: PostIssue[],
    message = 'post failed',
  ) {
    super(message);
  }
}

export interface AssembleOptions {
  /** An absolute output file; default is the post's `output.file` inside the folder. */
  out?: string;
  /** The ASS file, relative to the folder, when it differs from `captions/post.ass`. */
  assFile?: string;
  /** A fonts folder, relative to the folder, for libass. */
  fontsDir?: string;
}

export interface AssembleResult {
  file: string;
  sidecarFiles: string[];
  plan: PostPlan;
  video: MediaProbe;
}

const seconds = (n: number) => String(Math.max(0, Math.round(n * 1000) / 1000));

/**
 * ffmpeg arguments: the video, the existing audio lowered, every narration cue delayed to its start,
 * the mix trimmed to the video, and the captions burned or copied. When nothing about the sound
 * changes and there are no captions to burn, the video is copied untouched.
 */
export function assembleArgs(plan: PostPlan, video: MediaProbe, opts: AssembleOptions & { out: string }): string[] {
  const duration = Math.max(0.001, video.duration || 0);
  const narration = plan.cues.filter((c) => c.audio && c.resolvedDuration > 0);
  const changesAudio = narration.length > 0 || plan.existingGain !== 0 || plan.loudness !== undefined;
  if (!plan.burn && !changesAudio) {
    return ['-y', '-loglevel', 'error', '-i', plan.video, '-map', '0', '-c', 'copy', '-t', seconds(duration), opts.out];
  }
  const args = ['-y', '-loglevel', 'error', '-i', plan.video];
  const inputs = new Map<string, number>();
  for (const cue of narration) {
    if (cue.audio && !inputs.has(cue.audio)) {
      inputs.set(cue.audio, 1 + inputs.size);
      args.push('-i', cue.audio);
    }
  }
  const filters: string[] = [];
  if (plan.burn) {
    const ass = opts.assFile ?? 'captions/post.ass';
    const fonts = opts.fontsDir ? `:fontsdir=${opts.fontsDir}` : '';
    filters.push(`[0:v]subtitles=${ass}${fonts}[v]`);
    args.push('-map', '[v]');
  } else {
    args.push('-map', '0:v:0');
  }
  const labels: string[] = [];
  if (video.hasAudio) {
    filters.push(`[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${plan.existingGain}dB[bed]`);
    labels.push('[bed]');
  }
  let n = 0;
  for (const cue of narration) {
    const index = inputs.get(cue.audio!)!;
    const at = Math.max(0, Math.round(cue.start * 1000));
    const offset = Math.max(0, cue.offset ?? 0);
    filters.push(
      `[${index}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
        `atrim=start=${seconds(offset)}:duration=${seconds(cue.resolvedDuration)},asetpts=PTS-STARTPTS,` +
        `volume=${plan.narrateGain}dB,adelay=${at}|${at}[n${n}]`,
    );
    labels.push(`[n${n}]`);
    n++;
  }
  const norm = plan.loudness !== undefined ? `,loudnorm=I=${plan.loudness}:TP=-1.5:LRA=11` : '';
  if (!labels.length) {
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${seconds(duration)}${norm}[a]`);
  } else if (labels.length === 1) {
    filters.push(`${labels[0]}atrim=duration=${seconds(duration)},apad=whole_dur=${seconds(duration)}${norm}[a]`);
  } else {
    filters.push(
      `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest` +
        `,atrim=duration=${seconds(duration)},apad=whole_dur=${seconds(duration)},asetpts=PTS-STARTPTS${norm}[a]`,
    );
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[a]');
  if (plan.burn) args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p');
  else args.push('-c:v', 'copy');
  args.push('-c:a', 'aac', '-b:a', '192k', '-t', seconds(duration), '-movflags', '+faststart', opts.out);
  return args;
}

/** Write the timing map and, only when there is none yet, a starter `post.json`. */
export async function writePostManifest(dir: string, timing: TimingJson, opts: { stem?: string } = {}): Promise<{ timing: string; post: string; starter: boolean }> {
  await mkdir(dir, { recursive: true });
  const timingFile = resolve(dir, 'timing.json');
  await writeFile(timingFile, JSON.stringify(timing, null, 2) + '\n');
  const postFile = resolve(dir, 'post.json');
  const starter = !existsSync(postFile);
  if (starter) await writeFile(postFile, JSON.stringify(starterPost(timing, opts), null, 2) + '\n');
  return { timing: timingFile, post: postFile, starter };
}

/** Check, write the captions, run ffmpeg, and probe what came out. */
export async function postAssemble(input: string, opts: AssembleOptions = {}): Promise<AssembleResult> {
  const check = await postCheck(input);
  if (check.issues.some((i) => i.level === 'error') || !check.plan || !check.video) {
    throw new PostError(check.issues);
  }
  if (!(await hasFfmpeg())) throw new PostError([{ level: 'error', code: 'noFfmpeg' }]);
  const plan = check.plan;
  const video = check.video;
  const out = opts.out ?? resolve(check.dir, plan.output);
  await mkdir(dirname(out), { recursive: true });
  const base = out.replace(/\.[^./\\]+$/, '');
  const sidecarFiles: string[] = [];
  if (plan.sidecar.includes('srt')) {
    const file = `${base}.srt`;
    await writeFile(file, serializeSrt(plan));
    sidecarFiles.push(file);
  }
  if (plan.sidecar.includes('vtt')) {
    const file = `${base}.vtt`;
    await writeFile(file, serializeVtt(plan));
    sidecarFiles.push(file);
  }
  let assFile: string | undefined;
  let fontsDir: string | undefined;
  if (plan.burn) {
    const captions = resolve(check.dir, 'captions');
    await mkdir(captions, { recursive: true });
    assFile = 'captions/post.ass';
    await writeFile(resolve(check.dir, assFile), serializeAss(plan, { width: video.width || 1920, height: video.height || 1080 }));
    if (existsSync(resolve(check.dir, 'fonts'))) fontsDir = 'fonts';
  }
  const args = assembleArgs(plan, video, { out, ...(assFile ? { assFile } : {}), ...(fontsDir ? { fontsDir } : {}) });
  const r = await run(ffmpegPath(), args, { cwd: check.dir });
  if (r.code !== 0) {
    throw new PostError([{ level: 'error', code: 'ffmpeg', params: { detail: (r.stderr || 'ffmpeg exited non-zero').slice(-1200) } }], r.stderr);
  }
  const produced = await probe(out);
  if (!produced || !produced.hasVideo) throw new PostError([{ level: 'error', code: 'noVideoStream', field: 'output', params: { path: out } }]);
  return { file: out, sidecarFiles, plan, video: produced };
}
