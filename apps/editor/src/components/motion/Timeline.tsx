import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bindWindowDrag } from '../windowDrag';
import { gridTicks, sceneFile, sceneGridOf, snapSceneMs, type MotionJson, type motionTimeline } from '@dc/core';
import { addCover, addScene, deleteScene, duplicateScene, moveScene, moveSceneBefore, moveSceneTo, removeCover, setCoverAt, setSceneDuration } from './motion';
import { LaneLabels, LaneRows, useLanes, useSceneGrid, type BarDraft } from './ElementLanes';
import { TransitionMarker } from './TransitionMarker';
import { BeatMarkers } from './BeatMarkers';
import { listenDrag } from './drag';
import { ItemMenuItems } from '../ItemMenu';
import { sceneLink } from '../../pageLink';
import { Menu, MenuItem } from '../Menu';
import { SendToItems } from '../SendTo';
import { copyPageById } from '../../pageClipboard';
import { notesOf } from '../slides/slides';
import { Chevron, PauseFilled, Picture, PlayFilled, Volume, VolumeOff, ZoomIn, ZoomOut } from '../icons';
import { useElementSize } from '../../hooks';
import { BandResizer } from '../BandResizer';
import { readPref, writePref } from '../../local';
import { useStore } from '../../store';
import { SoundLane } from './SoundLane';

const LANES_KEY = 'dc.motionLanes';
const ZOOM_KEY = 'dc.motionZoom';

export const secs = (ms: number) => (ms / 1000).toFixed(1);

type Line = ReturnType<typeof motionTimeline>;
type Clip = Line['scenes'][number];

/**
 * The bar under the stage: play, the time, the scene's length, where the
 * playhead is; then the cover slot, the ruler and one clip per scene, whose
 * right edge drags (or arrows) to set the scene's length. A cover that is a
 * frame of the video stands on the ruler as a pin that drags to another frame.
 */
