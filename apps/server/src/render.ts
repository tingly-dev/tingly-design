/**
 * The exact renderer: the Chrome or Edge already on the machine draws every
 * frame of a motion piece and ffmpeg encodes them. It draws what the browser
 * export cannot (an embed, a video layer, a canvas effect), so the editor
 * sends a piece here when it holds one. No Playwright and no download: Chrome is
 * driven over its own debugging pipe. See .design/export.md.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CONTENT_FILE, boardFilesFor, faceMarkup, isAudioPath, parseBeats, parseDc, parseMotion, parseScroll, parseTime, planScene, posterHtml, posterTimes, sceneElements, sceneFile, scrollDurationMs, scrollPlayerPage, scrollSpan, type ScrollFormat, type VectorCapture } from '@dc/core';
import { audioPlan } from '@dc/export/audio';
import { Clock, type ExportReport } from '@dc/export/timing';
import { findChrome, launchBrowser } from './chrome';
import { makeTempDir } from './chromeTemp';
import { CONFIG } from './config';
import { logInfo } from './log';
import { audioFilters } from './renderAudio';
import { experimentalOn } from './experimental';
import { isScoreRender, withRenderedScores } from './scoreRender';

export interface RenderCapabilities {
  chrome: boolean;
  ffmpeg: boolean;
}

let ffmpegChecked: Promise<boolean> | null = null;
/** ffmpeg on PATH (or `tools.ffmpeg`). Asked once. */
export function ffmpegPath(): string {
  return CONFIG.tools.ffmpeg || 'ffmpeg';
}
function hasFfmpeg(): Promise<boolean> {
  ffmpegChecked ??= new Promise((ok) => execFile(ffmpegPath(), ['-version'], (err) => ok(!err)));
  return ffmpegChecked;
}

export async function renderCapabilities(): Promise<RenderCapabilities> {
  return { chrome: findChrome() !== null, ffmpeg: await hasFfmpeg() };
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', ttc: 'font/collection' };

/** The page is drawn from a string, so files a scene points at (uploads/…) go in as data: URLs. */
function inlineFiles(html: string, dir: string): string {
  const data = (u: string) => {
    if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u)) return null;
    const p = resolve(dir, u.replace(/^\.?\//, ''));
    const type = MIME[p.split('.').pop()!.toLowerCase()];
    if (!type || !p.startsWith(dir + '/') || !existsSync(p)) return null;
    return `data:${type};base64,${readFileSync(p).toString('base64')}`;
  };
  return html
    .replace(/\b(src|poster|href)="([^"]+)"/g, (m, a, u) => {
      const d = data(u);
      return d ? `${a}="${d}"` : m;
    })
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
      const d = data(u);
      return d ? `url(${q}${d}${q})` : m;
    });
}

export interface RenderOptions {
  /** The project's folder. */
  dir: string;
  /** The built sandbox's motion.js. */
  runtime: string;
  format?: string;
  speed?: number;
  /**
   * The file to make: an MP4 (the default), a GIF (no sound, a 256-colour palette made for the
   * whole loop), a WebM with an alpha channel (VP9: the piece's background left out, so
   * whatever no scene paints is see-through, for an overlay in an editing app), or a PNG
   * of the cover (the frame at `from` when the piece names no cover).
   */
  container?: 'mp4' | 'gif' | 'webm' | 'png';
  /** Where the file goes; the project's renders/ folder when left out. */
  out?: string;
  /**
   * Also write the cover as `<project>-<format>-cover.png` beside the video, embed it in an MP4
   * as its cover art. The editor's export leaves this off (it asks for the picture itself).
   */
  cover?: boolean;
  /** With `cover`: also make the cover the video's first frame, for apps that thumbnail frame 0. motion.json's `coverFirstFrame` when left out; off without it. */
  coverFirst?: boolean;
  /** The file's frame size, same aspect ratio as the piece; the piece's own when left out. */
  width?: number;
  height?: number;
  /** Draw each frame at this many device pixels per pixel (1–4) and let ffmpeg bring it down to the file's size: sharper type, slower. */
  scale?: number;
  /** Frames per second of the file; the piece's own when left out. */
  fps?: number;
  /** MP4 only: encoder effort, `high` by default. */
  quality?: 'low' | 'medium' | 'high';
  /** Only this stretch of the piece, in milliseconds on its timeline (after speed); the sound is cut to the stretch. */
  from?: number;
  to?: number;
  signal?: AbortSignal;
  onProgress?(done: number, total: number): void;
}

export interface RenderResult {
  file: string;
  /** The cover PNG, when one was asked for and the piece has one. */
  coverFile?: string;
  report: ExportReport;
}

export class RenderError extends Error {
  constructor(public code: 'no-renderer' | 'no-format' | 'aborted' | 'failed', message = '') {
    super(message || code);
  }
}

const CRF = { low: 28, medium: 23, high: 18 } as const;
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

interface Encode {
  fps: number;
  seconds: number;
  container: 'mp4' | 'gif' | 'webm';
  /** File size when it differs from the page's. */
  size?: [number, number];
  quality: keyof typeof CRF;
  /** Mix the project's audio in (MP4 and WebM). */
  sound: boolean;
  /** Where the stretch starts on the piece's timeline in milliseconds; the sound is cut to match. */
  from?: number;
}

