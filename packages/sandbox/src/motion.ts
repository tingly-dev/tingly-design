/**
 * The motion runtime (phase 0 spike, see .design/motion.md). It lays a
 * project's scenes out for one format and turns their timing attributes into
 * paused Web Animations on a single clock, so `seek(t)` shows exactly frame t.
 * The renderer, the HTML player and (later) the editor stage all use it.
 *
 * window.dcMotion.mount({ motion, scenes, format, root }) → Promise<MotionStage>
 */
import { resolveSrc, urlsAgainst } from './urls';
import { CONTENT_FILE, contentValues, fillContent, parseContent, TRANSITION_EASING, attrsForFormat, boardFrameDoc, fxMarkup, isFxEmbed, boardSize, coverFit, drawSlideArt, embedProps, isBoardEmbedPath, parseDcProps, faceMarkup, motionTimeline, sceneBaseCss, sceneGridOf, CIRCLE_K, speedOf, SLIDE_BASE_CSS, type DeckJson, type MotionJson, type SceneWindow, type VectorCapture } from '@dc/core';
import { animateScene, magicElementsOf, sceneElementsOf, SEEK_BRIDGE, type SceneAnim } from './sceneAnim';
import { planMagicMoves, playMagicMoves, type MagicHost } from './magicSnapshot';
import type { CoverSource, ExportOutcome, ExportRequest, MotionStage } from './motionTypes';
import type { AudioFileClip } from '@dc/export';

export interface MountOptions {
  motion: MotionJson;
  /** Scene id → the scene file's source. */
  scenes: Record<string, string>;
  format?: string;
  root: HTMLElement;
  /** Overrides motion.json's speed (a preview at 2×, a render at another pace). */
  speed?: number;
  /** Where the project's files are served: relative src and url() (uploads/…) resolve against it. */
  base?: string;
  /** Artboards the scenes embed (`<x-embed src="uploads/…/X.dc.html">`) and the siblings they mount, by path; and an adopted piece's `content.json`, whose words the scenes show. */
  files?: Record<string, string>;
  /** Where those artboards' runtime comes from: its URL (default: runtime.js beside this script) or its text, for a page that stands alone. */
  boardRuntime?: { src: string } | { inline: string };
}

/** The folder this script was loaded from, where runtime.js sits too. */
const SCRIPT_DIR = (() => {
  try {
    return new URL('.', (document.currentScript as HTMLScriptElement | null)?.src ?? location.href).href;
  } catch {
    return '';
  }
})();


interface Embed {
  frame: HTMLIFrameElement;
  sceneStart: number;
  ready: Promise<void>;
}