export function Timeline(p: {
  motion: MotionJson;
  scenes: Record<string, string>;
  timeline: Line;
  /** the axis in authored ms (it holds still while a clip is dragged) and in played ms */
  axisMs: number;
  axis: number;
  rate: number;
  time: number;
  duration: number;
  /** the player is loaded and running: play can start */
  ready: boolean;
  /** why play cannot start yet, for the button's tooltip while it is disabled */
  notReadyReason: string;
  playing: boolean;
  cover: boolean;
  coverScene: string | null;
  /** a cover that is a frame of the video: its time in authored ms */
  coverAt: number | null;
  current: Clip | undefined;
  stageAt: number;
  stageLanded: boolean;
  /** the size on screen: whose overrides the lane edits write to */
  format: string;
  play: () => void;
  pause: () => void;
  seek: (ms: number) => void;
  showCover: () => void;
  onDrag: (d: { id: string; ms: number; total: number } | null) => void;
  /** the preview's sound is off (this browser only) */
  soundMuted: boolean;
  toggleSound: () => void;
  /** decoded length and unreadable files, for the Sound lane */
  durations: Map<string, number>;
  missing: Set<string>;
}) {
  const { t } = useTranslation();
  const { motion, scenes, timeline, axisMs, axis, rate, time, duration, playing, cover, coverScene, current, stageAt, stageLanded, play, pause, seek } = p;
  // the cover pin while it is dragged (authored ms), written once on release
  const [pinMs, setPinMs] = useState<number | null>(null);
  const coverAt = pinMs ?? (p.coverAt !== null ? Math.min(p.coverAt, timeline.duration) : null);
  const frameMs = 1000 / (motion.fps || 30);
  const onCoverFrame = !cover && coverAt !== null && Math.abs(time * rate - coverAt) < frameMs * rate;

  // a scene just made or copied: once it is on the axis, the playhead goes to its start
  const [pending, setPending] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  // a scene clip being dragged to another place on the ruler
  const [sceneDrop, setSceneDrop] = useState<{ id: string; where: 'before' | 'after' } | null>(null);
  /** a pointerup that ended a clip drag is not also a click (which would seek) */
  const sceneDragged = useRef(false);
  /** Drag a clip over another: the press must move 4px first, so a click still seeks. */
  const startSceneDrag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let target: { id: string; where: 'before' | 'after' } | null = null;
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      active = true;
      const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const row = under?.closest<HTMLElement>('[data-scene-id]');
      if (row?.dataset.sceneId && row.dataset.sceneId !== id) {
        const r = row.getBoundingClientRect();
        target = { id: row.dataset.sceneId, where: ev.clientX < r.left + r.width / 2 ? 'before' : 'after' };
      } else target = null;
      setSceneDrop(target);
    };
    const up = () => {
      detach();
      setSceneDrop(null);
      if (!active) return;
      sceneDragged.current = true;
      setTimeout(() => (sceneDragged.current = false), 0);
      if (!target) return;
      const i = motion.order.indexOf(target.id);
      moveSceneBefore(id, target.where === 'before' ? target.id : (motion.order[i + 1] ?? null));
    };
    const detach = bindWindowDrag({ move, up, cancel: up });
  };
  useEffect(() => {
    if (!pending) return;
    const w = timeline.scenes.find((x) => x.id === pending);
    if (!w) return void (motion.order.includes(pending) || setPending(null));
    setPending(null);
    seek(w.start / rate);
  }, [pending, timeline, motion.order, rate, seek]);
  const afterAdd = (id: string | null) => {
    if (id) setPending(id);
  };

  const formats = useMemo(() => Object.keys(motion.formats), [motion.formats]);
  // zoomed to the scene under the playhead: the axis spans that scene's clip instead of the piece
  const [zoom, setZoom] = useState(() => readPref(ZOOM_KEY) === 'scene');
  const toggleZoom = () => {
    writePref(ZOOM_KEY, zoom ? 'piece' : 'scene');
    setZoom(!zoom);
  };
  const zoomed = zoom && !cover && !!current;
  const curIdx = current ? timeline.scenes.findIndex((x) => x.id === current.id) : -1;
  /** The visible window of the axis in authored ms. */
  const viewFrom = zoomed ? current!.start : 0;
  const viewSpan = zoomed ? Math.max(1, (timeline.scenes[curIdx + 1]?.start ?? timeline.duration) - current!.start) : Math.max(1, axisMs);
  const at = (ms: number) => `${((ms - viewFrom) / viewSpan) * 100}%`;
  const span = (ms: number) => `${(ms / viewSpan) * 100}%`;
  // the same window in played ms, for the ruler and the playhead
  const pFrom = viewFrom / rate;
  const pSpan = zoomed ? viewSpan / rate : Math.max(1, axis);

  // ruler: a labelled tick at least ~64 px apart, four minor ticks between labels
  const [lanesRef, lanes] = useElementSize<HTMLDivElement>();
  const labelStep = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000].find((st) => (st / pSpan) * lanes.w >= 64) ?? 600_000;
  const tickStep = labelStep / (labelStep === 2000 || labelStep === 200 || labelStep === 120_000 ? 4 : 5);
  const ticks = useMemo(() => {
    if (lanes.w <= 0) return [];
    const first = Math.ceil(pFrom / tickStep - 1e-6);
    const last = Math.floor((pFrom + pSpan) / tickStep + 1e-6);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => Math.round((first + i) * tickStep));
  }, [pFrom, pSpan, tickStep, lanes.w]);

  // the music's beat grid on the ruler: beats, bar lines (numbered when there is room) and sections; thinned when they crowd
  const pieceGrid = useMemo(() => sceneGridOf(motion.grid, 0, rate), [motion.grid, rate]);
  const sceneGrid = useSceneGrid(motion, !cover && current ? current.id : null);
  const gridMarks = useMemo(() => {
    const all = gridTicks(pieceGrid, viewFrom, viewFrom + viewSpan);
    if (!all.length || lanes.w <= 0) return [];
    const px = lanes.w / viewSpan;
    const beats = pieceGrid!.beats;
    const bars = pieceGrid!.downbeats;
    const beatPx = beats.length > 1 ? ((beats[beats.length - 1] - beats[0]) / (beats.length - 1)) * px : 0;
    const barPx = bars.length > 1 ? ((bars[bars.length - 1] - bars[0]) / (bars.length - 1)) * px : 0;
    return all.filter((x) => x.kind === 'section' || (x.kind === 'bar' ? barPx >= 4 : beatPx >= 5)).map((x) => ({ ...x, label: x.kind === 'bar' && barPx >= 28 }));
  }, [pieceGrid, viewFrom, viewSpan, lanes.w]);

  // a clip's right edge: drag to set the scene's length in 0.1 s steps, written once on release; Esc cancels, arrows nudge
  const dragEdge = (e: React.PointerEvent, id: string, d0: number) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const total = timeline.duration;
    const perMs = lanes.w / viewSpan;
    let last = d0;
    const move = (ev: PointerEvent) => {
      last = snapSceneMs(d0 + (ev.clientX - x0) / perMs);
      p.onDrag({ id, ms: last, total });
    };
    const end = (commit: boolean) => {
      p.onDrag(null);
      if (commit && last !== d0) setSceneDuration(id, last);
    };
    listenDrag(move, end);
  };
  // the cover pin: drag along the axis to another frame; the stage follows so the frame shows as it moves
  const dragPin = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    pause();
    const rect = (e.currentTarget.closest('.maxis') as HTMLElement).getBoundingClientRect();
    const msAt = (x: number) => Math.max(0, Math.min(timeline.duration, viewFrom + ((x - rect.left) / Math.max(1, rect.width)) * viewSpan));
    let last = msAt(e.clientX);
    setPinMs(last);
    seek(last / rate);
    const move = (ev: PointerEvent) => {
      last = msAt(ev.clientX);
      setPinMs(last);
      seek(last / rate);
    };
    const end = (commit: boolean) => {
      setPinMs(null);
      if (commit) setCoverAt(last);
    };
    listenDrag(move, end);
  };
  const commitLength = (text: string) => {
    const v = Number(text.trim().replace(/s$/, ''));
    if (current && Number.isFinite(v) && v > 0) setSceneDuration(current.id, snapSceneMs(v * 1000 * rate, 1));
  };

  // the element rows under the scene blocks: the animated elements of the scene under the playhead
  const elementLanes = useLanes(motion, p.format, !cover && current ? current.id : null);
  const audioSelected = useStore((s) => s.motionView?.audio ?? null);
  const [openLane, setOpenLane] = useState<number | null>(null);
  // most pieces never need the rows, so they start folded; the choice stays with this browser
  const [lanesOpen, setLanesOpen] = useState(() => readPref(LANES_KEY) === 'open');
  const toggleLanes = () => {
    writePref(LANES_KEY, lanesOpen ? 'closed' : 'open');
    setLanesOpen(!lanesOpen);
  };
  const [barDraft, setBarDraft] = useState<BarDraft | null>(null);
  const [keyDraft, setKeyDraft] = useState<{ tid: number; prop: string; index: number; t: number } | null>(null);
  // the playhead within the scene, in authored ms
  const playAt = current ? Math.max(0, Math.min(current.duration, time * rate - current.start)) : 0;
  const seekScene = (ms: number) => current && seek((current.start + Math.max(0, Math.min(current.duration, ms))) / rate);
  // the label column has no scrollbar of its own: it follows the rows
  const labelScroll = useRef<HTMLDivElement>(null);
  const rowsScroll = useRef<HTMLDivElement>(null);
  // the rows' scrollbar sits in a gutter outside the axis, as wide as this browser draws it
  useLayoutEffect(() => {
    const el = rowsScroll.current;
    // a hidden or unmeasured strip keeps the CSS fallback
    if (el && el.clientWidth > 0) el.style.setProperty('--sbw', `${el.offsetWidth - el.clientWidth}px`);
  }, [lanesOpen, elementLanes.length]);
  const syncLabels = () => {
    if (labelScroll.current && rowsScroll.current) labelScroll.current.scrollTop = rowsScroll.current.scrollTop;
  };

  return (
    <div className="mtimeline">
      <div className="mbar">
        <button className="mplay" onClick={playing ? pause : play} disabled={!p.ready} aria-disabled={!p.ready} aria-describedby={p.ready ? undefined : 'mplay-why'} title={p.ready ? undefined : p.notReadyReason} aria-label={playing ? t('motion.stage.pause') : t('motion.stage.play')}>
          {playing ? <PauseFilled /> : <PlayFilled />}
        </button>
        {/* a disabled Play must say why next to itself, not only in the hint over the stage */}
        {!p.ready && (
          <span className="mplaywhy" id="mplay-why" title={p.notReadyReason}>
            {p.notReadyReason}
          </span>
)}
        {motion.audio.length > 0 && (
          <button
            className="btn ghost sm msoundmute"
            aria-pressed={p.soundMuted}
            onClick={p.toggleSound}
            title={p.soundMuted ? t('motion.sound.unmute') : t('motion.sound.mute')}
            aria-label={p.soundMuted ? t('motion.sound.unmute') : t('motion.sound.mute')}
          >
            {p.soundMuted ? <VolumeOff /> : <Volume />}
          </button>
        )}
        <span className="mtime">
          <b>{secs(time)}</b> / {secs(duration)} s
        </span>
        {!cover && current && (
          <label className="mdur" title={t('motion.stage.sceneLengthHint')}>
            {t('motion.stage.sceneLength')}
            <input
              key={`${current.id}:${current.duration}:${rate}`}
              className="input"
              defaultValue={+(current.duration / rate / 1000).toFixed(2)}
              inputMode="decimal"
              aria-label={t('motion.stage.sceneLength')}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') {
                  (e.target as HTMLInputElement).value = String(+(current.duration / rate / 1000).toFixed(2));
                  (e.target as HTMLInputElement).blur();
                }
              }}
              onBlur={(e) => commitLength(e.target.value)}
            />
            s
          </label>
        )}
        <button className="btn ghost sm" onClick={() => afterAdd(addScene(!cover && current ? current.id : null))} title={t('motion.stage.sceneAddHint')}>
          {t('motion.stage.sceneAdd')}
        </button>
        <button className="btn ghost sm mlanestoggle" aria-expanded={lanesOpen} onClick={toggleLanes} title={lanesOpen ? t('motion.lanes.hideHint') : t('motion.lanes.showHint')}>
          <Chevron open={lanesOpen} />
          {t('motion.lanes.toggle', { count: elementLanes.length })}
        </button>
        <button
          className={`btn ghost sm mzoom${zoomed ? ' on' : ''}`}
          aria-pressed={zoomed}
          disabled={cover || !current}
          onClick={toggleZoom}
          title={zoomed ? t('motion.zoom.pieceHint') : t('motion.zoom.sceneHint')}
        >
          {zoomed ? <ZoomOut /> : <ZoomIn />}
          {zoomed ? t('motion.zoom.piece') : t('motion.zoom.scene')}
        </button>
        {!cover && current && !onCoverFrame && (
          <button className="btn ghost sm mcoverset" onClick={() => (pause(), setCoverAt(time * rate))} title={t('motion.stage.coverFrameHint')}>
            <Picture />
            {t('motion.stage.coverFrame')}
          </button>
        )}
        <span className="mwhere" title={cover || onCoverFrame ? t('motion.stage.whereCover') : stageLanded ? t('motion.stage.whereLanded') : t('motion.stage.whereHint')}>
          {cover
            ? t('motion.stage.whereCover')
            : onCoverFrame
              ? t('motion.stage.whereCoverAt', { time: secs(time) })
            : current
              ? stageLanded
                ? t('motion.stage.whereLandedValue', { scene: current.id, time: secs(stageAt) })
                : `${current.id} · ${secs(stageAt)} s`
              : ''}
        </span>
      </div>
      <div className="mlanes">
        {lanesOpen && <BandResizer id="motionlanes" name={t('motion.lanes.name')} />}
        <div className="mcoverslot">
          <div className="mcoverhead">{t('motion.stage.coverAxis')}</div>
          <div className="mcovertrack">
            {coverScene ? (
              <>
                <button
                  className={`mcoverclip${cover ? ' on' : ''}`}
                  aria-pressed={cover}
                  onClick={() => (pause(), p.showCover())}
                  title={t('motion.stage.coverHint')}
                >
                  <span className="mname">
                    {t('motion.stage.cover')}
                    {notesOf(scenes[coverScene]) && <i className="mnotedot" title={t('motion.notes.onScene')} />}
                  </span>
                  <span className="mlen">{coverScene}</span>
                </button>
                <button className="mcoverx" aria-label={t('motion.stage.coverRemove')} title={t('motion.stage.coverRemoveHint')} onClick={removeCover}>
                  ×
                </button>
              </>
            ) : coverAt !== null ? (
              <>
                <button
                  className={`mcoverclip frame${onCoverFrame ? ' on' : ''}`}
                  aria-pressed={onCoverFrame}
                  onClick={() => seek(coverAt / rate)}
                  title={t('motion.stage.coverAtHint', { time: secs(coverAt / rate) })}
                >
                  <span className="mname">{t('motion.stage.cover')}</span>
                  <span className="mlen">{t('motion.stage.coverAtShort', { time: secs(coverAt / rate) })}</span>
                </button>
                <button className="mcoverx" aria-label={t('motion.stage.coverRemove')} title={t('motion.stage.coverRemoveHint')} onClick={removeCover}>
                  ×
                </button>
              </>
            ) : (
              <button
                className="mcoverclip add"
                onClick={() => {
                  pause();
                  addCover();
                  p.showCover();
                }}
                title={t('motion.stage.coverAddHint')}
              >
                {t('motion.stage.coverAdd')}
              </button>
            )}
          </div>
          {lanesOpen && (
            <div className="mlanescroll" ref={labelScroll}>
              <LaneLabels lanes={elementLanes} open={openLane} setOpen={setOpenLane} />
            </div>
          )}
        </div>
        <div className={`maxis${zoomed ? ' zoomed' : ''}`} ref={lanesRef}>
          <div className="mruler">
            {ticks.map((ms) => (
              <i key={ms} className={ms % labelStep === 0 ? 'major' : undefined} style={{ left: `${((ms - pFrom) / pSpan) * 100}%` }}>
                {ms % labelStep === 0 && <span>{+(ms / 1000).toFixed(1)}s</span>}
              </i>
            ))}
            {gridMarks.map((x) => (
              <b
                key={`${x.kind}${x.at}`}
                className={`mgt ${x.kind}`}
                style={{ left: at(x.at) }}
                title={x.kind === 'bar' ? t('motion.stage.gridBar', { n: x.n }) : x.kind === 'section' ? t('motion.stage.gridSection', { name: x.name }) : t('motion.stage.gridBeat')}
              >
                {x.kind === 'bar' && x.label && <span>{x.n}</span>}
                {x.kind === 'section' && <span>{x.name}</span>}
              </b>
            ))}
            <input className="mscrub" type="range" min={Math.round(pFrom)} max={Math.max(Math.round(pFrom) + 1, Math.round(zoomed ? pFrom + pSpan : duration))} step={1} value={Math.round(time)} onChange={(e) => seek(Number(e.target.value))} aria-label={t('motion.stage.time')} />
          </div>
          <div className="mscenes" aria-label={t('motion.stage.scenes')}>
            {timeline.scenes.map((w, i) => {
              // a scene's clip runs to where the next one takes over, so clips and playhead share one axis
              const end = timeline.scenes[i + 1]?.start ?? timeline.duration;
              const hint = w.transition.kind !== 'cut'
                ? t('motion.stage.sceneJumpTransition', { scene: w.id, time: secs(w.duration / rate), transition: w.transition.kind })
                : t('motion.stage.sceneJump', { scene: w.id, time: secs(w.duration / rate) });
              return (
                <Fragment key={w.id}>
                  <button
                    className={`mscene${!cover && current?.id === w.id ? ' on' : ''}${w.transition.kind !== 'cut' ? ' blend' : ''}${sceneDrop?.id === w.id ? ` drop-${sceneDrop.where}` : ''}`}
                    style={{ left: at(w.start), width: span(end - w.start) }}
                    data-scene-id={w.id}
                    onPointerDown={(e) => startSceneDrag(e, w.id)}
                    onClick={() => {
                      if (sceneDragged.current) return;
                      seek(w.start / rate);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ x: e.clientX, y: e.clientY, id: w.id });
                    }}
                    onDoubleClick={() => seek(Math.max(w.start, end - 1000 / (motion.fps || 30)) / rate)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                      e.preventDefault();
                      e.stopPropagation();
                      void deleteScene(w.id);
                    }}
                    title={hint}
                  >
                    <span className="mname">
                      {w.id}
                      {notesOf(scenes[w.id]) && <i className="mnotedot" title={t('motion.notes.onScene')} />}
                    </span>
                    <span className="mlen">{secs(w.duration / rate)}s</span>
                  </button>
                  <span
                    className="mgrip"
                    role="separator"
                    aria-orientation="vertical"
                    tabIndex={0}
                    aria-label={t('motion.stage.sceneEdge', { scene: w.id })}
                    title={t('motion.stage.sceneEdge', { scene: w.id })}
                    style={{ left: at(end) }}
                    onPointerDown={(e) => dragEdge(e, w.id, w.duration)}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                      e.preventDefault();
                      e.stopPropagation();
                      setSceneDuration(w.id, snapSceneMs(w.duration + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1000 : 100)));
                    }}
                  />
                  <BeatMarkers
                    scene={w.id}
                    source={scenes[w.id]}
                    start={w.start}
                    at={at}
                    rate={rate}
                    msAt={(x, axis) => {
                      const r = axis.getBoundingClientRect();
                      return viewFrom + ((x - r.left) / Math.max(1, r.width)) * viewSpan;
                    }}
                    onSeek={(ms) => (pause(), seek(ms / rate))}
                  />
                  {w.transition.kind !== 'cut' && timeline.scenes[i + 1] && (
                    <TransitionMarker
                      from={w}
                      to={timeline.scenes[i + 1]}
                      scenes={scenes}
                      format={p.format}
                      formats={formats}
                      rate={rate}
                      left={at(timeline.scenes[i + 1].start)}
                      width={span(Math.max(0, w.start + w.duration - timeline.scenes[i + 1].start))}
                      onSeek={(ms) => (pause(), seek(ms / rate))}
                    />
                  )}
                </Fragment>
              );
            })}
          </div>
          <SoundLane
            motion={motion}
            axisMs={axisMs}
            rate={rate}
            time={time}
            selected={audioSelected}
            durations={p.durations}
            missing={p.missing}
            pause={pause}
            windows={timeline.scenes}
          />
          {lanesOpen && (
            <div className="mlanescroll rows" ref={rowsScroll} onScroll={syncLabels}>
              {current && elementLanes.length > 0 ? (
                <LaneRows
                  motion={motion}
                  lanes={elementLanes}
                  file={sceneFile(current.id)}
                  sceneStart={current.start}
                  sceneDur={current.duration}
                  axisMs={viewSpan}
                  viewFrom={viewFrom}
                  perMs={lanes.w / viewSpan}
                  playAt={playAt}
                  open={openLane}
                  setOpen={setOpenLane}
                  draft={barDraft}
                  keyDraft={keyDraft}
                  onDrag={setBarDraft}
                  onKeyDrag={setKeyDraft}
                  axisRect={() => lanesRef.current?.getBoundingClientRect() ?? null}
                  grid={sceneGrid}
                  seekScene={seekScene}
                />
              ) : (
                <p className="mlanesempty">{t('motion.lanes.empty')}</p>
              )}
            </div>
          )}
          {menu && (
            <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('motion.stage.sceneMenu')}>
              <ItemMenuItems
                close={() => setMenu(null)}
                axis="horizontal"
                onAdd={() => afterAdd(addScene(menu.id))}
                onDuplicate={() => afterAdd(duplicateScene(menu.id))}
                duplicateLabel={t('motion.stage.duplicateScene')}
                onEarlier={motion.order[0] === menu.id ? null : () => moveScene(menu.id, -1)}
                onLater={motion.order.at(-1) === menu.id ? null : () => moveScene(menu.id, 1)}
                extra={
                  <>
                    <MenuItem label={t('common.item.moveToEnd')} disabled={motion.order.at(-1) === menu.id} onSelect={() => (setMenu(null), moveSceneTo(menu.id, 'last'))} />
                    <MenuItem label={t('crossKind.copyPage')} onSelect={() => (setMenu(null), copyPageById(menu.id))} />
                    <SendToItems page={menu.id} close={() => setMenu(null)} />
                  </>
                }
                onCopyLink={sceneLink(menu.id)}
                onDelete={() => void deleteScene(menu.id)}
              />
            </Menu>
          )}
          {!cover && axis > 0 && <div className="mhead" style={{ left: `${((time - pFrom) / pSpan) * 100}%` }} />}
          {coverAt !== null && axisMs > 0 && (
            <div className={`mcoverpin${pinMs !== null ? ' dragging' : ''}`} style={{ left: at(coverAt) }}>
              <span
                role="slider"
                tabIndex={0}
                aria-label={t('motion.stage.coverPinLabel')}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(coverAt / rate)}
                aria-valuetext={t('motion.stage.coverAt', { time: secs(coverAt / rate) })}
                title={t('motion.stage.coverPin', { time: secs(coverAt / rate) })}
                onPointerDown={dragPin}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                  e.preventDefault();
                  e.stopPropagation();
                  const next = Math.max(0, Math.min(timeline.duration, coverAt + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1000 : frameMs)));
                  setCoverAt(next);
                  seek(next / rate);
                }}
              >
                <Picture />
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