/** ffmpeg arguments: PNG frames on stdin, the project's audio mixed in, H.264 or a GIF out. */
function encodeArgs(motion: ReturnType<typeof parseMotion>, dir: string, e: Encode, file: string): string[] {
  const a = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(e.fps), '-i', '-'];
  const scale = e.size ? `scale=${e.size[0]}:${e.size[1]}:flags=lanczos,` : '';
  if (e.container === 'gif') {
    // one palette for the whole loop (stats from the changed pixels), then dithered with it: far less banding than ffmpeg's default palette
    a.push('-filter_complex', `[0:v]${scale}split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[v]`, '-map', '[v]', '-loop', '0', '-t', e.seconds.toFixed(3), '-f', 'gif', file);
    return a;
  }
  const specs = e.sound
    ? motion.audio.filter((x) => (isAudioPath(x.src) || isScoreRender(x.src)) && existsSync(join(dir, x.src)))
    : [];
  const fromS = (e.from ?? 0) / 1000;
  const plan = audioPlan(specs, { from: fromS, to: fromS + e.seconds });
  for (const x of plan) a.push('-i', join(dir, x.src));
  if (e.container === 'webm') {
    // VP9 keeps the alpha the screenshots carry (yuva420p); alt-ref frames would drop it
    const filters = [`[0:v]${scale}format=yuva420p[v]`, ...audioFilters(plan, e.seconds)];
    a.push('-filter_complex', filters.join(';'), '-map', '[v]');
    if (plan.length) a.push('-map', '[a]', '-c:a', 'libopus', '-b:a', '160k');
    a.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', String(CRF[e.quality] + 12), '-row-mt', '1', '-r', String(e.fps), '-t', e.seconds.toFixed(3), '-f', 'webm', file);
    return a;
  }
  if (!plan.length) a.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  const filters = [`[0:v]${scale}format=yuv420p[v]`];
  filters.push(...audioFilters(plan, e.seconds));
  a.push('-filter_complex', filters.join(';'), '-map', '[v]');
  // a piece without sound still gets a silent track: some platforms refuse a video with no audio stream
  if (plan.length) a.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k');
  else a.push('-map', '1:a', '-c:a', 'aac', '-b:a', '128k');
  a.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(CRF[e.quality]), '-r', String(e.fps), '-t', e.seconds.toFixed(3), '-movflags', '+faststart', file);
  return a;
}

function attachCover(video: string, png: string, file: string): Promise<void> {
  return new Promise((ok, fail) =>
    execFile(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', video, '-i', png, '-map', '0', '-map', '1', '-c', 'copy', '-c:v:1', 'png', '-disposition:v:1', 'attached_pic', file], (err, _out, stderr) =>
      err ? fail(new RenderError('failed', `ffmpeg (cover art): ${stderr || err.message}`)) : ok(),
    ),
  );
}

