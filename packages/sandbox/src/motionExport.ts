/**
 * Motion to video inside the page that plays it: seek the stage to each frame,
 * draw the stage's DOM onto a canvas (@dc/export FrameRasterizer), encode with WebCodecs.
 * Nothing leaves the browser. An <x-embed> is a separate frame a foreignObject
 * cannot draw, so each one on screen is asked for a picture of itself first
 * (`snapFrames`); one that gives none is reported, not hidden.
 */
import { Clock, FrameRasterizer, audioPlan, canvasPng, encodeGif, encodeVideo, mixAudio, snapFrames } from '@dc/export';
import { vectorLayerIndexes, vectorModel, type SplitBy, type VectorCapture, type VectorLayer, type VectorShape } from '@dc/core';
import { layoutBox, pathOffset } from './sceneAnim';
import { snapshot } from './magicSnapshot';
import type { CoverSource, ExportOutcome, ExportRequest, MotionStage } from './motionTypes';

// Built as its own file (dist/export.js) and loaded when someone exports, so the player doesn't carry the encoder.

/** Whether the scene `id` is on screen at `ms` (video time): from its start until its transition into the next one ends. Unknown ids count as on screen. */
function onScreen(stage: MotionStage, id: string | undefined, ms: number): boolean {
  const at = ms * stage.speed;
  const w = stage.scenes.find((s) => s.id === id);
  if (!w) return true;
  const end = w.start + w.duration + w.transition.duration;
  // the last scene stays up on the piece's final instant (see the stage's setTime)
  return at >= w.start && (at < end || (w === stage.scenes[stage.scenes.length - 1] && at <= end));
}

/** Leaves out the scenes off screen at `ms()`: every scene stays mounted, hidden, and copying those made a frame cost the whole piece, not what it shows. */
const onlyOnScreen = (stage: MotionStage, ms: () => number) => (n: Node) => !(n instanceof HTMLElement && n.classList.contains('dc-slide-host') && !onScreen(stage, n.dataset.scene, ms()));

/**
 * Pictures of the embeds on screen at `ms` (video time), each taken by its own
 * frame. Scenes whose embed gave none go into `missed`.
 */
async function embedPictures(stage: MotionStage, root: HTMLElement, ms: number, missed?: Set<string>): Promise<Map<Element, string> | undefined> {
  const frames = Array.from(root.querySelectorAll<HTMLIFrameElement>('x-embed > iframe')).filter((f) => onScreen(stage, f.closest<HTMLElement>('.dc-slide-host')?.dataset.scene, ms));
  if (!frames.length) return undefined;
  const pics = await snapFrames(frames);
  if (missed) for (const f of frames) if (!pics.has(f)) missed.add(f.closest<HTMLElement>('.dc-slide-host')?.dataset.scene ?? '');
  return pics;
}

