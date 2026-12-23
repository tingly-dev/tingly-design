/**
 * Motion pieces in the editor: motion.json edits that keep what the file has,
 * the piece's formats (sizes), and where the stage stands.
 */
import { SIZE_RANGE, validSize, attr, changeScope, FORMAT_TIMING, halfFrameMs, staggerPlan, withPathKeyMoved, seedFormat, DEFAULT_SCENE_MS, MAX_SPEED, MIN_SPEED, speedOf, newSlideSource, withSlideId, MOTION_FILE, FORMAT_NAME_RE, formatAnim, formatKeys, formatTime, newCoverScene, snapSceneMs, insertPageAfter, uniqueSlideId, parseAnim, parseKeys, parseTime, sceneTiming, parseDc, parseMotion, primaryFormat, rootElement, sceneFile, sceneIdOf, formatBeats, parseBeats, withoutAudioClip, withAudioClip, withAudioField, type Beat, type AnimSpec, type HumanOp, type KeyTrack, type MotionAudio, type MotionJson } from '@dc/core';
import { api } from '../../api';
import { insertHtml } from '../../insert';
import { filesOf, materialOf, type ImportTarget } from '../ImportHere';
import { boardEmbed } from '../../boards';
import { display, forgetChange, parsed, recordChange, toast, useStore } from '../../store';
import { deleteFile, edit, editElement, editParsed, newUndoGroup, undo } from '../../editEngine';
import { t } from '../../i18n';
import { offerUndo, putFiles } from '../../undoRemove';

const get = useStore.getState;

let cache: { text: string | undefined; motion: MotionJson } = { text: undefined, motion: parseMotion(undefined) };
export function motionOf(s = get()): MotionJson {
  const text = display(s, MOTION_FILE);
  if (text !== cache.text) cache = { text, motion: parseMotion(text) };
  return cache.motion;
}

/** Change motion.json as JSON, keeping keys this editor doesn't know about. */
export function editMotion(mutate: (raw: Record<string, unknown>) => void, summary: string, group?: number): boolean {
  return editParsed(
    MOTION_FILE,
    (src) => {
      try {
        return JSON.parse(src || '{}') as Record<string, unknown>;
      } catch {
        throw new Error(t('motion.toast.badJson'));
      }
    },
    (raw) => JSON.stringify(raw, null, 2) + '\n',
    mutate,
    { actor: 'human', summary, undoable: true, ...(group ? { group } : {}) },
  );
}

const formatsOf = (raw: Record<string, unknown>) => ((raw.formats ??= {}) as Record<string, { size: [number, number] }>);

export function setFormatSize(name: string, size: [number, number]): void {
  const ok = validSize(size);
  if (!ok) return void toast(t('motion.toast.sizeRange', { ...SIZE_RANGE }), 'error');
  const [w, h] = ok;
  editMotion((raw) => {
    const f = formatsOf(raw);
    f[name] = { ...(f[name] ?? {}), size: [w, h] };
  }, t('motion.journal.formatSize', { name, size: `${w}×${h}` }));
}

/** Add a format (a new size of the same piece); it starts with no overrides. */
export function addFormat(name: string, size: [number, number]): boolean {
  const m = motionOf();
  if (!FORMAT_NAME_RE.test(name)) {
    toast(t('motion.toast.badName'), 'error');
    return false;
  }
  if (m.formats[name]) {
    toast(t('motion.toast.nameTaken', { name }), 'error');
    return false;
  }
  const from = m.formats[primaryFormat(m)]?.size;
  // the format and the layout each scene seeds for it are one change: one Undo takes all of them back
  const group = newUndoGroup();
  const added = editMotion((raw) => void (formatsOf(raw)[name] = { size }), t('motion.journal.formatAdded', { name }), group);
  // the new format starts from the primary layout rescaled, written as its own overrides (`.design/size-adapt.md`)
  if (added && from) {
    for (const f of sceneFiles()) edit(f, (src) => seedFormat(src, from, size, name), { actor: 'human', summary: t('motion.journal.formatSeeded', { name }), undoable: true, group });
  }
  return added;
}

/** Attributes in a scene that belong to one format. */
function formatAttrs(name: string): RegExp {
  return new RegExp(`^data-(?:(?:${FORMAT_TIMING.join('|')})-)?${name}$`);
}

/** Every scene file in the project, in order and not. */
function sceneFiles(): string[] {
  return Object.keys(get().files).filter((f) => sceneIdOf(f) !== null && display(get(), f) !== undefined);
}