/** What a page needs to play a piece: its scenes and the artboards they embed with their files inlined, the cover, the runtime. */
function loadPiece(dir: string, runtimeJs: string, withCover: boolean) {
  const motion = parseMotion(readFileSync(join(dir, 'motion.json'), 'utf8'));
  const scenes = Object.fromEntries(motion.order.filter((id) => existsSync(join(dir, sceneFile(id)))).map((id) => [id, inlineFiles(readFileSync(join(dir, sceneFile(id)), 'utf8'), dir)]));
  const cover = withCover ? motion.cover : undefined;
  const coverScene = cover && 'scene' in cover && existsSync(join(dir, sceneFile(cover.scene))) ? cover.scene : null;
  const coverHtml = coverScene ? inlineFiles(readFileSync(join(dir, sceneFile(coverScene)), 'utf8'), dir) : null;
  const raw = (f: string) => {
    const p = resolve(dir, f);
    return p.startsWith(resolve(dir) + '/') && existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  };
  // artboards the scenes embed (imported from a canvas), drawn by the artboard runtime written into the page (.design/import-from-project.md)
  const files = Object.fromEntries(Object.entries(boardFilesFor([...Object.values(scenes), ...(coverHtml ? [coverHtml] : [])], raw)).map(([f, src]) => [f, inlineFiles(src, dir)]));
  const boardJs = join(dirname(runtimeJs), 'runtime.js');
  const boardRuntime = Object.keys(files).length && existsSync(boardJs) ? { inline: readFileSync(boardJs, 'utf8') } : undefined;
  // an adopted piece's words, which the scenes name by key (.design/content-i18n.md §13)
  const content = raw(CONTENT_FILE);
  if (content !== undefined) files[CONTENT_FILE] = content;
  const runtime = readFileSync(runtimeJs, 'utf8').replace(/<\/script/gi, '<\\/script');
  return { motion, scenes, files, boardRuntime, cover, coverScene, coverHtml, runtime };
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

/** Render one format of a motion piece to `renders/<project>-<format>.mp4` (or `.gif`); resolves to the file's path and where the time went. */
export async function renderMotion(o: RenderOptions): Promise<RenderResult> {
  const clock = new Clock();
  const chrome = findChrome();
  // a cover PNG is one screenshot: Chrome alone draws it
  if (!chrome || (o.container !== 'png' && !(await hasFfmpeg()))) throw new RenderError('no-renderer');
  const piece = loadPiece(o.dir, o.runtime, !!(o.cover || o.container === 'png'));
  // a soundtrack score is drawn into a WAV first (only while scores are switched on; otherwise its clip is not sound)
  if (experimentalOn.score() && o.container !== 'png' && o.container !== 'gif') piece.motion = await withRenderedScores(piece.motion, o.dir);
  const { motion, scenes, files, boardRuntime, cover, coverScene, coverHtml, runtime } = piece;
  const format = o.format && motion.formats[o.format] ? o.format : Object.keys(motion.formats)[0];
  if (!format) throw new RenderError('no-format');
  const [w, h] = motion.formats[format].size;
  const scale = Math.max(1, Math.min(4, Math.round(o.scale ?? 1)));
  const tmp = makeTempDir('render');
  const page = join(tmp, 'page.html');
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><div id="cover" style="position:absolute;left:0;top:0"></div><script>${runtime}</script></body></html>`);
  const out = o.out ? resolve(o.out) : join(o.dir, 'renders');
  mkdirSync(out, { recursive: true });
  const ext = o.container ?? 'mp4';
  const stem = `${basename(o.dir)}-${format}`;
  const file = join(out, ext === 'png' ? `${stem}-cover.png` : `${stem}.${ext}`);
  const partial = file.replace(new RegExp(`\\.${ext}$`), `.part.${ext}`);
  const artFile = join(out, `${stem}.art.mp4`);

  let ffmpeg: ChildProcess | null = null;
  const run = launchBrowser({ chrome, tmp, signal: o.signal, onStop: () => ffmpeg?.kill('SIGKILL') });
  let ffmpegErr = '';
  try {
    if (o.signal?.aborted) throw new RenderError('aborted');
    const launched = performance.now();
    const { send: s } = await run.page();
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false });
    // a see-through WebM: the page draws on nothing, so a screenshot keeps the alpha
    if (o.container === 'webm') await s('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await s('Page.navigate', { url: `file://${page}` });
    const evalIn = async <T = any>(expression: string): Promise<T> => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await evalIn('new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r))');
    const info = await evalIn<{ duration: number; fps: number; speed: number }>(
      `(async()=>{window.__stage=await window.dcMotion.mount({motion:${json(motion)},scenes:${json(scenes)},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(format)},speed:${o.speed ? Number(o.speed) : 'undefined'},root:document.getElementById('root')});return{duration:window.__stage.duration,fps:window.__stage.fps,speed:window.__stage.speed}})()`,
    );
    // the piece's own background (black unless motion.json says otherwise) is left out of a see-through WebM
    if (o.container === 'webm') await evalIn(`document.getElementById('root').style.background='transparent'`);
    clock.add('launch', performance.now() - launched);
    const from = Math.max(0, o.from ?? 0);
    const to = Math.min(info.duration, o.to ?? info.duration);
    const shot = async () => Buffer.from((await s<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    // the cover: a frame of the piece, or a scene outside the order drawn finished, over the stage and then taken away
    let coverPng: Buffer | null = null;
    if (cover && 'at' in cover) {
      // a cover time is written at reading pace, like every time in the piece
      await evalIn(`window.__stage.seek(${Math.min(cover.at / info.speed, info.duration)})`);
      coverPng = await shot();
    } else if (coverScene) {
      // the stage hides while the cover is up, so a cover with a see-through background shows nothing behind it
      await evalIn(
        `(async()=>{document.getElementById('root').style.visibility='hidden';const c=await window.dcMotion.mount({motion:{...${json(motion)},order:[${json(coverScene)}]},scenes:{[${json(coverScene)}]:${json(coverHtml)}},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(format)},root:document.getElementById('cover')});await c.seek(c.duration);window.__cover=c})()`,
      );
      coverPng = await shot();
      await evalIn(`(()=>{window.__cover.destroy?.();document.getElementById('cover').remove();document.getElementById('root').style.visibility=''})()`);
    }
    if (o.container === 'png') {
      if (!coverPng) {
        await evalIn(`window.__stage.seek(${from})`);
        coverPng = await shot();
      }
      writeFileSync(file, coverPng);
      const report = clock.report({ route: 'server', frames: 1, width: w, height: h });
      logInfo('render.done', { project: basename(o.dir), format, size: `${w}x${h}`, container: 'png', frames: 1, wall_ms: report.wallMs });
      return { file, report };
    }
    const coverFile = o.cover && coverPng ? join(out, `${stem}-cover.png`) : undefined;
    if (coverFile) writeFileSync(coverFile, coverPng!);
    const whole = from === 0 && to >= info.duration;
    const fps = Math.max(1, Math.min(120, o.fps ?? info.fps));
    const length = Math.max(1, to - from);
    const frames = Math.max(1, Math.round((length / 1000) * fps));
    // the page is w×h; a different size is drawn by ffmpeg from the full-size screenshot, in the same aspect ratio
    // one side given: the other keeps the piece's aspect ratio
    const outW = even(o.width ?? (o.height ? (o.height * w) / h : w));
    const outH = even(o.height ?? (o.width ? (o.width * h) / w : h));
    const encode: Encode = { fps, seconds: length / 1000, container: o.container === 'gif' ? 'gif' : o.container === 'webm' ? 'webm' : 'mp4', size: outW === w && outH === h && scale === 1 ? undefined : [outW, outH], quality: o.quality ?? 'high', sound: true, from };
    ffmpeg = spawn(ffmpegPath(), encodeArgs(motion, o.dir, encode, partial), { stdio: ['pipe', 'ignore', 'pipe'] });
    ffmpeg.stderr!.on('data', (d) => (ffmpegErr = (ffmpegErr + d).slice(-2000)));
    const closed = new Promise<number | null>((ok) => ffmpeg!.on('close', ok));
    ffmpeg.stdin!.on('error', () => {});
    const coverFirst = coverFile && whole && (o.coverFirst ?? motion.coverFirstFrame === true);
    for (let i = 0; i < frames; i++) {
      if (o.signal?.aborted) throw new RenderError('aborted');
      let frame: Buffer;
      if (i === 0 && coverFirst) frame = coverPng!;
      else {
        await clock.time('seek', () => evalIn(`window.__stage.seek(${from + (i * 1000) / fps})`));
        const { data } = await clock.time('capture', () => s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, ...(o.container === 'webm' ? { fromSurface: true } : {}) }));
        frame = Buffer.from(data, 'base64');
      }
      // ffmpeg's input pipe is full when it is the slower side: this is time spent waiting on the encoder
      await clock.time('write', async () => {
        if (!ffmpeg!.stdin!.write(frame)) await new Promise((r) => ffmpeg!.stdin!.once('drain', r));
      });
      o.onProgress?.(i + 1, frames);
    }
    ffmpeg.stdin!.end();
    const code = await clock.time('finish', () => closed);
    if (code !== 0) throw new RenderError('failed', `ffmpeg exited ${code}: ${ffmpegErr}`);
    if (coverFile && encode.container === 'mp4') {
      // cover art: an attached picture stream, which Finder, Explorer and most players show as the thumbnail
      await clock.time('finish', () => attachCover(partial, coverFile, artFile));
      renameSync(artFile, partial);
    }
    renameSync(partial, file);
    const report = clock.report({ route: 'server', frames, width: outW, height: outH });
    logInfo('render.done', { project: basename(o.dir), format, size: `${outW}x${outH}`, container: encode.container, frames, wall_ms: report.wallMs, fps: report.fps, ...Object.fromEntries(Object.entries(report.stages).map(([k, v]) => [`${k}_ms`, v.ms])) });
    return { file, report, ...(coverFile ? { coverFile } : {}) };
  } catch (e) {
    if (o.signal?.aborted) throw new RenderError('aborted');
    throw e instanceof RenderError ? e : new RenderError('failed', (e as Error).message);
  } finally {
    await run.close();
    rmSync(partial, { force: true });
    if (ext === 'mp4') rmSync(artFile, { force: true });
  }
}