export async function exportVideo(stage: MotionStage, root: HTMLElement, req: ExportRequest): Promise<ExportOutcome> {
  const clock = new Clock();
  const outW = Math.max(2, Math.round(req.width ?? stage.width));
  const outH = Math.max(2, Math.round(req.height ?? stage.height));
  const missed = new Set<string>();
  const from = Math.max(0, req.from ?? 0);
  const to = Math.min(stage.duration, req.to ?? stage.duration);
  const whole = from === 0 && to >= stage.duration;
  const fps = Math.max(1, Math.min(120, req.fps ?? stage.fps));
  const audio = req.format !== 'gif' && req.audio?.length ? await clock.time('audio', () => {
    const plan = audioPlan(req.audio!, { from: from / 1000, to: to / 1000 });
    const data = new Map(req.audio!.map((c) => [c.src, c.data]));
    const clips = plan.flatMap((c) => {
      const bytes = data.get(c.src);
      return bytes ? [{ ...c, data: bytes }] : [];
    });
    return mixAudio(clips, (to - from) / 1000);
  }) : null;
  stage.pause();
  // the picture is vector: it is drawn at the file's size, so a small file is not a big one scaled down and a big one is not blown up
  let now = 0;
  const rasterizer = new FrameRasterizer({ width: stage.width, height: stage.height, fontEmbedCSS: req.fontCss ?? '', filter: onlyOnScreen(stage, () => now), clock });
  const cover = whole && req.format !== 'gif' ? req.cover : undefined;
  /** The cover, drawn: a moment of the piece, or a cover scene already mounted at its end. */
  const coverFrame = async (c: CoverSource) => {
    if ('at' in c) {
      now = c.at;
      await clock.time('seek', () => stage.seek(c.at, { painted: false }));
    }
    const [st, holder] = 'at' in c ? [stage, root] : [c.stage, c.root];
    const pics = await clock.time('embeds', () => embedPictures(st, holder, 'at' in c ? c.at : c.stage.duration));
    return rasterizer.begin(holder, pics);
  };
  const prepare = async (ms: number, i = -1) => {
    if (i === 0 && cover && req.coverFirst) return coverFrame(cover);
    now = from + ms;
    // the copy reads computed styles, which hold the new time as soon as it is set; waiting for a paint only costs vsyncs
    await clock.time('seek', () => stage.seek(from + ms, { painted: false }));
    const pics = await clock.time('embeds', () => embedPictures(stage, root, from + ms, missed));
    return rasterizer.begin(root, pics);
  };
  const embeds = () => [...missed].filter(Boolean);
  try {
    if (req.format === 'gif') {
      const g = document.createElement('canvas');
      g.width = outW;
      g.height = outH;
      const ctx = g.getContext('2d', { willReadFrequently: true })!;
      const blob = await encodeGif({
        width: outW,
        height: outH,
        fps,
        duration: to - from,
        signal: req.signal,
        onProgress: req.onProgress,
        async renderFrame(ms) {
          const f = await prepare(ms);
          await clock.time('decode', () => f.ready);
          f.draw(g);
          return clock.time('encode', () => ctx.getImageData(0, 0, outW, outH));
        },
      });
      const frames = Math.max(1, Math.round(((to - from) / 1000) * fps));
      return { blob, container: 'gif', ext: 'gif', mime: 'image/gif', videoCodec: 'gif', audioCodec: null, frames, report: clock.report({ route: 'browser', frames, width: outW, height: outH }), embeds: embeds() };
    }
    // the cover also goes in as the file's cover picture, at the file's size
    let coverArt: Uint8Array | undefined;
    if (cover) {
      const art = document.createElement('canvas');
      art.width = outW;
      art.height = outH;
      const f = await coverFrame(cover);
      await f.ready;
      f.draw(art);
      coverArt = new Uint8Array(await (await canvasPng(art)).arrayBuffer());
    }
    const result = await encodeVideo({
      coverArt,
      width: outW,
      height: outH,
      fps,
      duration: to - from,
      format: req.format,
      quality: req.quality,
      audio: audio ?? undefined,
      clock,
      signal: req.signal,
      onProgress: req.onProgress,
      prepareFrame: prepare,
    });
    return { ...result, embeds: embeds() };
  } finally {
    rasterizer.dispose();
  }
}

/** The cover as a PNG: a moment of the piece, or a cover scene at its end. */
export function exportCover(stage: MotionStage, root: HTMLElement, cover: CoverSource, req: { scale?: number; fontCss?: string }): Promise<Blob> {
  return 'at' in cover ? exportFrame(stage, root, { ...req, t: cover.at }) : exportFrame(cover.stage, cover.root, { ...req, t: cover.stage.duration });
}

/** A frame of the piece as a PNG: the picture at one moment, at the size on screen. */
export async function exportFrame(stage: MotionStage, root: HTMLElement, req: { t: number; scale?: number; fontCss?: string }): Promise<Blob> {
  stage.pause();
  await stage.seek(req.t, { painted: false });
  const pics = await embedPictures(stage, root, req.t);
  const scale = Math.max(1, Math.min(3, req.scale ?? 1));
  const r = new FrameRasterizer({ width: stage.width, height: stage.height, fontEmbedCSS: req.fontCss ?? '', filter: onlyOnScreen(stage, () => req.t) });
  try {
    const f = await r.begin(root, pics);
    await f.ready;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(stage.width * scale);
    canvas.height = Math.round(stage.height * scale);
    f.draw(canvas);
    return canvasPng(canvas);
  } finally {
    r.dispose();
  }
}


// ---------------------------------------------------------------- vector capture