/** Remove a format and everything the scenes say only about it. The first format can't go. */
export function removeFormat(name: string): void {
  const m = motionOf();
  const names = Object.keys(m.formats);
  if (names.length < 2 || !m.formats[name]) return;
  const re = formatAttrs(name);
  const scope = `format:${name}`;
  const prev = get().changes.find((c) => changeScope(c) === scope);
  const view = get().motionView;
  // the overrides and motion.json go in separate edits; the toast's Undo takes back exactly those, as one
  let steps = 0;
  for (const f of sceneFiles()) {
    const ops = [];
    for (const el of parseDc(display(get(), f) ?? '').elements) {
      for (const a of el.attrs) if (re.test(a.name)) ops.push({ kind: 'attr' as const, tid: el.tid, name: a.name, value: null });
      const only = el.attrs.find((a) => a.name === 'data-only');
      if (only && only.value.split(/\s+/).includes(name)) {
        const rest = only.value.split(/\s+/).filter((x) => x && x !== name);
        ops.push({ kind: 'attr' as const, tid: el.tid, name: 'data-only', value: rest.length ? rest.join(' ') : null });
      }
    }
    if (ops.length && editElement(f, ops)) steps++;
  }
  if (editMotion((raw) => void delete formatsOf(raw)[name], t('motion.journal.formatRemoved', { name }))) steps++;
  const mine = get().undo.at(-1);
  if (view?.format === name) useStore.setState({ motionView: { ...view, format: names[0] } });
  recordChange({ type: 'formatRemoved', format: name }, false);
  toast(t('motion.toast.formatRemoved', { name }), 'info', {
    label: t('common.undo'),
    run: () => {
      // anything done since is newer than the removal: Undo there would take that back instead
      if (get().undo.at(-1) !== mine) return toast(t('motion.toast.formatUndoLate', { name }), 'error');
      for (let i = 0; i < steps; i++) undo();
      forgetChange(scope);
      if (prev) recordChange(prev, false);
      if (view?.format === name) useStore.setState({ motionView: { ...view } });
    },
  });
}

/**
 * Set the piece's playback speed (`speed` in motion.json; 1 is written as no key). Any value from MIN_SPEED to MAX_SPEED;
 * anything else says so and changes nothing. Claude Code hears of it with the next request, but nothing is offered (no re-layout).
 */
export function setSpeed(value: number): boolean {
  if (!Number.isFinite(value) || value < MIN_SPEED || value > MAX_SPEED) {
    toast(t('motion.toast.speedRange', { min: MIN_SPEED, max: MAX_SPEED }), 'error');
    return false;
  }
  const to = speedOf(Math.round(value * 100) / 100);
  const from = motionOf().speed ?? 1;
  if (to === from) return true;
  const done = editMotion((raw) => {
    if (to === 1) delete raw.speed;
    else raw.speed = to;
  }, t('motion.journal.speed', { speed: to }));
  if (done) recordChange({ type: 'speed', from, to }, false);
  return done;
}

/** A scene's length (`data-duration`, before playback speed), written on its section. */
export function setSceneDuration(id: string, ms: number): boolean {
  const f = sceneFile(id);
  const root = rootElement(parsed(display(get(), f) ?? ''));
  if (!root) return false;
  return editElement(f, [{ kind: 'attr', tid: root.tid, name: 'data-duration', value: formatTime(snapSceneMs(ms, 1)) }]);
}

/** The scene's named beats (`data-beats`), as written in the shared attribute. */
export function sceneBeats(id: string): Beat[] {
  const root = rootElement(parsed(display(get(), sceneFile(id)) ?? ''));
  const b = parseBeats(root ? attr(root, 'data-beats') : undefined);
  return 'error' in b ? [] : b;
}

/** Move one beat of a scene: everything written relative to it follows (`.design/motion-stack.md` §11.5). */
export function moveBeat(id: string, name: string, ms: number): boolean {
  const f = sceneFile(id);
  const root = rootElement(parsed(display(get(), f) ?? ''));
  if (!root) return false;
  const beats = sceneBeats(id);
  const at = Math.max(0, Math.round(ms / 10) * 10);
  const next = beats.map((b) => (b.name === name ? { ...b, at } : b)).sort((a, b) => a.at - b.at);
  return editElement(f, [{ kind: 'attr', tid: root.tid, name: 'data-beats', value: formatBeats(next) }]);
}