export interface SeekCheck {
  format: string;
  /** frames that came out byte for byte the same when seeked to again in reverse order */
  same: number;
  total: number;
  /** the frame that differed most: how many pixels, by how much at most (0–255), at what time */
  worst?: { pixels: number; max: number; at: number };
  /** what differs is antialiasing at most (a few pixels, faintly), not the picture */
  ok: boolean;
}

/**
 * Whether a piece is the same picture at the same time whatever was shown before: frames across
 * one format seeked in order, then again in reverse, and compared. A scene that reads the clock,
 * draws at random or animates on its own shows up here. `check --snapshots` runs it.
 */
export async function checkSeek(o: { dir: string; runtime: string; format: string; frames?: number; signal?: AbortSignal }): Promise<SeekCheck> {
  const chrome = findChrome();
  if (!chrome) throw new RenderError('no-renderer');
  const { motion, scenes, files, boardRuntime, runtime } = loadPiece(o.dir, o.runtime, false);
  if (!motion.formats[o.format]) throw new RenderError('no-format');
  const [w, h] = motion.formats[o.format].size;
  const tmp = makeTempDir('seek');
  const page = join(tmp, 'page.html');
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><script>${runtime}</script></body></html>`);
  const run = launchBrowser({ chrome, tmp, signal: o.signal });
  try {
    const { send: s } = await run.page();
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await s('Page.navigate', { url: `file://${page}` });
    const evalIn = async <T = any>(expression: string): Promise<T> => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await evalIn('new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r))');
    const duration = await evalIn<number>(
      `(async()=>{window.__stage=await window.dcMotion.mount({motion:${json(motion)},scenes:${json(scenes)},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(o.format)},root:document.getElementById('root')});return window.__stage.duration})()`,
    );
    const shot = async (t: number) => {
      await evalIn(`window.__stage.seek(${t})`);
      return (await s<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data;
    };
    const n = o.frames ?? 16;
    const times = Array.from({ length: n }, (_, i) => Math.round((duration * (i + 0.5)) / n));
    const forward: string[] = [];
    for (const t of times) forward.push(await shot(t));
    let same = 0;
    let worst: SeekCheck['worst'];
    for (let i = n - 1; i >= 0; i--) {
      const again = await shot(times[i]);
      if (again === forward[i]) {
        same++;
        continue;
      }
      // compared in the page, which can decode PNGs
      const d = await evalIn<{ pixels: number; max: number }>(
        `(async()=>{const load=async s=>createImageBitmap(await (await fetch('data:image/png;base64,'+s)).blob());const [a,b]=await Promise.all([load(${json(forward[i])}),load(${json(again)})]);const px=i=>{const c=new OffscreenCanvas(i.width,i.height),g=c.getContext('2d');g.drawImage(i,0,0);return g.getImageData(0,0,i.width,i.height).data};const da=px(a),db=px(b);let pixels=0,max=0;for(let k=0;k<da.length;k+=4){const m=Math.max(Math.abs(da[k]-db[k]),Math.abs(da[k+1]-db[k+1]),Math.abs(da[k+2]-db[k+2]));if(m)pixels++;if(m>max)max=m}return{pixels,max}})()`,
      );
      if (!worst || d.pixels > worst.pixels) worst = { ...d, at: times[i] };
    }
    // a few faint pixels are antialiasing; anything more is the picture changing
    const ok = same === n || (!!worst && worst.max <= 16 && worst.pixels / (w * h) < 0.001);
    return { format: o.format, same, total: n, ...(worst ? { worst } : {}), ok };
  } catch (e) {
    if (o.signal?.aborted) throw new RenderError('aborted');
    throw e instanceof RenderError ? e : new RenderError('failed', (e as Error).message);
  } finally {
    await run.close();
  }
}

