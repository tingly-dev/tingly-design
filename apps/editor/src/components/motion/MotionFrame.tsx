import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sandboxDoc, type MotionJson, type SceneWindow, type VectorCapture } from '@dc/core';
import type { AudioFileClip } from '@dc/export';
import { SERVER } from '../../base';

/**
 * Why the player in the frame is not running. The host words each one; they
 * differ in what the person can do about it, so they are kept apart.
 */
export type MotionPlayerFailure =
  /** the player script itself did not load: a missing file, a stale cache, a dropped connection */
  | { code: 'script' }
  /** the script is there but never said it was ready: it crashed or hung on the way up */
  | { code: 'ready' }
  /** the piece could not be mounted; `detail` is the runtime's own message */
  | { code: 'load'; detail: string }
  /** the piece never finished mounting (faces, embeds) within the time allowed */
  | { code: 'loadTimeout' }
  /** a play or seek went unanswered, so the player is not drawing any more */
  | { code: 'play' };

/**
 * How long the sandbox may take to post `ready`. Generous on purpose: a cold
 * browser fetches the runtime over the network and starts it, and a slow
 * machine takes seconds. A player that is still not up by then is not coming.
 */
const READY_TIMEOUT_MS = 12_000;
/**
 * Once the frame's document has loaded, the player script has had its chance to
 * run. This long after that, a script that is not even on the server (404, a
 * deploy that missed it, an aborted request) is reported without waiting the
 * whole ready timeout; a script that is there is left alone until then.
 */
const SCRIPT_CHECK_MS = 1_500;
/** Mounting a piece reads its faces and waits on every embed (each gives up after 5 s). */
const LOAD_TIMEOUT_MS = 30_000;
/** A play or a seek the runtime never answers: its message loop is not running. */
const ANSWER_TIMEOUT_MS = 3_000;

export interface MotionInfo {
  width: number;
  height: number;
  /** milliseconds of video, after speed */
  duration: number;
  speed: number;
  fps: number;
  /** in authored time */
  scenes: SceneWindow[];
  issues: { scene: string; message: string; level: string }[];
  /** shader layers that could not draw before the piece loaded */
  effectErrors?: { scene: string; code: string; detail: string }[];
}

import type { ExportReport } from '@dc/export/timing';

export interface MotionExportRequest {
  format?: 'auto' | 'mp4' | 'webm' | 'gif';
  /** the file's frame size, same aspect ratio as the piece; its own size when left out */
  width?: number;
  height?: number;
  fps?: number;
  quality?: 'low' | 'medium' | 'high';
  /** a stretch of the piece in milliseconds on its timeline (after speed); the whole piece when left out */
  from?: number;
  to?: number;
  fontCss?: string;
  audio?: AudioFileClip[];
  /** the cover, embedded as the cover picture of a whole-piece MP4 or WebM */
  cover?: MotionCoverSpec;
  /** with `cover`: also frame 0 of the video */
  coverFirst?: boolean;
}

/** A cover for the frame to draw: a moment of the piece in authored ms (before speed), or a cover scene's source. */
export type MotionCoverSpec = { at: number } | { scene: string; html: string };

export interface MotionExportResult {
  blob: Blob;
  ext: string;
  container: 'mp4' | 'webm' | 'gif';
  /** Why this is not the MP4 that was asked for, if it is not. */
  note?: 'no-h264' | 'no-aac';
  /** The audio codec written into the file; null when the browser could not write sound. */
  audioCodec?: string | null;
  /** Scenes the in-browser route cannot draw (an embed comes out blank). */
  embeds: string[];
  /** Where the time went. */
  report: ExportReport;
}

export class MotionExportError extends Error {
  constructor(public code: 'aborted' | 'no-encoder' | 'no-stage' | 'failed', message = '') {
    super(message || code);
  }
}