/** Room round an element's box for what it paints outside it (a shadow, a glow). */
const BLEED = 48;
const VEC_CSS = `[data-dc-vec],[data-dc-vec] *{visibility:hidden!important}
[data-dc-vec-on],[data-dc-vec-on] *{visibility:visible!important}
[data-dc-vec-off],[data-dc-vec-off] *{visibility:hidden!important}
[data-dc-vec-up],[data-dc-vec-on]{opacity:1!important}
[data-dc-vec] [data-dc-caret]{visibility:hidden!important}`;
const REPLACED = new Set(['img', 'svg', 'video', 'canvas', 'iframe', 'x-embed', 'x-shape', 'x-icon', 'x-connector', 'input', 'textarea', 'select', 'picture', 'object', 'embed']);

/** A plain box (one background colour, one uniform border, one radius, nothing else painted) as a vector shape; null otherwise. */
function plainShape(el: Element, layers: Set<Element>, w: number, h: number): VectorShape | null {
  if (REPLACED.has(el.tagName.toLowerCase())) return null;
  if (Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) return null;
  if (Array.from(el.children).some((c) => !layers.has(c))) return null;
  const cs = getComputedStyle(el);
  if (cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' || cs.filter !== 'none' || cs.clipPath !== 'none' || (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0)) return null;
  if (cs.getPropertyValue('mask-image') && cs.getPropertyValue('mask-image') !== 'none') return null;
  const sides = ['top', 'right', 'bottom', 'left'].map((s) => ({ w: parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0, style: cs.getPropertyValue(`border-${s}-style`), color: cs.getPropertyValue(`border-${s}-color`) }));
  const drawn = sides.filter((s) => s.w > 0 && s.style !== 'none' && s.style !== 'hidden');
  if (drawn.length && (drawn.length < 4 || drawn.some((s) => s.style !== 'solid' || s.w !== drawn[0].w || s.color !== drawn[0].color))) return null;
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => cs.getPropertyValue(`border-${c}-radius`).trim());
  if (corners.some((c) => c !== corners[0]) || corners[0].includes(' ')) return null;
  let radius = parseFloat(corners[0]) || 0;
  if (corners[0].endsWith('%')) {
    if (Math.abs(w - h) > 0.5) return null;
    radius = (w * radius) / 100;
  }
  return { fill: cs.backgroundColor, radius: Math.min(radius, w / 2, h / 2), ...(drawn.length ? { stroke: { color: drawn[0].color, width: drawn[0].w } } : {}) };
}

/** The painted pixels of a canvas region, trimmed of transparent edges: where they lie (in canvas pixels) or null when nothing is painted. */
function painted(c: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number): { x: number; y: number; w: number; h: number } | null {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const { data } = g.getImageData(x0, y0, w, h);
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: x0 + left, y: y0 + top, w: right - left + 1, h: bottom - top + 1 };
}

/** The pieces a split element was cut into by the runtime (`splitText`), in the planner's order: piece spans, or for lines the word spans grouped by where layout put them. */
function piecesOf(el: Element, by: SplitBy): HTMLElement[][] {
  const spans = Array.from(el.querySelectorAll<HTMLElement>('[data-dc-piece]'));
  if (by !== 'lines') return spans.map((s) => [s]);
  const lines: HTMLElement[][] = [];
  let top: number | null = null;
  for (const s of spans) {
    if (top == null || Math.abs(s.offsetTop - top) > 1) {
      lines.push([]);
      top = s.offsetTop;
    }
    lines[lines.length - 1].push(s);
  }
  return lines;
}

/** Change a leaf's one text node for a moment (a state change's picture), and give back how to undo it. */
function withText(el: Element, text: string): () => void {
  const node = el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE && el.childNodes.length === 1 ? (el.firstChild as Text) : null;
  if (node) {
    const was = node.nodeValue;
    node.nodeValue = text;
    return () => void (node.nodeValue = was);
  }
  const was = el.textContent ?? '';
  el.textContent = text;
  return () => void (el.textContent = was);
}

/**
 * Every scene measured for the vector exports (`@dc/core` motionVector): the
 * animations cancelled so the page is as written, the model planned from the
 * page's own element list (magic moves from the boxes measured here, recorded in
 * the capture), then each layer's box, written opacity, and a plain box's shape
 * or a picture of what it paints itself (its animated descendants hidden, its
 * ancestors' opacity left out). A split element gets one picture per piece and
 * a state change one picture per text; path targets and line counts are
 * measured. The stage is sought back to `back` afterwards.
 */