export interface LookResult {
  format: string;
  size: [number, number];
  /** The contact sheet: one PNG, each frame labelled with its time and why it was chosen */
  png: Buffer;
}

/**
 * Frames of a piece in one picture (`motion_look`): the piece is mounted as the exact render mounts it,
 * moved to each time with `seek`, photographed, and the photographs laid out with their labels in the
 * page (which can draw and encode PNGs). A model reads one sheet far more cheaply than a dozen pictures.
 */
export async function lookMotion(o: { dir: string; runtime: string; format: string; frames: { t: number; label: string }[]; maxWidth?: number; signal?: AbortSignal }): Promise<LookResult> {
  const chrome = findChrome();
  if (!chrome) throw new RenderError('no-renderer');
  const { motion, scenes, files, boardRuntime, runtime } = loadPiece(o.dir, o.runtime, false);
  if (!motion.formats[o.format]) throw new RenderError('no-format');
  const [w, h] = motion.formats[o.format].size;
  const tmp = makeTempDir('look');
  const page = join(tmp, 'page.html');
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><script>${runtime}</script></body></html>`);
  const run = launchBrowser({ chrome, tmp, signal: o.signal });
  try {
    const { send: s } = await run.page();
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await s('Page.navigate', { url: `file://${page}` });
    const evalIn = async <T = any>(expression: string): Promise<T> => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await evalIn('new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r))');
    await evalIn(`(async()=>{window.__stage=await window.dcMotion.mount({motion:${json(motion)},scenes:${json(scenes)},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(o.format)},root:document.getElementById('root')});return window.__stage.duration})()`);
    const shots: string[] = [];
    for (const f of o.frames) {
      await evalIn(`window.__stage.seek(${f.t})`);
      shots.push((await s<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data);
    }
    const n = shots.length;
    const maxW = o.maxWidth ?? 1800;
    const cols = Math.min(n, w >= h ? (n > 4 ? 4 : n > 1 ? 2 : 1) : Math.min(n, 6));
    const cw = Math.floor(maxW / cols);
    const ch = Math.round((cw * h) / w);
    const band = 28;
    const rows = Math.ceil(n / cols);
    const sheet = await evalIn<string>(
      `(async()=>{const frames=${json(o.frames.map((f) => f.label))};const shots=${json(shots)};const cols=${cols},cw=${cw},ch=${ch},band=${band};const c=new OffscreenCanvas(cols*cw,${rows}*(ch+band));const g=c.getContext('2d');g.fillStyle='#ffffff';g.fillRect(0,0,c.width,c.height);g.font='600 16px sans-serif';g.textBaseline='middle';for(let i=0;i<shots.length;i++){const img=await createImageBitmap(await (await fetch('data:image/png;base64,'+shots[i])).blob());const x=(i%cols)*cw,y=Math.floor(i/cols)*(ch+band);g.drawImage(img,x+2,y+band,cw-4,ch);g.strokeStyle='#d0d0d0';g.strokeRect(x+2.5,y+band+.5,cw-5,ch-1);g.fillStyle='#16181d';g.fillText((i+1)+'  '+frames[i],x+8,y+band/2)}const b=await c.convertToBlob({type:'image/png'});const buf=new Uint8Array(await b.arrayBuffer());let bin='';for(let i=0;i<buf.length;i+=0x8000)bin+=String.fromCharCode.apply(null,buf.subarray(i,i+0x8000));return btoa(bin)})()`,
    );
    return { format: o.format, size: [cols * cw, rows * (ch + band)], png: Buffer.from(sheet, 'base64') };
  } catch (e) {
    if (o.signal?.aborted) throw new RenderError('aborted');
    throw e instanceof RenderError ? e : new RenderError('failed', (e as Error).message);
  } finally {
    await run.close();
  }
}

/**
 * PNGs brought down to at most `max` pixels on their longer side, for a model to look at: a
 * board at full size costs far more than it shows. Done in Chrome, which decodes and scales
 * PNGs; a picture already small enough, or one that cannot be read, comes back as it was.
 */