/**
 * Give the piece a cover: a scene outside `order` that stands for the video
 * (thumbnail, first frame, the page before playing). A cover left behind by
 * "remove" is taken back as it was rather than overwritten.
 */
export function addCover(): string {
  const s = get();
  const m = motionOf(s);
  const files = sceneFiles().map((f) => sceneIdOf(f)!);
  const id = files.includes('poster') && !m.order.includes('poster') ? 'poster' : uniqueSlideId(files, 'poster');
  if (!files.includes(id)) {
    edit(sceneFile(id), () => newCoverScene(id, m.title), { actor: 'human', summary: t('motion.journal.coverCreated'), undoable: false });
  }
  editMotion((raw) => void (raw.cover = id), t('motion.journal.coverSet', { id }));
  return id;
}

/**
 * Make a moment of the video the cover, in authored time (before speed, like every time in the
 * piece), rounded to 10 ms so the file reads `"2.43s"`. A cover scene it replaces keeps its file.
 */
export function setCoverAt(ms: number): void {
  const at = Math.max(0, Math.round(ms / 10) * 10);
  editMotion((raw) => void (raw.cover = formatTime(at)), t('motion.journal.coverAt', { time: +(at / 1000).toFixed(2) }));
}

/** The piece goes back to showing its first frame; the cover's scene file stays, in case it comes back. */
export function removeCover(): void {
  editMotion((raw) => void delete raw.cover, t('motion.journal.coverRemoved'));
}

/**
 * Put a picture on the scene under the playhead: centred in the primary size,
 * entering at the playhead, because people insert at the moment that needs
 * one more thing (on a scene's landed first moment, that is its start). It
 * is always fully in before the scene ends, so a cover still shows it.
 */
async function placeOnScene(file: File, nth: number): Promise<boolean> {
  const s = get();
  if (!s.project || !s.motionView?.scene) return false;
  const r = await api.upload(s.project, file, 'uploads');
  const dims = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = URL.createObjectURL(file);
  });
  const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/"/g, '');
  return placePictureOnScene(r.path, dims, alt, nth);
}

/** A picture already in the project onto the scene under the playhead (see `placeOnScene`). */
function placePictureOnScene(path: string, dims: { w: number; h: number }, alt: string, nth = 0): boolean {
  const s = get();
  const view = s.motionView;
  if (!view?.scene) return false;
  const f = sceneFile(view.scene);
  const src = display(s, f) ?? '';
  const root = rootElement(parsed(src));
  if (!root) return false;
  const m = motionOf(s);
  const [W, H] = m.formats[primaryFormat(m)]?.size ?? [1920, 1080];
  const k = Math.min(1, (W * 0.5) / dims.w, (H * 0.6) / dims.h);
  const w = Math.round(dims.w * k);
  const h = Math.round(dims.h * k);
  const length = parseTime(sceneTiming(src).duration) ?? DEFAULT_SCENE_MS;
  const at = view.landed ? 0 : Math.max(0, Math.min(Math.round(view.at), length - 300));
  const tid = insertHtml(
    f,
    root.tid,
    'last',
    `<img src="${path}" alt="${alt.replace(/"/g, '')}" data-in="fade 300ms @${formatTime(at)}" style="position:absolute;left:${Math.round((W - w) / 2) + nth * 40}px;top:${Math.round((H - h) / 2) + nth * 40}px;width:${w}px;height:${h}px;object-fit:cover">`,
  );
  if (tid !== null) useStore.setState({ selection: { kind: 'el', file: f, tid } });
  return tid !== null;
}

// ------------------------------------------------------------- sound

/** The raw JSON's audio array, keeping entries this editor does not understand. */
function clipsOf(raw: Record<string, unknown>): MotionAudio[] {
  return Array.isArray(raw.audio) ? (raw.audio as MotionAudio[]) : [];
}

/** A file's length in seconds, read from its header; null when the browser cannot read the file. */
export function audioFileDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      el.onloadedmetadata = el.onerror = null;
      resolve(v);
    };
    el.preload = 'metadata';
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

/**
 * Upload `file` to the project's `audio/` and add it to the piece at `start`
 * (seconds on the finished video). The clip's `duration` is the file's length
 * when the browser can read it, so the timeline knows its end.
 */
