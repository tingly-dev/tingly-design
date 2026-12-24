/** Types shared by the motion runtime and its exporter (the exporter is built as its own file). */

import type { AudioFileClip, Container, VideoResult } from '@dc/export';
import type { SceneElement, SceneWindow } from '@dc/core';

export interface MotionStage {
  /** The format the stage is laid out in. */
  format: string;
  width: number;
  height: number;
  fps: number;
  /** Milliseconds of video, after speed. */
  duration: number;
  /** Playback rate over the authored timing. `scenes` stay in authored time. */
  speed: number;
  scenes: SceneWindow[];
  issues: { scene: string; message: string; level: string }[];
  /** shader layers that could not draw (code: no-webgl2, shader, draw), as they report in */
  effectErrors: { scene: string; code: string; detail: string }[];
  /**
   * `ms` is video time; the authored time shown is `ms × speed`. Resolves once the new time is painted,
   * or, with `painted: false`, once the styles hold it (enough for a copy of the DOM, a vsync or two sooner).
   * `at` gives an element a time of its own (authored ms, as `ms × speed`): what a scrolled page's `data-play` elements run on.
   */
  seek(ms: number, o?: { painted?: boolean; at?: (el: Element) => number | undefined }): Promise<void>;
  /** The long picture of a scrolled page: every element drawn landed, at the scene time `at` gives it (core `posterTimes`), all of them at once. */
  poster(at: (el: Element) => number | undefined): Promise<void>;
  play(from?: number, onTime?: (ms: number) => void): void;
  pause(): void;
  destroy(): void;
  /** Each scene's host, its section and the elements its plans index (the section first), for the vector exporter. */
  parts: { id: string; host: HTMLElement; els: Element[]; elements: SceneElement[]; duration: number }[];
  /** Cancel every animation, so the page is as written; the next `seek` brings the time back. */
  clear(): void;
}

export interface ExportRequest {
  format?: 'auto' | Container | 'gif';
  /** Frame size of the file; the piece's own when left out. Same aspect ratio: the picture is drawn at this size, not stretched. */
  width?: number;
  height?: number;
  /** Frames per second of the file; the piece's own when left out. */
  fps?: number;
  /** Encoder effort: `high` by default. */
  quality?: 'low' | 'medium' | 'high';
  /** Only this stretch of the piece, in milliseconds on its timeline (after speed); the whole piece when left out. Sound is left out of a stretch. */
  from?: number;
  to?: number;
  /** @font-face CSS with the fonts inlined, built by the host (`fontCss`). */
  fontCss?: string;
  audio?: AudioFileClip[];
  /** What frame 0 shows when the whole piece goes to MP4 or WebM: a moment of the piece, or a cover scene already mounted (`mountCover`). A GIF loops, so it never gets one. */
  cover?: CoverSource;
  /** With `cover`: also make it frame 0 of the video. Off: the cover goes in only as the file's cover picture. */
  coverFirst?: boolean;
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
}

/** The cover: a moment of the video (ms after speed), or a cover scene's own stage, drawn finished. */
export type CoverSource = { at: number } | { stage: MotionStage; root: HTMLElement };

export interface ExportOutcome extends Omit<VideoResult, 'container' | 'ext'> {
  container: Container | 'gif';
  ext: string;
  /** Scenes with an <x-embed> that gave no picture of itself, so it is blank in the file. */
  embeds: string[];
}