// the embed answers the exporter's request for a picture of itself (@dc/export frameSnap)
const EMBED_HEAD = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}</style><script>${__DC_SNAP__.replace(/<\/(script)/gi, '<\\/$1')}</script>`;

let seekCounter = 0;

/** The file this script was loaded from, so the exporter beside it can be fetched when needed. */
const SELF = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.src : undefined;
type FrameRequest = { t: number; scale?: number; fontCss?: string };
type Exporter = {
  exportVideo: (stage: MotionStage, root: HTMLElement, req: ExportRequest) => Promise<ExportOutcome>;
  exportFrame: (stage: MotionStage, root: HTMLElement, req: FrameRequest) => Promise<Blob>;
  exportCover: (stage: MotionStage, root: HTMLElement, cover: CoverSource, req: Omit<FrameRequest, 't'>) => Promise<Blob>;
  exportLayers: (stage: MotionStage, req: LayersRequest) => Promise<VectorCapture>;
};
type LayersRequest = { scale?: number; fontCss?: string; back?: number };
let exporter: Promise<Exporter> | null = null;

/** The exporter (video and picture), fetched on first use: it carries the encoders, which a player never needs. */
function loadExporter(): Promise<Exporter> {
  const w = window as unknown as { dcMotionExport?: Exporter };
  exporter ??= new Promise((resolve, reject) => {
    if (w.dcMotionExport) return resolve(w.dcMotionExport);
    if (!SELF) return reject(new Error('the exporter is not loaded'));
    const el = document.createElement('script');
    el.src = SELF.replace(/[^/]*$/, 'export.js');
    el.onload = () => (w.dcMotionExport ? resolve(w.dcMotionExport) : reject(new Error('the exporter did not start')));
    el.onerror = () => ((exporter = null), reject(new Error('the exporter could not be loaded')));
    document.head.appendChild(el);
  });
  return exporter;
}
const exportVideo = async (stage: MotionStage, root: HTMLElement, req: ExportRequest) => (await loadExporter()).exportVideo(stage, root, req);
const exportFrame = async (stage: MotionStage, root: HTMLElement, req: FrameRequest) => (await loadExporter()).exportFrame(stage, root, req);
const exportCover = async (stage: MotionStage, root: HTMLElement, cover: CoverSource, req: Omit<FrameRequest, 't'>) => (await loadExporter()).exportCover(stage, root, cover, req);
/** Every scene measured for the Lottie and SVG writers (`@dc/core` motionVector). */
const exportLayers = async (stage: MotionStage, req: LayersRequest) => (await loadExporter()).exportLayers(stage, req);

export async function mount(opts: MountOptions): Promise<MotionStage> {
  const { motion, root } = opts;
  const formats = Object.keys(motion.formats);
  const format = opts.format && motion.formats[opts.format] ? opts.format : formats[0];
  const [W, H] = motion.formats[format].size;
  const speed = speedOf(opts.speed ?? motion.speed);
  root.innerHTML = '';
  root.classList.add('dc-motion-root');

  const style = document.createElement('style');
  style.textContent =
    sceneBaseCss(W, H, SLIDE_BASE_CSS) +
    `.dc-motion-root{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${motion.background ?? '#000'}}` +
    `.dc-motion-root>.dc-slide-host{position:absolute;left:0;top:0;visibility:hidden}` +
    `.dc-slide-host x-embed>iframe{display:block;width:100%;height:100%;border:0;background:transparent}`;
  root.appendChild(style);
  const faces = faceMarkup({ faces: motion.faces ?? {} } as DeckJson);
  const faceLinks: Promise<unknown>[] = [];
  if (faces) {
    const tpl = document.createElement('template');
    tpl.innerHTML = faces;
    for (const n of Array.from(tpl.content.childNodes)) {
      if (n instanceof HTMLLinkElement) faceLinks.push(new Promise((r) => ((n.onload = r), (n.onerror = r))));
      document.head.appendChild(n);
    }
  }

  // an adopted piece: its words come from content.json (.design/content-i18n.md §13)
  const content = contentOf(opts);
  const sceneHtml = (id: string) => (content ? fillContent(opts.scenes[id], content) : opts.scenes[id]);

  // read each scene's section (in this format) to learn durations and transitions first
  const parsed = motion.order
    .filter((id) => opts.scenes[id] != null)
    .map((id) => {
      const tpl = document.createElement('template');
      tpl.innerHTML = drawSlideArt(sceneHtml(id));
      const section = tpl.content.querySelector('section') ?? document.createElement('section');
      section.querySelectorAll('aside').forEach((a) => a.remove());
      applyFormat(section, format, formats);
      if (opts.base) resolveUrls(section, opts.base);
      return { id, section };
    });
  const timeline = motionTimeline(
    parsed.map(({ id, section }) => ({ id, duration: section.getAttribute('data-duration') ?? undefined, transition: section.getAttribute('data-transition') ?? undefined })),
  );

  const hosts: { host: HTMLElement; win: SceneWindow; section: HTMLElement; els: Element[] }[] = [];
  const anims: SceneAnim[] = [];
  const parts: MotionStage['parts'] = [];
  // the scene transitions, kept here: a cancelled animation leaves getAnimations(), and `clear` cancels them
  const transitions: Animation[] = [];
  const embeds: Embed[] = [];
  const issues: MotionStage['issues'] = [];
  const effectErrors: MotionStage['effectErrors'] = [];

  parsed.forEach(({ id, section }, i) => {
    const win = timeline.scenes[i];
    const host = document.createElement('div');
    host.className = 'dc-slide-host';
    host.dataset.scene = id;
    root.appendChild(host);
    // embeds keep their markup as a string; what's inside them is not part of the scene's DOM
    const embedHtml = new Map<Element, string>();
    for (const x of Array.from(section.querySelectorAll('x-embed'))) {
      // a built-in effect (data-fx) is handed the preset's markup
      const fx = x.getAttribute('data-fx');
      embedHtml.set(x, fx !== null && isFxEmbed({ 'data-fx': fx }, x.innerHTML) ? (fxMarkup(fx) ?? '') : x.innerHTML);
      x.innerHTML = '';
    }
    host.appendChild(section);

    const els = [section, ...Array.from(section.querySelectorAll('*'))];
    // read before the runtime splits text into pieces: the list the planner reads from the source
    const elements = sceneElementsOf(els);
    const anim = animateScene(els, win.start, win.duration, sceneGridOf(motion.grid, win.start, speedOf(motion.speed)));
    parts.push({ id, host, els, elements, duration: win.duration });
    for (const is of anim.issues) issues.push({ scene: id, level: is.level, message: `<${els[is.index].tagName.toLowerCase()}> ${is.message}` });
    anims.push(anim);
    for (const [x, html] of embedHtml) {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('title', 'embed');
      const src = x.getAttribute('src') ?? '';
      if (isBoardEmbedPath(src)) {
        const board = mountBoard(x as HTMLElement, frame, src, opts);
        if (board) embeds.push({ frame, sceneStart: win.start, ready: board });
        continue;
      }
      const seekable = x.hasAttribute('data-seek');
      const ready = seekable
        ? new Promise<void>((resolve) => {
            const onMsg = (e: MessageEvent) => {
              if (e.source === frame.contentWindow && e.data?.dcMotion === 'embed-ready') {
                window.removeEventListener('message', onMsg);
                resolve();
              }
            };
            window.addEventListener('message', onMsg);
            setTimeout(resolve, 3000);
          })
        : Promise.resolve();
      // a shader layer that cannot draw says why: the editor words it, the piece plays on without the layer
      if (seekable) {
        window.addEventListener('message', (e) => {
          if (e.source !== frame.contentWindow || e.data?.dcMotion !== 'effect-error') return;
          // a built-in effect draws its CSS version when WebGL2 is off: say so, not that it is gone
          const code = String(e.data.code ?? '');
          const err = { scene: id, code: e.data.fallback && code === 'no-webgl2' ? 'fallback' : code, detail: String(e.data.detail ?? '') };
          effectErrors.push(err);
          window.parent.postMessage({ dcm: 'effect-error', ...err }, '*');
        });
      }
      const markup = html + (seekable ? SEEK_BRIDGE : '');
      if (/^https?:/.test(SCRIPT_DIR)) {
        // the stage's own CSP forbids inline scripts and a srcdoc frame inherits it, so a shader's runtime never ran:
        // the embed lives in its own page (inline scripts, no network) and is handed its markup once it is up, as in slides
        frame.src = `${SCRIPT_DIR}embed.html`;
        const onUp = (e: MessageEvent) => {
          if (e.source !== frame.contentWindow || e.data?.dcEmbed !== 'ready') return;
          window.removeEventListener('message', onUp);
          frame.contentWindow?.postMessage({ dcEmbed: 'html', html: markup }, '*');
        };
        window.addEventListener('message', onUp);
      } else frame.srcdoc = EMBED_HEAD + markup;
      x.appendChild(frame);
      if (seekable) embeds.push({ frame, sceneStart: win.start, ready });
    }
    hosts.push({ host, win, section: section as HTMLElement, els });
  });

  // scene transitions: the next scene comes in over the one leaving
  hosts.forEach(({ win }, i) => {
    const next = hosts[i + 1];
    if (!next || win.transition.kind === 'cut') return;
    const at = next.win.start;
    const opts2: KeyframeAnimationOptions = { delay: at, duration: win.transition.duration, easing: win.transition.easing ?? TRANSITION_EASING, fill: 'both' };
    if (win.transition.kind === 'push') {
      transitions.push(next.host.animate([{ transform: `translateX(${W}px)` }, { transform: 'translateX(0px)' }], opts2));
      transitions.push(hosts[i].host.animate([{ transform: 'translateX(0px)' }, { transform: `translateX(${-W}px)` }], { ...opts2, fill: 'forwards' }));
    } else if (win.transition.kind === 'wipe') {
      // a mask moves, nothing is shifted: the next scene is uncovered from the left
      transitions.push(next.host.animate([{ clipPath: 'inset(0px 100% 0px 0px)' }, { clipPath: 'inset(0px 0% 0px 0px)' }], opts2));
    } else if (win.transition.kind === 'iris') {
      transitions.push(next.host.animate([{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: `circle(${Math.round(100 * CIRCLE_K * 1000) / 1000}% at 50% 50%)` }], opts2));
    } else {
      // fade, and a magic move's crossfade under the elements it carries (added once the layout is final)
      transitions.push(next.host.animate([{ opacity: 0 }, { opacity: 1 }], opts2));
    }
    for (const a of transitions) a.pause();
  });

  await Promise.all(embeds.map((e) => e.ready));
  // a GIF is read before the first frame so that every seek shows the frame its time calls for
  await Promise.all(anims.map((a) => a.ready));
  anims.forEach((a, i) => {
    for (const is of a.late) issues.push({ scene: parsed[i].id, level: is.level, message: `<img> ${is.message}` });
  });
  await Promise.all(faceLinks);
  await loadFonts(root);
  const magicAnims = magicMoves();

  let raf = 0;
  const stage: MotionStage = {
    format,
    width: W,
    height: H,
    fps: motion.fps,
    duration: timeline.duration / speed,
    speed,
    scenes: timeline.scenes,
    issues,
    effectErrors,
    async seek(ms, o) {
      const t = Math.max(0, Math.min(ms * speed, timeline.duration));
      setTime(t, undefined, o?.at);
      redraw();
      await Promise.all([...liveAt(t).map((e) => seekEmbed(e.frame, t - e.sceneStart)), ...anims.map((a) => a.settled())]);
      // the frame after next is the first one painted with the new time on every layer
      if (o?.painted !== false) await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
    },
    async poster(at) {
      const all = new Set(parts.flatMap((p) => p.els));
      setTime(0, all, (el) => at(el));
      redraw();
      await Promise.all(anims.map((a) => a.settled()));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
    },
    play(from, onTime) {
      cancelAnimationFrame(raf);
      const t0 = performance.now() - (from ?? 0);
      const tick = () => {
        let t = (performance.now() - t0) * speed;
        if (t > timeline.duration) {
          if (!motion.loop) {
            setTime(timeline.duration);
            onTime?.(timeline.duration / speed);
            return;
          }
          t %= timeline.duration;
        }
        setTime(t);
        // only the embeds on screen: one that is not sought lets its WebGL context go
        for (const e of liveAt(t)) e.frame.contentWindow?.postMessage({ dcMotion: 'seek', t: t - e.sceneStart, n: -1 }, '*');
        onTime?.(t / speed);
        raf = requestAnimationFrame(tick);
      };
      tick();
    },
    pause() {
      cancelAnimationFrame(raf);
    },
    destroy() {
      cancelAnimationFrame(raf);
      root.innerHTML = '';
    },
    parts,
    clear() {
      cancelAnimationFrame(raf);
      for (const a of anims) a.pause();
      for (const a of transitions) a.cancel();
      for (const a of magicAnims) a.cancel();
    },
  };

  /** The embeds whose scene is on screen at authored time `t`. */
  function liveAt(t: number) {
    return embeds.filter((e) => {
      const h = hosts.find((h) => h.win.start === e.sceneStart);
      return h && t >= h.win.start && t <= h.win.start + h.win.duration;
    });
  }

  /**
   * Draw the scenes on screen afresh, so a sought frame is the same whatever was shown before it.
   * Under a scale (the camera, a scaled section or element) Chrome re-rasters only the part of a
   * layer that changed and keeps the rest from the frame before, and a blurred shadow clipped to
   * that part comes out a little different from the same frame drawn whole (`check --snapshots`'
   * seek check, test/seekRaster.test.ts). Taking each section out of the layout for a moment gives
   * it new layers, rastered whole. Script animations, embeds and their frames are kept. Only on
   * seek (renders, exports, the check): live playback changes every frame anyway.
   */
  function redraw() {
    const shown = hosts.filter((h) => h.host.style.visibility === 'visible');
    const display = shown.map((h) => h.section.style.display);
    for (const h of shown) h.section.style.display = 'none';
    void root.offsetWidth;
    shown.forEach((h, i) => (h.section.style.display = display[i]));
  }

  function setTime(t: number, rest?: ReadonlySet<Element>, at?: (el: Element) => number | undefined) {
    for (const a of anims) a.setTime(t, rest, at);
    // scene transitions are on the hosts
    for (const a of transitions) a.currentTime = t;
    for (const a of magicAnims) a.currentTime = t;
    for (const { host, win } of hosts) {
      const last = win === timeline.scenes[timeline.scenes.length - 1];
      const on = t >= win.start && (t < win.start + win.duration || (last && t <= win.start + win.duration));
      host.style.visibility = on ? 'visible' : 'hidden';
    }
  }

  /**
   * Magic moves (core motionMagic.ts): pair the elements of each magic transition, measure both copies with
   * every animation set aside (the layout and look as written) and carry each pair across the overlap.
   */
  function magicMoves(): Animation[] {
    const jobs = hosts.flatMap((h, i) => (h.win.transition.kind === 'magic' && hosts[i + 1] ? [[h, hosts[i + 1]] as const] : []));
    if (!jobs.length) return [];
    const all = root.getAnimations({ subtree: true });
    const effects = all.map((a) => a.effect);
    for (const a of all) a.effect = null;
    // the element lists as read before any text was split, the ones the vector capture plans from too
    const magicHost = (h: (typeof hosts)[number]): MagicHost => ({ win: h.win, els: h.els, elements: parts.find((p) => p.host === h.host)?.elements ?? magicElementsOf(h.els) });
    const byHost = new Map(hosts.map((h) => [h, magicHost(h)]));
    const planned = planMagicMoves(
      jobs.map(([a, b]) => [byHost.get(a)!, byHost.get(b)!] as const),
      W,
    );
    for (const { a, b, plan } of planned) {
      for (const is of plan.issues) {
        const h = is.scene === 'out' ? a : b;
        issues.push({ scene: h.win.id, level: is.level, message: `<${h.els[is.index].tagName.toLowerCase()}> ${is.message}` });
      }
    }
    all.forEach((a, i) => (a.effect = effects[i]));
    return playMagicMoves(planned);
  }

  await stage.seek(0);
  return stage;
}


/**
 * Load every face the scenes use before the first frame. `document.fonts.ready`
 * alone resolves before a face is first needed, and hidden scenes need none
 * yet, so early frames would be drawn in the fallback font.
 */
async function loadFonts(root: HTMLElement) {
  const specs = new Map<string, string>();
  for (const el of Array.from(root.querySelectorAll('section, section *'))) {
    const text = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim();
    if (!text) continue;
    const cs = getComputedStyle(el);
    const spec = `${cs.fontStyle} ${cs.fontWeight} 16px ${cs.fontFamily}`;
    specs.set(spec, (specs.get(spec) ?? '') + text);
  }
  await Promise.all(Array.from(specs, ([spec, text]) => document.fonts.load(spec, text).catch(() => [])));
  await document.fonts.ready;
}

/** Rewrite an element tree's attributes for one format; drop what the format leaves out. */
function applyFormat(section: Element, format: string, formats: string[]) {
  for (const el of [section, ...Array.from(section.querySelectorAll('*'))]) {
    if (!el.isConnected && el !== section && !section.contains(el)) continue;
    const attrs = Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value]));
    const next = attrsForFormat(attrs, format, formats);
    if (!next) {
      el.remove();
      continue;
    }
    for (const name of Object.keys(attrs)) if (!(name in next)) el.removeAttribute(name);
    for (const [k, v] of Object.entries(next)) if (attrs[k] !== v) el.setAttribute(k, v);
  }
}

/** Point relative image paths and url()s at the project's files, as the editing stage does. */
function resolveUrls(section: Element, base: string) {
  for (const el of [section, ...Array.from(section.querySelectorAll('*'))]) {
    for (const name of ['src', 'poster', 'href']) {
      // an artboard embed's src names a project file the frame is handed, not a URL
      if (name === 'src' && el.tagName.toLowerCase() === 'x-embed') continue;
      const v = el.getAttribute(name);
      if (v === null || (name === 'href' && el.tagName.toLowerCase() !== 'image')) continue;
      const r = resolveSrc(v, base) as string;
      if (r !== v) el.setAttribute(name, r);
    }
    const style = el.getAttribute('style');
    if (style) {
      const r = urlsAgainst(style, base);
      if (r !== style) el.setAttribute('style', r);
    }
  }
}

/** content.json's values for an adopted piece (handed in `files`), or nothing: a single-language piece is played as written. */
function contentOf(opts: MountOptions): Record<string, unknown> | undefined {
  const text = opts.files?.[CONTENT_FILE];
  return text === undefined ? undefined : contentValues(parseContent(text));
}

/**
 * An artboard embed: the artboard runtime in the frame, given the artboard and
 * the embed's tweaks once it is up, scaled to cover the embed. Resolves when it
 * can be sought (a still artboard never asks to be, so the wait is short).
 */
function mountBoard(x: HTMLElement, frame: HTMLIFrameElement, src: string, opts: MountOptions): Promise<void> | null {
  const files = opts.files ?? {};
  const source = files[src];
  if (source === undefined) return null;
  const size = boardSize(parseDcProps(source)) ?? [1280, 720];
  const box: [number, number] = [x.offsetWidth || parseFloat(x.style.width) || size[0], x.offsetHeight || parseFloat(x.style.height) || size[1]];
  const fit = coverFit(size, box);
  x.style.overflow = 'hidden';
  frame.style.cssText = `position:absolute;left:0;top:0;width:${size[0]}px;height:${size[1]}px;border:0;background:transparent;transform:translate(${fit.x}px,${fit.y}px) scale(${fit.scale});transform-origin:0 0`;
  const ready = new Promise<void>((resolve) => {
    let rendered = false;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      if (e.data?.dc === 'ready' && !rendered) {
        rendered = true;
        frame.contentWindow?.postMessage({ dc: 'render', file: src, source, files, props: embedProps(x.getAttribute('data-props') ?? undefined), mode: 'play', selected: null, base: opts.base, content: contentOf(opts) }, '*');
        // a still artboard never says embed-ready: give it a moment to draw
        setTimeout(resolve, 600);
      } else if (e.data?.dcMotion === 'embed-ready') {
        window.removeEventListener('message', onMsg);
        resolve();
      }
    };
    window.addEventListener('message', onMsg);
    setTimeout(resolve, 5000);
  });
  frame.srcdoc = boardFrameDoc(opts.boardRuntime ?? { src: `${SCRIPT_DIR}runtime.js` });
  x.appendChild(frame);
  return ready;
}

function seekEmbed(frame: HTMLIFrameElement, t: number): Promise<void> {
  const n = ++seekCounter;
  return new Promise((resolve) => {
    const onMsg = (e: MessageEvent) => {
      if (e.source === frame.contentWindow && e.data?.dcMotion === 'seeked' && e.data.n === n) finish();
    };
    // generous: an effect builds its WebGL context on its first seek, which a software renderer takes a while over
    const timer = setTimeout(finish, 5000);
    function finish() {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve();
    }
    window.addEventListener('message', onMsg);
    frame.contentWindow?.postMessage({ dcMotion: 'seek', t: Math.max(0, t), n }, '*');
  });
}

(window as unknown as { dcMotion: unknown }).dcMotion = { mount, exportVideo, exportLayers };

/**
 * In the editor the runtime runs in a sandboxed frame (`sandboxDoc(origin, 'motion')`)
 * and the editor drives it over postMessage: load a project, seek, play, pause.
 */
/** The cover the host asks for: a moment of the piece in authored ms (before speed), or a cover scene's source. */
type CoverSpec = { at: number } | { scene: string; html: string };

type HostMsg =
  | { dcm: 'load'; motion: MotionJson; scenes: Record<string, string>; files?: Record<string, string>; format?: string; speed?: number; at?: number | 'end' | 'still'; base?: string }
  | { dcm: 'seek'; t: number }
  | { dcm: 'play'; from?: number }
  | { dcm: 'pause' }
  | ({ dcm: 'export'; id: string; fontCss?: string; audio?: AudioFileClip[]; cover?: CoverSpec; coverFirst?: boolean } & Pick<ExportRequest, 'format' | 'width' | 'height' | 'fps' | 'quality' | 'from' | 'to'>)
  | { dcm: 'cover'; id: string; cover: CoverSpec; scale?: number; fontCss?: string }
  | { dcm: 'export-cancel'; id: string }
  | { dcm: 'snapshot'; id: string; t: number; scale?: number; fontCss?: string }
  | { dcm: 'layers'; id: string; scale?: number; fontCss?: string; back?: number };

if (typeof document !== 'undefined' && document.getElementById('dc-app') && window.parent !== window) {
  const root = document.getElementById('dc-app') as HTMLElement;
  let stage: MotionStage | null = null;
  let stageBox: HTMLElement | null = null;
  let loading = 0;
  const exporting = new Map<string, AbortController>();
  const post = (m: Record<string, unknown>) => window.parent.postMessage(m, '*');
  let loaded: Extract<HostMsg, { dcm: 'load' }> | null = null;
  /**
   * Runs `fn` with the cover ready to draw: a moment of the loaded piece, or the cover scene
   * mounted out of sight in the same format (taken away after), drawn at its end.
   */
  const withCover = async <T>(spec: CoverSpec | undefined, fn: (c: CoverSource | undefined) => Promise<T>): Promise<T> => {
    if (!spec || !stage) return fn(undefined);
    if ('at' in spec) return fn({ at: Math.max(0, Math.min(stage.duration, spec.at / stage.speed)) });
    if (!loaded) return fn(undefined);
    // out of sight by its wrapper, not by visibility: the picture copies the computed style of what it draws
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;left:-100000px;top:0';
    const box = document.createElement('div');
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    let c: MotionStage | null = null;
    try {
      c = await mount({ motion: { ...loaded.motion, order: [spec.scene] }, scenes: { [spec.scene]: spec.html }, files: loaded.files, format: loaded.format, root: box, base: loaded.base });
      await c.seek(c.duration);
      return await fn({ stage: c, root: box });
    } finally {
      c?.destroy();
      wrap.remove();
    }
  };
  window.addEventListener('message', async (e: MessageEvent) => {
    if (e.source !== window.parent) return;
    const m = e.data as HostMsg;
    if (!m || typeof m !== 'object' || !('dcm' in m)) return;
    if (m.dcm === 'export-cancel') {
      exporting.get(m.id)?.abort();
    } else if (m.dcm === 'export') {
      if (!stage) return post({ dcm: 'export-error', id: m.id, code: 'no-stage' });
      const ctl = new AbortController();
      exporting.set(m.id, ctl);
      const req: ExportRequest = { format: m.format, width: m.width, height: m.height, fps: m.fps, quality: m.quality, from: m.from, to: m.to, fontCss: m.fontCss, audio: m.audio, coverFirst: m.coverFirst, signal: ctl.signal, onProgress: (done, total) => post({ dcm: 'export-progress', id: m.id, done, total }) };
      try {
        const s = stage;
        const r = await withCover(m.cover, (cover) => exportVideo(s, stageBox!, { ...req, cover }));
        const { blob, ...rest } = r;
        post({ dcm: 'exported', id: m.id, blob, ...rest });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        post({ dcm: 'export-error', id: m.id, code: name === 'AbortError' ? 'aborted' : name === 'NoEncoderError' ? 'no-encoder' : 'failed', message: err instanceof Error ? err.message : String(err) });
      } finally {
        exporting.delete(m.id);
      }
    } else if (m.dcm === 'snapshot') {
      if (!stage) return post({ dcm: 'snapshot-error', id: m.id, message: 'nothing is loaded' });
      try {
        post({ dcm: 'snapshot-done', id: m.id, blob: await exportFrame(stage, stageBox!, { t: m.t, fontCss: m.fontCss }) });
      } catch (err) {
        post({ dcm: 'snapshot-error', id: m.id, message: err instanceof Error ? err.message : String(err) });
      }
    } else if (m.dcm === 'layers') {
      if (!stage) return post({ dcm: 'layers-error', id: m.id, message: 'nothing is loaded' });
      try {
        post({ dcm: 'layers-done', id: m.id, capture: await exportLayers(stage, { scale: m.scale, fontCss: m.fontCss, back: m.back }) });
      } catch (err) {
        post({ dcm: 'layers-error', id: m.id, message: err instanceof Error ? err.message : String(err) });
      }
    } else if (m.dcm === 'cover') {
      if (!stage) return post({ dcm: 'snapshot-error', id: m.id, message: 'nothing is loaded' });
      try {
        const s = stage;
        const blob = await withCover(m.cover, async (c) => (c ? exportCover(s, stageBox!, c, { scale: m.scale, fontCss: m.fontCss }) : exportFrame(s, stageBox!, { t: 0, scale: m.scale, fontCss: m.fontCss })));
        post({ dcm: 'snapshot-done', id: m.id, blob });
      } catch (err) {
        post({ dcm: 'snapshot-error', id: m.id, message: err instanceof Error ? err.message : String(err) });
      }
    } else if (m.dcm === 'load') {
      loaded = m;
      const n = ++loading;
      // loads overlap while files are still being written (a generation saves scene after scene);
      // each mounts into its own box, so a stale one finishing late can't wipe the newer one
      const box = document.createElement('div');
      root.appendChild(box);
      try {
        const s = await mount({ motion: m.motion, scenes: m.scenes, files: m.files, format: m.format, speed: m.speed, root: box, base: m.base });
        if (n !== loading) {
          s.destroy();
          return box.remove();
        }
        stage?.destroy();
        stage = s;
        stageBox = box;
        for (const el of Array.from(root.children)) if (el !== box) el.remove();
        const at = m.at === 'end' ? s.duration : m.at === 'still' ? Math.round(s.duration * 0.85) : Math.max(0, Math.min(m.at ?? 0, s.duration));
        if (at) await s.seek(at);
        post({ dcm: 'loaded', width: s.width, height: s.height, duration: s.duration, speed: s.speed, fps: s.fps, scenes: s.scenes, issues: s.issues, effectErrors: s.effectErrors, t: at });
      } catch (err) {
        box.remove();
        if (n === loading) post({ dcm: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    } else if (!stage) {
      return;
    } else if (m.dcm === 'seek') {
      stage.pause();
      await stage.seek(m.t);
      post({ dcm: 'time', t: m.t });
    } else if (m.dcm === 'play') {
      const s = stage;
      s.play(m.from, (t) => {
        post({ dcm: 'time', t });
        if (t >= s.duration) post({ dcm: 'ended' });
      });
    } else if (m.dcm === 'pause') {
      stage.pause();
    }
  });
  post({ dcm: 'ready' });
}