export async function shrinkPictures(pngs: Buffer[], max: number): Promise<Buffer[]> {
  const chrome = findChrome();
  if (!chrome || !pngs.length) return pngs;
  const tmp = makeTempDir('shrink');
  const run = launchBrowser({ chrome, tmp });
  try {
    const { send } = await run.page();
    const out: Buffer[] = [];
    for (const png of pngs) {
      const r = await send<{ result: { value?: string | null } }>(
        'Runtime.evaluate',
        {
          expression: `(async()=>{const b=await createImageBitmap(await (await fetch('data:image/png;base64,${png.toString('base64')}')).blob());const k=${max}/Math.max(b.width,b.height);if(k>=1)return null;const c=new OffscreenCanvas(Math.max(1,Math.round(b.width*k)),Math.max(1,Math.round(b.height*k)));const g=c.getContext('2d');g.imageSmoothingQuality='high';g.drawImage(b,0,0,c.width,c.height);const u=new Uint8Array(await (await c.convertToBlob({type:'image/png'})).arrayBuffer());let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(s)})()`,
          awaitPromise: true,
          returnByValue: true,
        },
      ).catch(() => ({ result: { value: null } }));
      out.push(r.result.value ? Buffer.from(r.result.value, 'base64') : png);
    }
    return out;
  } catch {
    return pngs;
  } finally {
    await run.close();
  }
}

/**
 * The piece as one HTML file anyone can open: every format, the speeds, a scrubber, the cover
 * until it plays, and the scene checks' warnings. Its pictures and fonts are inside it. The
 * piece's note is for the people making it and stays out.
 */
export function motionPlayer(o: { dir: string; runtime: string; labels: { play: string; time: string; format: string; speed: string } }): string {
  const { motion, scenes, files, boardRuntime, cover, coverScene, coverHtml, runtime } = loadPiece(o.dir, o.runtime, true);
  const { note: _, ...shared } = motion;
  const coverAt = cover && 'at' in cover ? cover.at : null;
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const title = esc(motion.title || basename(o.dir));
  const l = Object.fromEntries(Object.entries(o.labels).map(([k, v]) => [k, esc(v)])) as typeof o.labels;
  const css = `body{margin:0;background:#111;color:#ddd;font:14px system-ui;display:flex;flex-direction:column;height:100vh}#wrap{flex:1;position:relative;overflow:hidden}#root,#dc-cover{position:absolute;left:50%;top:50%}#bar{display:flex;gap:12px;align-items:center;padding:10px 16px;background:#1b1b1b}#scrub{flex:1}#issues{color:#f5a524;padding:0 16px 8px;white-space:pre-wrap}`;
  const boot = `const motion=${json(shared)},scenes=${json(scenes)},files=${json(files)},boardRuntime=${json(boardRuntime ?? null)}||undefined,coverAt=${json(coverAt)},coverScene=${json(coverScene)},coverHtml=${json(coverHtml)};let stage,cover,started=false;const coverRoot=document.getElementById('dc-cover');const wrap=document.getElementById('wrap'),root=document.getElementById('root');
const fmt=document.getElementById('fmt'),scrub=document.getElementById('scrub'),time=document.getElementById('time'),play=document.getElementById('play');
const spd=document.getElementById('spd'),base=motion.speed||1;for(const v of [...new Set([base,0.75,1,1.25,1.5,2])].sort((a,b)=>a-b)){const o=document.createElement('option');o.value=v;o.textContent=v+'×';o.selected=v===base;spd.appendChild(o)}
for(const f of Object.keys(motion.formats)){const o=document.createElement('option');o.value=f;o.textContent=f+' '+motion.formats[f].size.join('×');fmt.appendChild(o)}
function fit(){if(!stage)return;const s=Math.min(wrap.clientWidth/stage.width,wrap.clientHeight/stage.height);for(const r of [root,coverRoot]){r.style.width=stage.width+'px';r.style.height=stage.height+'px';r.style.transform='translate(-50%,-50%) scale('+s+')'}}
const uncover=()=>{if(!started){started=true;coverRoot.style.display='none'}};
const show=t=>{scrub.value=t;time.textContent=(t/1000).toFixed(2)+' s / '+(stage.duration/1000).toFixed(2)+' s'};let playing=false;
async function load(f){stage&&stage.destroy();cover&&cover.destroy();cover=null;stage=await dcMotion.mount({motion,scenes,files,boardRuntime,format:f,speed:+spd.value,root});scrub.max=stage.duration;
if(!started&&coverScene){cover=await dcMotion.mount({motion:{...motion,order:[coverScene]},scenes:{[coverScene]:coverHtml},files,boardRuntime,format:f,root:coverRoot});cover.seek(cover.duration)}
if(!started&&coverAt!=null)stage.seek(Math.min(coverAt/stage.speed,stage.duration));fit();show(0);
document.getElementById('issues').textContent=stage.issues.map(i=>i.level+': '+i.scene+' '+i.message).join('\\n')}
fmt.onchange=spd.onchange=()=>{playing=false;play.textContent='▶';load(fmt.value)};addEventListener('resize',fit);
play.onclick=()=>{uncover();playing=!playing;play.textContent=playing?'❚❚':'▶';if(playing){const from=+scrub.value>=stage.duration?0:+scrub.value;stage.play(from,t=>{show(t);if(t>=stage.duration&&!motion.loop){playing=false;play.textContent='▶'}})}else stage.pause()};
scrub.oninput=()=>{uncover();playing=false;play.textContent='▶';stage.pause();stage.seek(+scrub.value);show(+scrub.value)};load(fmt.value);`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css}</style></head><body><div id="wrap"><div id="root"></div><div id="dc-cover"></div></div><div id="bar"><button id="play" aria-label="${l.play}">▶</button><input id="scrub" type="range" min="0" step="1" value="0" aria-label="${l.time}"><span id="time">0.00 s</span><select id="fmt" aria-label="${l.format}"></select><select id="spd" aria-label="${l.speed}"></select></div><div id="issues"></div><script>${runtime}</script><script>${boot.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

/** The scroll a piece's first scene says in each format (`data-scroll`, `data-beats`), or null when the piece is not a scrolled page. */
export function scrollFormatsOf(motion: ReturnType<typeof parseMotion>, scenes: Record<string, string>): Record<string, ScrollFormat> | null {
  const id = motion.order.find((s) => scenes[s] != null);
  if (!id) return null;
  const names = Object.keys(motion.formats);
  const doc = parseDc(scenes[id]);
  const out: Record<string, ScrollFormat> = {};
  for (const f of names) {
    const section = sceneElements(doc, f, names)[0]?.element;
    const spec = parseScroll(section?.attrs['data-scroll']);
    if (!spec || 'error' in spec) return null;
    const beats = parseBeats(section.attrs['data-beats']);
    const dur = parseTime(section.attrs['data-duration']) ?? scrollDurationMs(spec);
    const play = planScene(sceneElements(doc, f, names).map((x) => x.element), dur).play;
    out[f] = { size: motion.formats[f].size, span: scrollSpan(spec), pps: spec.pps, chapters: 'error' in beats ? [] : beats.map((b) => ({ name: b.name, at: b.at })), ...(play ? { play } : {}) };
  }
  return out;
}

/** True when the piece's first scene is a scrolled page: its HTML is the scroll player, not the timeline player. */
export function isScrollPiece(dir: string): boolean {
  const motion = parseMotion(readFileSync(join(dir, 'motion.json'), 'utf8'));
  const id = motion.order.find((s) => existsSync(join(dir, sceneFile(s))));
  return !!id && scrollFormatsOf(motion, { [id]: readFileSync(join(dir, sceneFile(id)), 'utf8') }) != null;
}

/** The faces of a piece as markup that stands alone: local font files go in as data URLs, Google's stylesheets are fetched and inlined when the network answers (else the link stays). */
async function inlineFaces(motion: ReturnType<typeof parseMotion>, dir: string): Promise<string> {
  const out: string[] = [];
  for (const f of Object.values(motion.faces)) {
    if (f.src && /^[A-Za-z0-9_./-]+$/.test(f.src) && !f.src.includes('..')) {
      const p = resolve(dir, f.src);
      const type = MIME[p.split('.').pop()!.toLowerCase()];
      if (type && p.startsWith(resolve(dir) + '/') && existsSync(p)) {
        out.push(`<style>@font-face{font-family:"${f.family.replace(/["\\]/g, '')}";src:url(data:${type};base64,${readFileSync(p).toString('base64')})}</style>`);
        continue;
      }
    }
    if (f.href && /^https:\/\/fonts\.googleapis\.com\/css2\?/.test(f.href)) {
      try {
        const signal = AbortSignal.timeout(4000);
        let css = await (await fetch(f.href, { signal, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' } })).text();
        const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]))];
        for (const u of urls) {
          const buf = Buffer.from(await (await fetch(u, { signal })).arrayBuffer());
          css = css.split(u).join(`data:font/woff2;base64,${buf.toString('base64')}`);
        }
        out.push(`<style>${css}</style>`);
        continue;
      } catch {
        // offline: the link stays
      }
    }
    out.push(faceMarkup({ faces: { x: f } } as never));
  }
  return out.join('\n');
}