export async function addAudioFile(file: File, start = 0): Promise<string | null> {
  const s = get();
  if (!s.project) return null;
  const up = await api.upload(s.project, file, 'audio').catch((e) => {
    toast((e as Error).message, 'error');
    return null;
  });
  if (!up) return null;
  const length = await audioFileDuration(file);
  const clip: MotionAudio = { src: up.path, start: Math.max(0, start) };
  if (length != null && length > 0) clip.duration = +length.toFixed(3);
  const done = editMotion((raw) => void (raw.audio = withAudioClip(clipsOf(raw), clip)), t('motion.journal.soundAdded', { name: file.name }));
  return done ? up.path : null;
}

/** Change one field of the clip at `index` in motion.json (one undo step). */
export function setAudio(index: number, patch: Partial<MotionAudio>): boolean {
  return editMotion((raw) => void (raw.audio = withAudioField(clipsOf(raw), index, patch)), t('motion.journal.soundEdited'));
}

/** Change a score file (`scores/<id>.score.json`) as one undo step; the editor changes only what the panel offers, the notes are the agent's. */
export function editScore(file: string, mutate: (raw: Record<string, unknown>) => void): boolean {
  return editParsed(
    file,
    (src) => {
      try {
        return JSON.parse(src || '{}') as Record<string, unknown>;
      } catch {
        throw new Error(t('motion.toast.badJson'));
      }
    },
    (raw) => JSON.stringify(raw, null, 2) + '\n',
    mutate,
    { actor: 'human', summary: t('motion.journal.scoreEdited'), undoable: true },
  );
}

/** Remove the clip at `index`; the file stays in the project, and the toast offers Undo. */
export function removeAudio(index: number): void {
  if (!editMotion((raw) => void (raw.audio = withoutAudioClip(clipsOf(raw), index)), t('motion.journal.soundRemoved'))) return;
  const mine = get().undo.at(-1);
  toast(t('motion.toast.soundRemoved'), 'info', {
    label: t('common.undo'),
    run: () => {
      if (get().undo.at(-1) !== mine) return toast(t('motion.toast.soundUndoLate'), 'error');
      undo();
    },
  });
}

/** What a motion piece takes: pictures and SVGs onto the scene under the playhead, and sound onto the piece. */
export const motionImport: ImportTarget = {
  accepts: ['image', 'drawing', 'audio'],
  get what() {
    return t('motion.import.what');
  },
  run: async (picked) => {
    const files = filesOf(picked, 'image', 'drawing', 'audio');
    let pictures = 0;
    let sounds = 0;
    for (const [i, f] of files.entries()) {
      const name = f.path.split('/').pop()!;
      if (materialOf(f.path) === 'audio') {
        if (await addAudioFile(new File([f.bytes as Uint8Array<ArrayBuffer>], name, { type: f.type || 'audio/mpeg' }), 0)) sounds++;
        continue;
      }
      if (await placeOnScene(new File([f.bytes as Uint8Array<ArrayBuffer>], name, { type: f.type }), i)) pictures++;
    }
    if (!pictures && !sounds) return t('motion.import.noScene');
    if (sounds && !pictures) return sounds === 1 ? t('motion.import.soundPlaced', { name: files.find((f) => materialOf(f.path) === 'audio')!.path.split('/').pop() }) : t('motion.import.soundsPlaced', { count: sounds });
    if (sounds && pictures) return t('motion.import.soundsAndPictures', { sounds, pictures });
    return pictures === 1 ? t('motion.import.placedOne', { name: files[0].path.split('/').pop() }) : t('motion.import.placedMany', { count: pictures });
  },
  page: {
    get what() {
      return t('linked.picker.what', { kind: t('launcher.kind.motion.name').toLowerCase() });
    },
    place: ({ path, mode, size, moving, title, project }) => {
      const s = get();
      const view = s.motionView;
      if (!view?.scene) return t('linked.toast.placed.noScene');
      if (mode === 'image') return placePictureOnScene(path, { w: size[0], h: size[1] }, t('linked.alt', { title, project }), 0) ? t('linked.toast.placed.scene', { title, scene: view.scene }) : t('linked.toast.placed.noScene');
      const f = sceneFile(view.scene);
      const src = display(s, f) ?? '';
      const root = rootElement(parsed(src));
      if (!root) return t('motion.import.noScene');
      const m = motionOf(s);
      const frame = m.formats[primaryFormat(m)]?.size ?? [1920, 1080];
      // an effect runs with the scene from its start, behind everything; a still artboard enters at the playhead like a picture
      const length = parseTime(sceneTiming(src).duration) ?? DEFAULT_SCENE_MS;
      const at = view.landed ? 0 : Math.max(0, Math.min(Math.round(view.at), length - 300));
      const { html, back } = boardEmbed(path, frame, size, moving ?? false, moving ? 'data-seek' : `data-seek data-in="fade 300ms @${formatTime(at)}"`);
      const tid = insertHtml(f, root.tid, back ? 'first' : 'last', html);
      if (tid === null) return t('motion.import.noScene');
      useStore.setState({ selection: { kind: 'el', file: f, tid } });
      return t('motion.import.boardPlaced', { title, scene: view.scene });
    },
  },
};