export async function exportLayers(stage: MotionStage, req: { scale?: number; fontCss?: string; back?: number }): Promise<VectorCapture> {
  const scale = Math.max(1, Math.min(4, req.scale ?? 1));
  stage.pause();
  stage.clear();
  const style = document.createElement('style');
  style.textContent = VEC_CSS;
  document.head.appendChild(style);
  const hosts = stage.parts.map((p) => [p.host, p.host.style.visibility] as const);
  const scenes: VectorCapture['scenes'] = stage.parts.map((part) => ({ id: part.id, elements: part.elements, layers: [] }));
  try {
    // the model the writers will rebuild: the page's element lists, and magic moves read from this page
    const scaleOf = (section: HTMLElement) => {
      const r = section.getBoundingClientRect();
      return { r, k: r.width / (section.offsetWidth || stage.width) || 1 };
    };
    const model = vectorModel({ formats: { [stage.format]: { size: [stage.width, stage.height] } }, fps: stage.fps, speed: stage.speed }, { format: stage.format, scenes }, (sceneId, _side, index) => {
      const i = stage.parts.findIndex((p) => p.id === sceneId);
      const section = stage.parts[i].els[0] as HTMLElement;
      const { r, k } = scaleOf(section);
      const snap = snapshot(stage.parts[i].els[index], r, k);
      (scenes[i].magic ??= {})[index] = snap;
      return snap;
    });
    for (const [si, part] of stage.parts.entries()) {
      for (const [h] of hosts) h.style.visibility = h === part.host ? 'visible' : 'hidden';
      const section = part.els[0] as HTMLElement;
      const scene = model.scenes[si];
      const out = scenes[si];
      const indexes = vectorLayerIndexes(scene.plan, part.els.length);
      const set = new Set(indexes.map((i) => part.els[i]));
      const page = section.getBoundingClientRect();
      const W = section.offsetWidth || stage.width;
      const H = section.offsetHeight || stage.height;
      // the section may be drawn scaled (the editor shrinks its frame): everything is read back in the scene's own px
      const k = page.width ? page.width / W : 1;
      // what only layout knows: where each path goes, how many lines a split by lines makes
      for (const p of scene.plan.plans) {
        if (p.kind === 'path' && p.path) {
          for (const stop of p.path.stops) {
            const off = pathOffset(part.els[p.index], section, stop.target, p.path.anchor);
            if (off) (out.paths ??= []).push({ index: p.index, target: stop.target, anchor: p.path.anchor, ...off });
          }
        }
        if (p.pieces?.by === 'lines' && p.pieces.count == null) (out.lines ??= {})[p.index] = piecesOf(part.els[p.index], 'lines').length;
        // the camera frames boxes (the section's is the frame); a morph goes from its box to its target's
        const need = p.kind === 'camera' ? [0, ...(p.camera?.shots ?? []).map((sh) => sh.index)] : p.morph ? [p.index, p.morph.target] : p.kind === 'screen' ? [0, p.index] : [];
        for (const i of need) {
          if (i == null || out.boxes?.[i]) continue;
          const b = layoutBox(part.els[i], section);
          if (b) (out.boxes ??= {})[i] = b;
        }
      }
      const rasterizer = new FrameRasterizer({ width: W, height: H, fontEmbedCSS: req.fontCss ?? '' });
      const boxOf = (els: Element[]): [number, number, number, number] => {
        const rs = els.map((e) => e.getBoundingClientRect());
        const x0 = Math.min(...rs.map((r) => r.left)), y0 = Math.min(...rs.map((r) => r.top));
        const x1 = Math.max(...rs.map((r) => r.right)), y1 = Math.max(...rs.map((r) => r.bottom));
        return [(x0 - page.left) / k, (y0 - page.top) / k, (x1 - x0) / k, (y1 - y0) / k];
      };
      /** A picture of what `on` paints itself (`off` hidden inside it), cropped round `box`. */
      const picture = async (on: Element[], off: Element[], box: [number, number, number, number], whole: boolean): Promise<VectorLayer['image']> => {
        section.setAttribute('data-dc-vec', '');
        for (const e of on) e.setAttribute('data-dc-vec-on', '');
        for (const x of off) x.setAttribute('data-dc-vec-off', '');
        const up: Element[] = [];
        for (let p = on[0].parentElement; p && section.contains(p); p = p.parentElement) up.push(p), p.setAttribute('data-dc-vec-up', '');
        let canvas: HTMLCanvasElement;
        try {
          const frame = await rasterizer.begin(section);
          await frame.ready;
          canvas = document.createElement('canvas');
          canvas.width = Math.round(W * scale);
          canvas.height = Math.round(H * scale);
          frame.draw(canvas);
        } finally {
          section.removeAttribute('data-dc-vec');
          for (const e of on) e.removeAttribute('data-dc-vec-on');
          for (const x of off) x.removeAttribute('data-dc-vec-off');
          for (const p of up) p.removeAttribute('data-dc-vec-up');
        }
        const clampX = (v: number) => Math.max(0, Math.min(canvas.width, Math.round(v * scale)));
        const clampY = (v: number) => Math.max(0, Math.min(canvas.height, Math.round(v * scale)));
        const area = whole ? painted(canvas, 0, 0, canvas.width, canvas.height) : painted(canvas, clampX(box[0] - BLEED), clampY(box[1] - BLEED), clampX(box[0] + box[2] + BLEED), clampY(box[1] + box[3] + BLEED));
        if (!area) return undefined;
        const cut = document.createElement('canvas');
        cut.width = area.w;
        cut.height = area.h;
        cut.getContext('2d')!.drawImage(canvas, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
        return { x: area.x / scale, y: area.y / scale, w: area.w / scale, h: area.h / scale, src: cut.toDataURL('image/png') };
      };
      try {
        for (const index of indexes) {
          const el = part.els[index];
          let parent = -1;
          for (let p = el.parentElement; p && index !== 0; p = p.parentElement) {
            if (set.has(p)) {
              parent = part.els.indexOf(p);
              break;
            }
          }
          const box: [number, number, number, number] = index === 0 ? [0, 0, W, H] : boxOf([el]);
          const split = scene.plan.plans.find((p) => p.index === index && p.pieces)?.pieces;
          const pieces = split ? piecesOf(el, split.by) : [];
          const texts = [...new Set(scene.plan.plans.filter((p) => p.index === index && p.kind === 'to' && p.text != null).map((p) => p.text!))];
          const layer: VectorLayer = { index, parent, box, opacity: Number(getComputedStyle(el).opacity) || 0 };
          const shape = !pieces.length && !texts.length && box[2] > 0 && box[3] > 0 ? plainShape(el, set, box[2], box[3]) : null;
          if (shape) {
            const fill = shape.fill && !/rgba\([^)]*,\s*0\)$|transparent/.test(shape.fill);
            if (fill || shape.stroke) layer.shape = shape;
          } else {
            // only this layer's own paint: everything else hidden (visibility keeps the layout), its ancestors at full opacity
            const off = [...part.els.filter((x) => x !== el && set.has(x) && el.contains(x)), ...pieces.flat()];
            const image = await picture([el], off, box, index === 0);
            if (image) layer.image = image;
          }
          if (texts.length) layer.state = null;
          out.layers.push(layer);
          // one picture per piece, under the element; one per text a state change puts in its place
          for (const [i, spans] of pieces.entries()) {
            const pbox = boxOf(spans);
            const image = await picture(spans, [], pbox, false);
            out.layers.push({ index, parent: index, piece: i, box: pbox, opacity: 1, ...(image ? { image } : {}) });
          }
          for (const text of texts) {
            const undo = withText(el, text);
            try {
              const tbox = boxOf([el]);
              const image = await picture([el], [], tbox, false);
              out.layers.push({ index, parent, state: text, box: tbox, opacity: layer.opacity, ...(image ? { image } : {}) });
            } finally {
              undo();
            }
          }
        }
      } finally {
        rasterizer.dispose();
      }
    }
  } finally {
    style.remove();
    for (const [h, v] of hosts) h.style.visibility = v;
    await stage.seek(req.back ?? 0);
  }
  return { format: stage.format, size: [stage.width, stage.height], scale, scenes };
}

(window as unknown as { dcMotionExport: unknown }).dcMotionExport = { exportVideo, exportFrame, exportCover, exportLayers };