export interface MotionControl {
  seek(t: number): void;
  play(from?: number): void;
  pause(): void;
  /** Render the loaded piece to a video in the frame and hand the file back. */
  exportVideo(req: MotionExportRequest, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<MotionExportResult>;
  /** One frame at time `t` as a PNG, drawn in the frame. */
  snapshot(req: { t: number; scale?: number; fontCss?: string }): Promise<Blob>;
  /** The cover as a PNG, drawn in the frame; with none, the first frame. */
  cover(req: { cover?: MotionCoverSpec; scale?: number; fontCss?: string }): Promise<Blob>;
  /** Every scene measured for the Lottie and SVG writers, then sought back to `back` (played ms). */
  layers(req: { scale?: number; fontCss?: string; back?: number }): Promise<VectorCapture>;
}

/**
 * A motion project played by the sandbox runtime (packages/sandbox/src/motion.ts)
 * in its own frame, scaled to fit the box it is given. `at` is where it stands
 * after loading: a time, the end, or a still (most of the way through).
 *
 * The frame never waits forever on the sandbox: if the player script does not
 * load, never becomes ready, stops mounting the piece or stops answering a play
 * or a seek, `onPlayerFailure` says which, and the host shows it with a retry
 * that changes `reloadToken` to mount a fresh frame.
 */
export function MotionFrame({
  motion,
  scenes,
  files,
  format,
  speed,
  at,
  base,
  box,
  title,
  control,
  reloadToken = 0,
  onLoaded,
  onTime,
  onEnded,
  onPlayerFailure,
  onEffectError,
}: {
  motion: MotionJson;
  scenes: Record<string, string>;
  format: string;
  speed?: number;
  at?: number | 'end' | 'still';
  /** where the project's files are served, for relative image paths in scenes */
  base?: string;
  /** the artboards the scenes embed (imported from a canvas), and the siblings they mount */
  files?: Record<string, string>;
  box: { w: number; h: number };
  title: string;
  control?: React.MutableRefObject<MotionControl | null>;
  /** change it to throw the frame away and load the player from scratch (the host's Retry) */
  reloadToken?: number;
  onLoaded?: (info: MotionInfo) => void;
  onTime?: (t: number) => void;
  onEnded?: () => void;
  /** the player is not running: which way it failed, or `null` once it has loaded */
  onPlayerFailure?: (failure: MotionPlayerFailure | null) => void;
  /** a shader layer in `scene` could not draw: `code` is no-webgl2, shader or draw */
  onEffectError?: (e: { scene: string; code: string; detail: string }) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // readiness belongs to one mounted frame: a retry (a new token) makes it false in the same render, so the
  // load below is never posted into a frame that has not started yet
  const [readyAt, setReadyAt] = useState(-1);
  const [shownAt, setShownAt] = useState(-1);
  const ready = readyAt === reloadToken;
  const shown = ready && shownAt === reloadToken;
  const srcdoc = useMemo(() => sandboxDoc(SERVER, 'motion'), []);
  const cb = useRef({ onLoaded, onTime, onEnded, onPlayerFailure, onEffectError });
  const snaps = useRef(new Map<string, { ok: (b: Blob) => void; fail: (e: Error) => void }>());
  const captures = useRef(new Map<string, { ok: (c: VectorCapture) => void; fail: (e: Error) => void }>());
  cb.current = { onLoaded, onTime, onEnded, onPlayerFailure, onEffectError };
  const atRef = useRef(at);
  atRef.current = at;
  const exports = useRef(new Map<string, { ok: (r: MotionExportResult) => void; fail: (e: MotionExportError) => void; progress?: (done: number, total: number) => void }>());

  const tokenRef = useRef(reloadToken);
  tokenRef.current = reloadToken;
  /** the frame has said `ready`: its runtime is running */
  const upRef = useRef(false);
  /** the frame has loaded the piece: a seek or play now has a stage to reach */
  const loadedRef = useRef(false);
  /** one failure per mounted frame, so a late timer cannot overwrite the first, clearest reason */
  const failedRef = useRef(false);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const report = useCallback((failure: MotionPlayerFailure | null) => {
    if (!failure) {
      failedRef.current = false;
      cb.current.onPlayerFailure?.(null);
      return;
    }
    if (failedRef.current) return;
    failedRef.current = true;
    cb.current.onPlayerFailure?.(failure);
  }, []);

  /**
   * Is the player script on the server? Used only when the frame is late, to tell
   * "its file is missing" from "its file is there but it did not start". The
   * probe is the host page's own request, not the sandbox's, so the frame's CSP
   * does not apply; once per mounted frame. A server that falls back to the
   * editor's own page for a missing file answers 200 with HTML, which is not the
   * script either.
   */
  const probe = useRef<{ token: number; result: Promise<boolean> } | null>(null);
  const playerScriptOk = useCallback(() => {
    if (probe.current?.token !== tokenRef.current) {
      probe.current = {
        token: tokenRef.current,
        result: fetch(`${SERVER}/sandbox/motion.js`, { cache: 'no-store' }).then(
          (r) => r.ok && !/text\/html/i.test(r.headers.get('content-type') ?? ''),
          () => false,
        ),
      };
    }
    return probe.current.result;
  }, []);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as { dcm?: string; [k: string]: unknown };
      if (!m || typeof m !== 'object' || typeof m.dcm !== 'string') return;
      if (m.dcm === 'ready') {
        upRef.current = true;
        setReadyAt(tokenRef.current);
        report(null);
      } else if (m.dcm === 'loaded') {
        loadedRef.current = true;
        if (loadTimer.current) clearTimeout(loadTimer.current);
        if (answerTimer.current) clearTimeout(answerTimer.current);
        setShownAt(tokenRef.current);
        report(null);
        cb.current.onLoaded?.(m as unknown as MotionInfo);
        if (typeof m.t === 'number') cb.current.onTime?.(m.t);
      } else if (m.dcm === 'time' && typeof m.t === 'number') {
        // the player is drawing: anything we asked it to do was accepted
        if (answerTimer.current) clearTimeout(answerTimer.current);
        cb.current.onTime?.(m.t);
      } else if (m.dcm === 'ended') {
        if (answerTimer.current) clearTimeout(answerTimer.current);
        cb.current.onEnded?.();
      } else if (m.dcm === 'error') {
        if (loadTimer.current) clearTimeout(loadTimer.current);
        report({ code: 'load', detail: String(m.message ?? '') });
      } else if (m.dcm === 'effect-error') cb.current.onEffectError?.({ scene: String(m.scene ?? ''), code: String(m.code ?? ''), detail: String(m.detail ?? '') });
      else if (m.dcm === 'export-progress') exports.current.get(String(m.id))?.progress?.(Number(m.done), Number(m.total));
      else if (m.dcm === 'exported') exports.current.get(String(m.id))?.ok(m as unknown as MotionExportResult);
      else if (m.dcm === 'export-error') exports.current.get(String(m.id))?.fail(new MotionExportError(m.code as MotionExportError['code'], String(m.message ?? '')));
      else if (m.dcm === 'snapshot-done') snaps.current.get(String(m.id))?.ok(m.blob as Blob);
      else if (m.dcm === 'layers-done') captures.current.get(String(m.id))?.ok(m.capture as VectorCapture);
      else if (m.dcm === 'layers-error') captures.current.get(String(m.id))?.fail(new Error(String(m.message ?? '')));
      else if (m.dcm === 'snapshot-error') snaps.current.get(String(m.id))?.fail(new Error(String(m.message ?? '')));
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [report]);

  // a new frame starts from nothing: forget what the old one had said and drop its timers
  useEffect(() => {
    upRef.current = false;
    loadedRef.current = false;
    failedRef.current = false;
    if (answerTimer.current) clearTimeout(answerTimer.current);
    if (loadTimer.current) clearTimeout(loadTimer.current);
  }, [reloadToken]);

  // the player never said it was ready: ask whether its script is even there, and say which case this is
  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const ok = await playerScriptOk();
      if (cancelled || upRef.current) return;
      report(ok ? { code: 'ready' } : { code: 'script' });
    }, READY_TIMEOUT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ready, reloadToken, playerScriptOk, report]);

  // the frame's own document is loaded; a script that is not on the server can be reported now, not at the timeout
  const onFrameLoad = () => {
    const token = tokenRef.current;
    setTimeout(async () => {
      if (token !== tokenRef.current || upRef.current) return;
      if (await playerScriptOk()) return;
      if (token !== tokenRef.current || upRef.current) return;
      report({ code: 'script' });
    }, SCRIPT_CHECK_MS);
  };

  useEffect(() => {
    if (!control) return;
    const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(m, '*');
    // a play or seek the runtime never answers: it has stopped drawing. Only once a piece is loaded:
    // a seek sent while the first piece mounts is dropped by design, not a failure
    const armAnswer = () => {
      if (!loadedRef.current) return;
      if (answerTimer.current) clearTimeout(answerTimer.current);
      answerTimer.current = setTimeout(() => {
        answerTimer.current = null;
        report({ code: 'play' });
      }, ANSWER_TIMEOUT_MS);
    };
    const picture = (m: Record<string, unknown>) =>
      new Promise<Blob>((resolve, reject) => {
        const id = Math.random().toString(36).slice(2);
        snaps.current.set(id, { ok: (b) => (snaps.current.delete(id), resolve(b)), fail: (e) => (snaps.current.delete(id), reject(e)) });
        post({ ...m, id });
      });
    control.current = {
      seek: (t) => {
        post({ dcm: 'seek', t });
        armAnswer();
      },
      play: (from) => {
        post({ dcm: 'play', from });
        armAnswer();
      },
      pause: () => post({ dcm: 'pause' }),
      exportVideo: (req, onProgress, signal) =>
        new Promise((resolve, reject) => {
          const id = Math.random().toString(36).slice(2);
          const done = () => (exports.current.delete(id), signal?.removeEventListener('abort', cancel));
          const cancel = () => post({ dcm: 'export-cancel', id });
          exports.current.set(id, {
            ok: (r) => (done(), resolve(r)),
            fail: (e) => (done(), reject(e)),
            progress: onProgress,
          });
          if (signal?.aborted) return cancel();
          signal?.addEventListener('abort', cancel);
          post({ dcm: 'export', id, ...req });
        }),
      snapshot: (req) => picture({ dcm: 'snapshot', ...req }),
      cover: (req) => picture({ dcm: 'cover', ...req }),
      layers: (req) =>
        new Promise<VectorCapture>((resolve, reject) => {
          const id = Math.random().toString(36).slice(2);
          captures.current.set(id, { ok: (c) => (captures.current.delete(id), resolve(c)), fail: (e) => (captures.current.delete(id), reject(e)) });
          post({ dcm: 'layers', id, ...req });
        }),
    };
    return () => {
      control.current = null;
      if (answerTimer.current) clearTimeout(answerTimer.current);
    };
  }, [control, report]);

  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({ dcm: 'load', motion, scenes, files, format, speed, at: atRef.current, base }, '*');
    // mounting reads faces and waits on embeds; a piece that never says `loaded` (and never says `error`) is stuck
    if (loadTimer.current) clearTimeout(loadTimer.current);
    loadTimer.current = setTimeout(() => {
      loadTimer.current = null;
      report({ code: 'loadTimeout' });
    }, LOAD_TIMEOUT_MS);
    return () => {
      if (loadTimer.current) clearTimeout(loadTimer.current);
    };
  }, [ready, reloadToken, motion, scenes, files, format, speed, base, report]);

  const [w, h] = motion.formats[format]?.size ?? [1920, 1080];
  const scale = Math.max(0.01, Math.min(box.w / w, box.h / h));
  return (
    <div className={`mframe${shown ? ' on' : ''}`} style={{ width: w * scale, height: h * scale }}>
      <div style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        <iframe key={reloadToken} ref={frame} title={title} sandbox="allow-scripts" srcDoc={srcdoc} tabIndex={-1} onLoad={onFrameLoad} />
      </div>
    </div>
  );
}