/** The note on the whole piece (motion.json `note`); empty removes it. */
export function setPieceNote(text: string): void {
  const body = text.slice(0, 4000);
  editMotion(
    (raw) => {
      if (body.trim()) raw.note = body;
      else delete raw.note;
    },
    t('motion.journal.pieceNote'),
  );
}

/** Scene ids in play order: `order` first (those with a file), the cover's scene is never among them. */
const orderIds = () => motionOf().order.slice();

/** A new scene after `after` (or at the end), in the look of its neighbour and laid out to the primary size. */
export function addScene(after: string | null = null): string {
  const m = motionOf();
  const ids = orderIds();
  const taken = sceneFiles().map((f) => sceneIdOf(f)!);
  const id = uniqueSlideId(taken, 'scene-' + (ids.length + 1));
  const neighbour = after ?? ids.at(-1) ?? null;
  const root = neighbour ? rootElement(parsed(display(get(), sceneFile(neighbour)) ?? '')) : undefined;
  const src = newSlideSource(id, { size: m.formats[primaryFormat(m)]?.size, like: root ? attr(root, 'style') : undefined, title: t('starter.sceneTitle'), body: t('starter.sceneHint') });
  edit(sceneFile(id), () => src.replace('<section ', `<section data-duration="${formatTime(DEFAULT_SCENE_MS)}" `), { actor: 'human', summary: t('motion.journal.sceneCreated'), undoable: false });
  editMotion((raw) => {
    raw.order = insertPageAfter(ids, id, after);
  }, t('motion.journal.sceneAdded', { id }));
  return id;
}

export function duplicateScene(id: string): string | null {
  const src = display(get(), sceneFile(id));
  if (src === undefined) return null;
  const ids = orderIds();
  const copy = uniqueSlideId(sceneFiles().map((f) => sceneIdOf(f)!), id + '-copy');
  edit(sceneFile(copy), () => withSlideId(src, copy), { actor: 'human', summary: t('motion.journal.sceneDuplicated', { id }), undoable: false });
  editMotion((raw) => {
    raw.order = insertPageAfter(ids, copy, id, 'first');
  }, t('motion.journal.sceneAdded', { id: copy }));
  return copy;
}

/** Take a scene out of the piece and delete its file; Undo brings it back. */
export async function deleteScene(id: string): Promise<void> {
  const ids = orderIds();
  const source = display(get(), sceneFile(id));
  const at = ids.indexOf(id);
  let wasCover = false;
  editMotion((raw) => {
    wasCover = raw.cover === id;
    raw.order = ids.filter((x) => x !== id);
    if (raw.cover === id) delete raw.cover;
  }, t('motion.journal.sceneRemoved', { id }));
  // nothing is on stage once the last scene is gone
  if (!orderIds().length) useStore.setState({ selection: null });
  if (!(await deleteFile(sceneFile(id))) || source === undefined) return;
  offerUndo(id, async () => {
    await putFiles({ [sceneFile(id)]: source });
    editMotion((raw) => {
      const order = orderIds().filter((x) => x !== id);
      order.splice(Math.min(at, order.length), 0, id);
      raw.order = order;
      if (wasCover) raw.cover = id;
    }, t('motion.journal.sceneRestored', { id }));
  });
}

/** Move a scene one place earlier (-1) or later (1). */
export function moveScene(id: string, dir: -1 | 1): void {
  const order = orderIds();
  const i = order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  editMotion((raw) => void (raw.order = order), t('motion.journal.sceneMoved', { id }));
}

/** Move a scene before another (`null` = the end). One edit, so one undo. */
export function moveSceneBefore(id: string, before: string | null): void {
  const order = orderIds();
  if (!order.includes(id) || id === before) return;
  const rest = order.filter((x) => x !== id);
  const at = before ? rest.indexOf(before) : rest.length;
  if (at < 0) return;
  const next = [...rest];
  next.splice(at, 0, id);
  if (next.every((x, i) => x === order[i])) return;
  editMotion((raw) => void (raw.order = next), t('motion.journal.sceneMoved', { id }));
}