/** A scrolled page as one HTML file: scroll position is time, fonts and pictures inside (`.design/scroll-long-page.md` §5.4). */
export async function scrollPlayer(o: { dir: string; runtime: string; labels: { chapters: string; progress: string; noscript: string } }): Promise<string> {
  const { motion, scenes, files, boardRuntime, runtime } = loadPiece(o.dir, o.runtime, false);
  const formats = scrollFormatsOf(motion, scenes);
  if (!formats) throw new RenderError('failed', 'this piece is not a scrolled page (data-scroll)');
  const { note: _, faces: __, ...shared } = motion;
  return scrollPlayerPage({ title: motion.title || basename(o.dir), motion: { ...shared, faces: {}, speed: 1 }, scenes, files, boardRuntime, runtime, formats, faceHtml: await inlineFaces(motion, o.dir), labels: o.labels });
}

/**
 * A scrolled page as one tall PNG, the layout with no scroll (`.design/scroll-long-page.md` §5.4):
 * the piece mounted in this machine's Chrome at the layout's full height, every element landed and
 * drawn at the moment core's `posterTimes` picks for it. Written to `<out>/<project>-<format>-long.png`.
 */
export async function renderLongPicture(o: { dir: string; runtime: string; format?: string; out?: string; scale?: number; signal?: AbortSignal }): Promise<{ file: string }> {
  const chrome = findChrome();
  if (!chrome) throw new RenderError('no-renderer');
  const piece = loadPiece(o.dir, o.runtime, false);
  const { motion, files, boardRuntime, runtime } = piece;
  const formats = scrollFormatsOf(motion, piece.scenes);
  if (!formats) throw new RenderError('failed', 'this piece is not a scrolled page (data-scroll)');
  const format = o.format && formats[o.format] ? o.format : Object.keys(formats)[0];
  const [w, view] = formats[format].size;
  const world = view + formats[format].span;
  if (world > 16000) throw new RenderError('failed', `the page is ${world} px tall; a picture cannot be taller than 16000 px`);
  const scenes = Object.fromEntries(Object.entries(piece.scenes).map(([id, html]) => [id, posterHtml(html)]));
  // the scene's elements as the page reads them in this format, and the time each is drawn at
  const id = motion.order.find((s) => scenes[s] != null)!;
  const names = Object.keys(motion.formats);
  const list = sceneElements(parseDc(piece.scenes[id]), format, names).map((x) => x.element);
  const duration = parseTime(list[0]?.attrs['data-duration']) ?? 0;
  const times = posterTimes(list, duration);
  const tall = { ...motion, speed: 1, formats: { ...motion.formats, [format]: { ...motion.formats[format], size: [w, world] as [number, number] } } };
  const scale = Math.max(1, Math.min(2, Math.round(o.scale ?? 1)));
  const tmp = makeTempDir('long');
  const page = join(tmp, 'page.html');
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><script>${runtime}</script></body></html>`);
  const out = o.out ? resolve(o.out) : join(o.dir, 'renders');
  mkdirSync(out, { recursive: true });
  const file = join(out, `${basename(o.dir)}-${format}-long.png`);
  const run = launchBrowser({ chrome, tmp, signal: o.signal });
  try {
    const { send: s } = await run.page();
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: world, deviceScaleFactor: scale, mobile: false });
    await s('Page.navigate', { url: `file://${page}` });
    const evalIn = async (expression: string) => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await evalIn('new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r))');
    await evalIn(
      `(async()=>{const st=await window.dcMotion.mount({motion:${json(tall)},scenes:${json(scenes)},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(format)},root:document.getElementById('root')});const els=st.parts[0].els,at=${json(times)};await st.poster(el=>at[els.indexOf(el)]);window.__stage=st})()`,
    );
    const shot = await s<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: world, scale: 1 }, captureBeyondViewport: true });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return { file };
  } finally {
    await run.close();
  }
}

