import { boundKey, retypeKey, useContentValues } from '../../contentValues';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DECK_CSS, deckSize, faceMarkup, isHtmlDeck, retypeKind, sandboxDoc, slideFile, slideHeadMarkup, type DeckJson, type FromRuntime, type MotionStageInfo } from '@dc/core';
import { useSlideImages } from './slideImages';
import { useAssetRevs, useFrameRev } from '../../frameRev';
import { api } from '../../api';
import { deckOf, display, parsed, toast, useStore } from '../../store';
import { editElement } from '../../editEngine';
import { frames, post } from '../canvas/frameBridge';
import { handleKey, leaveField } from '../../shortcuts';
import { applyMarquee, applySelect, applyStyleSets } from '../../selection';
import { duplicateMoved } from '../../actions';
import { useShallow } from 'zustand/react/shallow';
import { clickRemark, usePins } from '../../review';
import { useRuntimePointers } from '../../pointers';
import { SERVER } from '../../base';
import { htmlLang, t as tr } from '../../i18n';
import { useBoardFiles } from '../../boards';
import { presentGoto } from './presentState';
import { applyFrameMessage } from '../frameMessage';

export type FrameUse = 'stage' | 'thumb' | 'present';

/** A motion scene on the stage: its file, the piece's typefaces, the format and the time it is stopped at. */
export interface SceneStage {
  file: string;
  faces: DeckJson['faces'];
  info: MotionStageInfo;
  /** a motion path's key dot was dragged on the stage */
  onPathKey?: (m: { tid: number; t: number; dx: number; dy: number }) => void;
}

/**
 * One slide in a sandboxed frame, laid out at the deck’s size and scaled to fit.
 * The stage frame is the editable one: it talks to the same runtime as an
 * artboard, so selection, text editing, dragging and the panel all work.
 * With `scene` it is a motion scene instead, in its format, stopped at a time.
 */