/** Move a scene to the start or the end of the piece. */
export function moveSceneTo(id: string, to: 'first' | 'last'): void {
  const order = orderIds();
  const first = order.find((x) => x !== id);
  moveSceneBefore(id, to === 'first' ? (first ?? null) : null);
}

// ------------------------------------------------------------- timing of one element

/** One element's timing in the format on screen: its entrance, exit and keyframe tracks. */
export interface ElementTiming {
  inSpec: AnimSpec | null;
  outSpec: AnimSpec | null;
  tracks: KeyTrack[];
  /** The attribute to write back to: a format's own `data-in-<format>` only where it already exists. */
  inName: string;
  outName: string;
}

/** Read what the timeline rows and the Animation section both show. */
export function timingOf(attrs: Record<string, string>, format: string | null): ElementTiming {
  const raw = (kind: 'in' | 'out') => {
    const shared = `data-${kind}`;
    const own = format ? `data-${kind}-${format}` : null;
    return own && attrs[own] !== undefined ? own : shared;
  };
  const inSpec = parseAnim(attrs['data-in'], 'in');
  const outSpec = parseAnim(attrs['data-out'], 'out');
  const tracks = parseKeys(attrs['data-keys']);
  return {
    inSpec: inSpec && !('error' in inSpec) ? inSpec : null,
    outSpec: outSpec && !('error' in outSpec) ? outSpec : null,
    tracks: 'error' in tracks ? [] : tracks,
    inName: raw('in'),
    outName: raw('out'),
  };
}

/**
 * Write an element's entrance and/or exit back (one edit, so one Undo): each
 * spec as its attribute, null clearing it. Timing is shared by every size; a
 * format's own attribute is written only where the element already has one.
 */
export function setTiming(file: string, tid: number, timing: { inSpec?: AnimSpec | null; outSpec?: AnimSpec | null; inName: string; outName: string }): boolean {
  const ops: HumanOp[] = [];
  if (timing.inSpec !== undefined) ops.push({ kind: 'attr', tid, name: timing.inName, value: timing.inSpec ? formatAnim(timing.inSpec, 'in') : null });
  if (timing.outSpec !== undefined) ops.push({ kind: 'attr', tid, name: timing.outName, value: timing.outSpec ? formatAnim(timing.outSpec, 'out') : null });
  return ops.length > 0 && editElement(file, ops);
}

/** Write an element's keyframe tracks back (`data-keys`), or clear them. */
export function setKeys(file: string, tid: number, tracks: KeyTrack[] | null): boolean {
  return editElement(file, [{ kind: 'attr', tid, name: 'data-keys', value: tracks && tracks.length ? formatKeys(tracks) : null }]);
}

/**
 * How a file a run changed is shown in the motion editor: the player seeks to its scene. The
 * player and the timeline live in `MotionApp`, which sets this while it is mounted.
 */
export const motionLocator: { current: ((file: string) => boolean) | null } = { current: null };

/** A motion path's key dot dragged on the stage: the element's `x` / `y` keys at `t` move by the drag (one edit). */
export function movePathKey(file: string, tid: number, at: number, dx: number, dy: number): boolean {
  const src = display(get(), file);
  const el = src ? parsed(src).elements[tid] : undefined;
  if (!el) return false;
  const tracks = parseKeys(attr(el, 'data-keys'));
  if ('error' in tracks) return false;
  return setKeys(file, tid, withPathKeyMoved(tracks, at, dx, dy, halfFrameMs(motionOf().fps)));
}

/**
 * Stagger the selected elements of one scene `each` ms apart (core `staggerPlan`): `data-stagger`
 * on their common parent when they are all of its entering children, explicit starts otherwise;
 * one edit, so one Undo. Says why when it cannot.
 */
export function staggerSelection(file: string, tids: number[], each: number): boolean {
  const src = display(get(), file);
  if (!src) return false;
  const view = get().motionView;
  const m = motionOf();
  const formats = Object.keys(m.formats);
  const plan = staggerPlan(parsed(src), tids, each, view?.format ?? primaryFormat(m), formats);
  if ('error' in plan) return void toast(t(`motion.stagger.error.${plan.error}`), 'error'), false;
  const ok = editElement(file, plan.ops);
  if (ok) toast(t(plan.via === 'parent' ? 'motion.stagger.doneParent' : 'motion.stagger.doneStarts', { count: tids.length, each: formatTime(each) }));
  return ok;
}