/**
 * The page measured for the vector exports (Lottie, dotLottie, animated SVG):
 * the piece mounted in this machine's Chrome, each scene's layers taken by the
 * runtime's own `exportLayers` (`.design/motion-vector-export.md`). The project's
 * font files go into the pictures as @font-face rules; a web font named by
 * address is drawn in the fallback face, since the picture cannot fetch it.
 */
export async function captureMotionVector(o: { dir: string; runtime: string; format?: string; scale?: number; signal?: AbortSignal }): Promise<{ capture: VectorCapture; motion: ReturnType<typeof parseMotion> }> {
  const chrome = findChrome();
  if (!chrome) throw new RenderError('no-renderer');
  const { motion, scenes, files, boardRuntime, runtime } = loadPiece(o.dir, o.runtime, false);
  const format = o.format && motion.formats[o.format] ? o.format : Object.keys(motion.formats)[0];
  if (!format) throw new RenderError('no-format');
  const [w, h] = motion.formats[format].size;
  const exporter = readFileSync(join(dirname(o.runtime), 'export.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  const tmp = makeTempDir('vector');
  const page = join(tmp, 'page.html');
  writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><script>${runtime}</script><script>${exporter}</script></body></html>`);
  const run = launchBrowser({ chrome, tmp, signal: o.signal });
  try {
    const { send: s } = await run.page();
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await s('Page.navigate', { url: `file://${page}` });
    const evalIn = async <T = any>(expression: string): Promise<T> => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await evalIn('new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r))');
    const capture = await evalIn<VectorCapture>(
      `(async()=>{const st=await window.dcMotion.mount({motion:${json(motion)},scenes:${json(scenes)},files:${json(files)},boardRuntime:${json(boardRuntime ?? null)}||undefined,format:${json(format)},root:document.getElementById('root')});return window.dcMotion.exportLayers(st,{scale:${Math.max(1, Math.min(4, Math.round(o.scale ?? 1)))},fontCss:${json(faceCss(o.dir, motion))}})})()`,
    );
    return { capture, motion };
  } catch (e) {
    if (o.signal?.aborted) throw new RenderError('aborted');
    throw e instanceof RenderError ? e : new RenderError('failed', (e as Error).message);
  } finally {
    await run.close();
  }
}

/** The project's own font files as @font-face rules with the bytes inside. */
function faceCss(dir: string, motion: ReturnType<typeof parseMotion>): string {
  const font: Record<string, string> = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
  return Object.values(motion.faces ?? {})
    .flatMap((f) => {
      if (!f.src || !/^[A-Za-z0-9_./-]+$/.test(f.src) || f.src.includes('..')) return [];
      const p = resolve(dir, f.src);
      const type = font[p.split('.').pop()!.toLowerCase()];
      if (!type || !existsSync(p)) return [];
      return [`@font-face{font-family:${JSON.stringify(f.family)};src:url(data:${type};base64,${readFileSync(p).toString('base64')})}`];
    })
    .join('\n');
}