export const SlideFrame = memo(function SlideFrame({
  id,
  file: fileProp,
  source: sourceProp,
  scale,
  use,
  step = 0,
  onSteps,
  onActivity,
  scene,
}: {
  id: string;
  /** the file to draw (a layout's `layouts/<id>.html`); a slide's own file by default */
  file?: string;
  /** a source to draw instead of the store's (a picker's preview) */
  source?: string;
  scale: number;
  use: FrameUse;
  step?: number;
  onSteps?: (total: number) => void;
  /** presenting: the pointer moved over the slide (the host shows its controls again) */
  onActivity?: () => void;
  scene?: SceneStage;
}) {
  const file = scene?.file ?? fileProp ?? slideFile(id);
  const frame = useRef<HTMLIFrameElement>(null);
  // counts the runtime's `ready` messages: a frame that loads again (moved in the DOM, reloaded) must be drawn again
  const [ready, setReady] = useState(0);
  const source = useStore((s) => (sourceProp !== undefined ? sourceProp : display(s, file)));
  const boards = useBoardFiles([file]);
  const content = useContentValues();
  const project = useStore((s) => s.project);
  // the deck's typefaces and, in an HTML deck, its shared deck.css (read again when it changes)
  const deckCss = useStore((s) => (scene ? undefined : display(s, DECK_CSS)));
  const deck = useStore((s) => (scene ? null : deckOf(s)));
  const deckHead = useMemo(() => (deck ? slideHeadMarkup(deck, (p) => (p === DECK_CSS ? deckCss : undefined)) : ''), [deck, deckCss]);
  const html = !scene && isHtmlDeck(deck);
  const faces = scene?.faces;
  const head = useMemo(() => (faces ? faceMarkup({ faces } as DeckJson) : deckHead), [faces, deckHead]);
  const deckW = useStore((s) => deckSize(deckOf(s))[0]);
  const deckH = useStore((s) => deckSize(deckOf(s))[1]);
  const [W, H] = scene?.info.size ?? [deckW, deckH];
  const drawn = scene ? JSON.stringify([scene.info.format, scene.info.formats, scene.info.size, scene.info.pathEditable]) : '';
  const t = scene?.info.t ?? 0;
  const landed = !!scene?.info.landed;
  const info = useRef(scene?.info);
  info.current = scene?.info;
  const onPathKey = useRef(scene?.onPathKey);
  onPathKey.current = scene?.onPathKey;
  // a preset tried on the stage while it is hovered in the panel
  const preview = useStore((s) => (use === 'stage' && scene && s.motionPreview?.file === file ? s.motionPreview : null));
  const selected = useStore((s) => (use === 'stage' && s.selection?.kind === 'el' && s.selection.file === file ? s.selection.tid : null));
  const selectionArr = useStore(
    useShallow((s) => (use === 'stage' ? s.selected.filter((x) => x.kind === 'el' && x.file === file).map((x) => (x as { tid: number }).tid) : [])),
  );
  const hover = useStore((s) => (use === 'stage' && s.layerHover?.file === file ? s.layerHover.tid : null));
  const reviewing = useStore((s) => use === 'stage' && s.pane === 'review');
  const pins = usePins(file);
  const pointers = useRuntimePointers(file);
  const srcdoc = useMemo(() => sandboxDoc(SERVER, 'runtime', htmlLang()), []);
  const mode = use === 'present' ? 'play' : 'edit';
  // the frame asks for its files again only when one it names changed (its pictures, an imported board's, the deck's fonts)
  const texts = useMemo(() => [source, head, ...Object.values(boards)], [source, head, boards]);
  const assetRev = useFrameRev(texts);
  const images = useSlideImages(project, source, useAssetRevs());
  const slide = useMemo(() => ({ head, images: images ?? undefined, base: project ? api.frameBase(project, assetRev) : '', still: use === 'thumb', size: [W, H] as [number, number], html }), [head, images, project, use, assetRev, W, H, html]);
  const stepsCb = useRef(onSteps);
  stepsCb.current = onSteps;

  useEffect(() => {
    if (use !== 'stage') return;
    const el = frame.current;
    if (el) frames.set(file, el);
    return () => {
      if (frames.get(file) === el) frames.delete(file);
    };
  }, [file, use]);

  // a layout effect: the listener must be there before the frame can say `ready`, or the slide is never drawn
  useLayoutEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as FromRuntime;
      if (!m || typeof m !== 'object' || !('dc' in m)) return;
      if (m.dc === 'ready') return setReady((n) => n + 1);
      if (m.dc === 'steps') return stepsCb.current?.(m.total);
      if (m.dc === 'activity') return onActivity?.();
      if (m.dc === 'key') return void handleKey(m.key, m.meta, m.shift, m.alt);
      if (m.dc === 'goto') {
        if (use === 'present') presentGoto(m.target);
        return;
      }
      if (use !== 'stage') return;
      const s = useStore.getState();
      switch (m.dc) {
        case 'select': {
          // reviewing: a click leaves a remark and selects nothing
          if (s.pane === 'review') {
            clickRemark(file, m.tid);
            break;
          }
          leaveField();
          applySelect(file, m.tid, { shift: m.shift, meta: m.meta });
          useStore.setState({ menu: null });
          break;
        }
        case 'marquee':
          if (s.pane === 'review') break;
          leaveField();
          applyMarquee(file, m.tids, m.shift || m.meta);
          useStore.setState({ menu: null });
          break;
        case 'styleSets':
          applyStyleSets(file, m.sets, m.group, true);
          break;
        case 'duplicateMoved':
          duplicateMoved(file, m.sets, true);
          break;
        case 'inspect':
        case 'counts':
        case 'expand':
        case 'move':
        case 'resize':
          applyFrameMessage(file, m, frame, s);
          break;
        case 'contextmenu': {
          const r = frame.current.getBoundingClientRect();
          useStore.setState({ menu: { x: r.left + m.x * scale, y: r.top + m.y * scale } });
          break;
        }
        case 'text': {
          const doc = src0();
          const el = doc?.elements[m.tid];
          const key = boundKey(el);
          // an adopted work's words live in content.json; the page only names the key
          if (key) retypeKey(key, m.text);
          // a line break is a real `<br>` only in literal text; a hole's value has nowhere to keep it
          else if (el && retypeKind(doc!, el) !== 'literal' && /[\r\n]/.test(m.text)) toast(tr('canvas.text.noedit.lines'));
          else editElement(file, [{ kind: 'text', tid: m.tid, text: m.text }]);
          break;
        }
        case 'noedit':
          toast(tr(`canvas.text.noedit.${m.why}`));
          break;
        case 'dragout': {
          // the subset has no margin: drop the margin:0 an artboard drag adds
          const set = { ...m.set };
          delete set.margin;
          const ops = [{ kind: 'styles' as const, tid: m.tid, set }];
          if (m.parentTid !== null && Object.keys(m.parentSet).length) {
            // pinned children of the section itself need no relative parent or frozen height
            const doc = src0();
            const parent = doc?.elements[m.parentTid];
            if (parent?.parent) ops.push({ kind: 'styles', tid: m.parentTid, set: m.parentSet });
          }
          editElement(file, ops);
          break;
        }
        case 'pathKey':
          onPathKey.current?.(m);
          break;
        case 'error':
          useStore.setState((st) => (st.runtimeErrors[file] === m.message ? {} : { runtimeErrors: { ...st.runtimeErrors, [file]: m.message } }));
          break;
      }
    };
    const src0 = () => {
      const src = display(useStore.getState(), file);
      return src ? parsed(src) : null;
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [file, use, scale]);

  useEffect(() => {
    if (!ready || source === undefined || images === null) return;
    const motion = drawn ? info.current : undefined;
    frame.current?.contentWindow?.postMessage({ dc: 'render', file, source, files: boards, props: {}, mode, selected, selection: selectionArr, slide, motion, content }, '*');
  }, [ready, images, source, boards, mode, file, selected, selectionArr, slide, drawn, content]);

  // moving the playhead only seeks: the scene is not drawn again
  useEffect(() => {
    if (ready && drawn) frame.current?.contentWindow?.postMessage({ dc: 'seek', t, landed }, '*');
  }, [ready, t, landed, drawn]);

  useEffect(() => {
    if (!ready || !drawn) return;
    const { file: _f, ...p } = preview ?? { file: '' };
    frame.current?.contentWindow?.postMessage({ dc: 'motionPreview', preview: preview ? p : null }, '*');
  }, [ready, drawn, preview]);

  useEffect(() => {
    if (ready && use === 'present') frame.current?.contentWindow?.postMessage({ dc: 'step', step }, '*');
  }, [ready, step, use]);

  useEffect(() => {
    if (ready && use === 'stage') post(file, { dc: 'hover', tid: hover });
  }, [ready, hover, file, use]);

  // review mode and the remarks' pins; `unit` keeps a pin the same size on screen at any scale
  useEffect(() => {
    if (ready && use === 'stage') post(file, { dc: 'review', on: reviewing, pins: reviewing ? pins : [], unit: Math.min(6, 1 / scale) });
  }, [ready, reviewing, pins, scale, file, use]);

  // who else is changing this slide or scene, and where (live pointers)
  useEffect(() => {
    if (ready && use === 'stage') post(file, { dc: 'pointers', pointers, unit: Math.min(6, 1 / scale) });
  }, [ready, pointers, scale, file, use]);

  return (
    <div className={`sframe f-${use}`} style={{ width: W * scale, height: H * scale }}>
      <div className="sinner" style={{ width: W, height: H, transform: `scale(${scale})` }}>
        <iframe ref={frame} title={id} sandbox="allow-scripts allow-popups" srcDoc={srcdoc} tabIndex={use === 'thumb' ? -1 : undefined} />
      </div>
    </div>
  );
});
