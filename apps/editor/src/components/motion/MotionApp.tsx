import { editorQuery } from '../../sdk/runtime';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CONTENT_FILE, MOTION_FILE, attrsForFormat, parseBeats, parseDc, parseScroll, rootElement, audioIssues, formatTime, isScorePath, motionTimeline, parseScore, scoreIssues, parseMotion, parseTime, primaryFormat, sceneFile, sceneGridOf, sceneTiming, speedOf, DEFAULT_SCENE_MS } from '@dc/core';
import { api } from '../../api';
import { editMotion, motionImport, motionLocator, movePathKey, setSpeed } from './motion';
import { watchMotion } from './selfCheck';
import { notesOf } from '../slides/slides';
import { FileMenu } from '../FileMenu';
import { VideoExportDialog, type ScenePick } from './VideoExportDialog';
import { KindTopBar, BarButton } from '../TopBar';
import { display, toast, useStore } from '../../store';
import { scoreEnabled } from '../../experimental';
import { isSaving } from '../../editEngine';
import { ExpandPanel } from '../ContentForm';
import { KindContext, KindJournal, KindPanel } from '../KindOverlays';
import { PromptBar } from '../PromptBar';
import { Alpha, Checklist, Film, FileSvg, Gif as GifIcon, CopyPicture, Note, Picture, VectorI } from '../icons';
import { replaceUrl } from '../../host';
import { motionKeys } from '../../shortcuts';
import { SlideFrame } from '../slides/SlideFrame';
import { MotionFrame, type MotionControl, type MotionCoverSpec, type MotionInfo, type MotionPlayerFailure } from './MotionFrame';
import { useBoardFiles } from '../../boards';
import { useContentText } from '../../contentValues';
import { useElementSize } from '../../hooks';
import { Timeline } from './Timeline';
import { ScrollMap } from './ScrollMap';
import { MotionIssues, MotionNotes } from './MotionSidePanes';
import { useMotionExport } from './useMotionExport';
import { ExportProgress } from './ExportProgress';
import { useAudioPreview } from './audioPreview';
import { useFrameRev } from '../../frameRev';
import { readPref, writePref } from '../../local';


const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];


/** The motion.json text and every scene file it names, as one key that changes when any of them does. */
function useSources(): { motionText: string; scenes: Record<string, string> } {
  const key = useStore((s) => {
    const text = display(s, MOTION_FILE) ?? '';
    const m = parseMotion(text);
    const ids = [...m.order, ...(m.cover && 'scene' in m.cover ? [m.cover.scene] : [])];
    return JSON.stringify([text, ids.map((id) => [id, display(s, sceneFile(id)) ?? null])]);
  });
  return useMemo(() => {
    const [motionText, pairs] = JSON.parse(key) as [string, [string, string | null][]];
    const scenes: Record<string, string> = {};
    for (const [id, src] of pairs) if (src !== null) scenes[id] = src;
    return { motionText, scenes };
  }, [key]);
}

/** A value that follows `v` once it has stopped changing for `ms`. */
function useSettled<T>(v: T, ms: number): T {
  const [out, setOut] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setOut(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return out;
}

/**
 * A motion piece: one screen for watching and editing. While it plays, the
 * player draws the whole timeline; paused, the stage is the scene under the
 * playhead, stopped at that time and editable like a slide.
 */
export function MotionApp() {
  // while Claude Code works, an open piece writes .runs.json for it
  useEffect(() => watchMotion(), []);
  const connected = useStore((s) => s.connected);
  const saving = useStore(isSaving);
  const journalOpen = useStore((s) => s.journalOpen);
  const pane = useStore((s) => s.pane);
  const panelOpen = pane === 'inspector' || pane === 'review' || pane === 'chat';
  const barCollapsed = useStore((s) => s.barCollapsed);
  const barInPane = pane === 'chat';
  const { t } = useTranslation();
  const project = useStore((s) => s.project);
  const { motionText, scenes } = useSources();
  const boardFiles = useBoardFiles(Object.keys(scenes).map(sceneFile));
  // the player asks for the piece's files again only when one it names changed (pictures, sounds in motion.json, fonts)
  const texts = useMemo(() => [motionText, ...Object.values(scenes), ...Object.values(boardFiles)], [motionText, scenes, boardFiles]);
  const assetRev = useFrameRev(texts);
  const base = project ? api.frameBase(project, assetRev) : '';
  // an adopted piece's words ride with the files the player takes (.design/content-i18n.md §13)
  const contentText = useContentText();
  const playerFiles = useMemo(() => (contentText === undefined ? boardFiles : { ...boardFiles, [CONTENT_FILE]: contentText }), [boardFiles, contentText]);
  const motion = useMemo(() => parseMotion(motionText), [motionText]);
  const playScenes = useMemo(() => Object.fromEntries(motion.order.filter((id) => id in scenes).map((id) => [id, scenes[id]])), [motion, scenes]);
  const formats = Object.keys(motion.formats);
  const primary = primaryFormat(motion);
  const [format, setFormat] = useState(() => {
    const f = editorQuery().get('f');
    return f && f in motion.formats ? f : primary;
  });
  const viewFormat = useStore((s) => s.motionView?.format);
  const fmt = format in motion.formats ? format : primary;
  // the piece's own speed, saved in motion.json: what plays here is what exports
  const rate = speedOf(motion.speed);

  // the timeline, from the files themselves: the stage needs it before (and without) the player
  // a clip's right edge being dragged: its new length shows at once, on the axis as it was when the drag began
  const [drag, setDrag] = useState<{ id: string; ms: number; total: number } | null>(null);
  const timeline = useMemo(
    () =>
      motionTimeline(
        motion.order
          .filter((id) => id in scenes)
          .map((id) => {
            const timing = sceneTiming(scenes[id]);
            return { id, ...timing, duration: drag?.id === id ? formatTime(drag.ms) : timing.duration };
          }),
      ),
    [motion, scenes, drag],
  );
  const duration = timeline.duration / rate;
  const axisMs = drag ? Math.max(drag.total, timeline.duration) : timeline.duration;
  const axis = axisMs / rate;

  // the cover is a scene before 0 s, or a frame of the video (authored ms); with none, the video's first frame stands for it
  const coverScene = motion.cover && 'scene' in motion.cover && scenes[motion.cover.scene] !== undefined ? motion.cover.scene : null;
  const coverAt = motion.cover && 'at' in motion.cover ? motion.cover.at : null;
  const coverSpec = useMemo<MotionCoverSpec | undefined>(
    () => (coverScene ? { scene: coverScene, html: scenes[coverScene] } : coverAt !== null ? { at: coverAt } : undefined),
    [coverScene, coverAt, scenes],
  );
  const [onCover, setOnCover] = useState(true);
  const cover = !!coverScene && onCover;

  const control = useRef<MotionControl | null>(null);
  const opened = useRef(false);
  const [info, setInfo] = useState<MotionInfo | null>(null);
  const [time, setTime] = useState(0);
  const tRef = useRef(time);
  tRef.current = time;
  const [playing, setPlaying] = useState(false);
  // the player is not running, and why: shown over the stage with a retry, and as the play button's reason
  const [failure, setFailure] = useState<MotionPlayerFailure | null>(null);
  // changed by Retry to mount a fresh player frame (a script that never loaded, a runtime that stopped answering)
  const [playerAttempt, setPlayerAttempt] = useState(0);
  const failureText = failure ? t(`motion.player.error.${failure.code}`, { detail: 'detail' in failure ? failure.detail : '' }) : null;
  const [effectErrors, setEffectErrors] = useState<{ scene: string; code: string; detail: string }[]>([]);
  // one hint per cause, naming every scene it hits
  const effectErrorGroups = useMemo(() => {
    const out: { code: string; detail: string; scenes: string[] }[] = [];
    for (const e of effectErrors) {
      const g = out.find((x) => x.code === e.code && x.detail === e.detail);
      if (g) g.scenes.push(e.scene);
      else out.push({ code: e.code, detail: e.detail, scenes: [e.scene] });
    }
    return out;
  }, [effectErrors]);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [soundMuted, setSoundMuted] = useState(() => readPref('dc.motionSound') === 'muted');
  // soundtrack scores (`.design/music-score.md`): only while the feature is on, the text of each score the piece may name
  const scoreOn = scoreEnabled();
  const projectFiles = useStore((s) => s.files);
  const scoreTexts = useMemo(
    () => (scoreOn ? Object.fromEntries(Object.keys(projectFiles).filter(isScorePath).map((f) => [f, display(useStore.getState(), f) ?? ''])) : {}),
    [scoreOn, projectFiles],
  );
  const sound = useAudioPreview({ clips: motion.audio, base, muted: soundMuted, scores: scoreTexts });
  const soundProblems = useMemo(
    () => [
      ...audioIssues(motion, { scores: scoreOn }).map((i) => ({
        level: i.level,
        // the exact key is one of the audioIssues table; the cast keeps i18next's literal-key typing
        message: t(`motion.audioIssues.${i.code}` as 'motion.audioIssues.audio-bad-src', { ...(i.params ?? {}), n: i.index + 1 }),
      })),
      ...[...sound.missing].map((src) => ({ level: 'error' as const, message: t('motion.audioIssues.audio-missing', { n: motion.audio.findIndex((a) => a.src === src) + 1, src }) })),
      // the score files the piece names: what is wrong in each, with the field (worded in the `cli` area, as `check` words it)
      ...motion.audio.flatMap((a, n) => {
        const text = scoreOn && isScorePath(a.src) ? scoreTexts[a.src] : undefined;
        if (text === undefined) return [];
        const score = parseScore(text);
        const list = score ? scoreIssues(score) : [{ level: 'error' as const, code: 'score-bad-json', path: '', params: undefined }];
        return list.map((i) => ({ level: i.level, message: `${a.src}: ` + t(`cli.audioRules.${i.code}` as 'cli.audioRules.score-bad-bpm', { ...(i.params ?? {}), path: i.path, index: n }) }));
      }),
    ],
    [motion, sound.missing, scoreOn, scoreTexts, t],
  );
  const toggleSound = () => {
    setSoundMuted((m) => {
      writePref('dc.motionSound', m ? 'on' : 'muted');
      return !m;
    });
  };
  const [stageRef, box] = useElementSize<HTMLDivElement>();

  // the player reloads in the background once edits settle, so typing never waits on it
  const player = useSettled(useMemo(() => ({ motion, scenes: playScenes }), [motion, playScenes]), 600);

  // the scene under the playhead; in a transition, the one coming in
  const authored = time * rate;
  const current = timeline.scenes.findLast((w) => authored >= w.start) ?? timeline.scenes[0];
  // the beat grid (`@beat:N`) in the scene on the stage's own time
  const stageWin = timeline.scenes.find((w) => w.id === stage.id);
  const stageGrid = useMemo(() => (stageWin ? sceneGridOf(motion.grid, stageWin.start, rate) : undefined), [motion.grid, stageWin?.start, rate]);
  const stageId = cover ? coverScene! : current?.id;
  const stageAt = cover
    ? (parseTime(sceneTiming(scenes[coverScene!] ?? '').duration) ?? DEFAULT_SCENE_MS)
    : current
      ? Math.max(0, Math.min(current.duration, authored - current.start))
      : 0;
  // while playing, the stage keeps what it showed when paused (it is hidden, and re-rendering it every frame would cost)
  // on a scene's first moment the stage draws the scene landed, as a page: at 0 s most of it hasn't come in yet
  const stageLanded = !cover && !!current && stageAt < 0.5;
  const held = useRef({ id: stageId, at: stageAt, landed: stageLanded });
  if (!playing) held.current = { id: stageId, at: stageAt, landed: stageLanded };
  const stage = held.current;
  // a scrolled scene (`data-scroll`): the map of the whole layout beside the stage
  const stageSource = stage.id ? scenes[stage.id] : undefined;
  const scrollInfo = useMemo(() => {
    const root = stageSource ? rootElement(parseDc(stageSource)) : null;
    if (!root) return null;
    const raw = Object.fromEntries(root.attrs.map((a) => [a.name, a.value]));
    const merged = attrsForFormat(raw, fmt, Object.keys(motion.formats)) ?? raw;
    const spec = parseScroll(merged['data-scroll']);
    if (!spec || 'error' in spec) return null;
    const beats = parseBeats(merged['data-beats']);
    return { spec, beats: 'error' in beats ? [] : beats };
  }, [stageSource, fmt, motion.formats]);

  useEffect(() => {
    document.title = t('motion.docTitle', { title: motion.title });
  }, [motion.title, t]);
  useEffect(() => {
    const u = new URL(location.href);
    if (fmt === primary) u.searchParams.delete('f');
    else u.searchParams.set('f', fmt);
    if (u.href !== location.href) replaceUrl(u);
  }, [fmt, primary]);
  // a format picked elsewhere (the panel added one)
  useEffect(() => {
    if (viewFormat && viewFormat !== format && viewFormat in motion.formats) setFormat(viewFormat);
  }, [viewFormat]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    useStore.setState({ motionView: { format: fmt, primary, scene: stage.id ?? null, at: stage.at, landed: stage.landed, audio: useStore.getState().motionView?.audio ?? null } });
  }, [fmt, primary, stage.id, stage.at, stage.landed]);
  useEffect(() => () => useStore.setState({ motionView: null }), []);
  // a selection belongs to the scene it was made in
  useEffect(() => {
    const sel = useStore.getState().selection;
    if (sel && (sel.kind === 'el' || sel.kind === 'board') && stage.id && sel.file !== sceneFile(stage.id)) useStore.setState({ selection: null });
  }, [stage.id]);


  // a play that cannot start says why: the failure banner is already up, and a player still
  // starting gets a hint (Space would otherwise look like it did nothing)
  const startingHintAt = useRef(0);
  const play = () => {
    if (!info || failure) {
      if (!failure && Date.now() - startingHintAt.current > 2000) {
        startingHintAt.current = Date.now();
        toast(t('motion.player.starting'));
      }
      return;
    }
    setOnCover(false);
    useStore.setState({ menu: null });
    const from = time >= duration - 1 ? 0 : time;
    control.current?.play(from);
    setPlaying(true);
    sound.play(from);
  };
  const pause = () => {
    control.current?.pause();
    setPlaying(false);
    sound.pause();
  };
  const seek = (ms: number) => {
    setOnCover(false);
    control.current?.seek(ms);
    setPlaying(false);
    setTime(Math.max(0, Math.min(duration, ms)));
    sound.pause();
  };
  // the sound follows the stage's clock; a drift over 80 ms restarts it at the playhead
  useEffect(() => {
    if (playing) sound.check(time);
  }, [time, playing, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearSelection = () => {
    const view = useStore.getState().motionView;
    useStore.setState({ selection: null, selected: [], ...(view ? { motionView: { ...view, audio: null } } : {}) });
  };

  // space plays; arrows step a frame (a second with Shift)
  const keys = useRef({ play, pause, seek, playing, fps: motion.fps, duration });
  keys.current = { play, pause, seek, playing, fps: motion.fps, duration };
  // a file a run changed is shown by seeking to its scene (`locate.ts` asks through this)
  const locate = useRef<(f: string) => boolean>(() => false);
  locate.current = (f) => {
    const w = timeline.scenes.find((x) => sceneFile(x.id) === f);
    if (w) seek(w.start / rate);
    return !!w;
  };
  useEffect(() => {
    const mine = (f: string) => locate.current(f);
    motionLocator.current = mine;
    return () => {
      if (motionLocator.current === mine) motionLocator.current = null;
    };
  }, []);
  useEffect(() => {
    motionKeys.handle = (key, meta, shift) => {
      const k = keys.current;
      if (meta) return false;
      if (key === ' ') {
        (k.playing ? k.pause : k.play)();
        return true;
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const step = shift ? 1000 : 1000 / (k.fps || 30);
        k.seek(tRef.current + (key === 'ArrowLeft' ? -step : step));
        return true;
      }
      return false;
    };
    return () => {
      motionKeys.handle = null;
    };
  }, []);

  // a player reload (a file changed, another format or speed) keeps the place, in authored time
  const playerAt = tRef.current;

  // the file name of a stretch: the scene it starts in
  const sceneName = (from: number) => timeline.scenes.findLast((w) => w.start / rate <= from + 1)?.id ?? 'scene';
  const { exportVector, exportAlpha, exporting, cancel, where, exportDialog, setExportDialog, openExportDialog, exportVideo, saveFrame, copyFrame, saveCover } = useMotionExport({ motion, fmt, info, playScenes, base, project, control, at: tRef, pause, sceneName, cover: coverSpec, scores: scoreTexts });

  // a see-through WebM is drawn by the server's Chrome and ffmpeg: offered when this machine has them
  const [alphaOk, setAlphaOk] = useState(false);
  useEffect(() => {
    if (!project) return;
    let live = true;
    api.renderCapabilities().then((c) => live && setAlphaOk(!!c.chrome && !!c.ffmpeg), () => {});
    return () => {
      live = false;
    };
  }, [project]);

  // the scene under the playhead as a range the dialog may offer (not on the cover, which is before the video)
  const scenePick: ScenePick | null = !cover && current ? { name: current.id, from: current.start / rate, to: (current.start + current.duration) / rate } : null;

  const errors = (info?.issues.filter((i) => i.level === 'error').length ?? 0) + soundProblems.filter((i) => i.level === 'error').length;
  const issueCount = (info?.issues.length ?? 0) + soundProblems.length;
  const [W, H] = motion.formats[fmt]?.size ?? [1920, 1080];
  const scale = Math.max(0.01, Math.min(box.w / W, box.h / H));

  return (
    <div className={`app dash motion${panelOpen ? ' with-panel' : ''}`}>
      <KindTopBar
        title={{
          value: motion.title,
          label: t('motion.motionProps.nameLabel'),
          hint: t('common.topbar.rename'),
          onRename: (v) => editMotion((r) => (r.title = v), t('motion.journal.title', { title: v })),
        }}
      >
        {formats.length > 1 && (
          <div className="mseg" role="radiogroup" aria-label={t('motion.bar.formats')}>
            {formats.map((f) => (
              <button key={f} role="radio" aria-checked={f === fmt} className={f === fmt ? 'on' : ''} onClick={() => setFormat(f)} title={`${f} ${motion.formats[f].size.join('×')}`}>
                {f} <span className="faint">{motion.formats[f].size.join('×')}</span>
              </button>
            ))}
          </div>
        )}
        <label className="mspeed" title={t('motion.bar.speedHint')}>
          {t('motion.bar.speed')}
          <select value={String(rate)} onChange={(e) => setSpeed(Number(e.target.value))}>
            {[...new Set([...SPEEDS, rate])]
              .sort((a, b) => a - b)
              .map((v) => (
                <option key={v} value={String(v)}>
                  {v}×
                </option>
              ))}
          </select>
        </label>
        <BarButton
          icon={<Note />}
          label={t('motion.notes.toggle')}
          title={t('motion.notes.hint')}
          on={notesOpen}
          badge={motion.note || Object.values(scenes).some((src) => notesOf(src)) ? <i className="mnotedot" /> : null}
          onClick={() => setNotesOpen(!notesOpen)}
          data-notes-toggle=""
        />
        <BarButton
          icon={<Checklist />}
          label={t('motion.bar.issues')}
          title={t('motion.bar.issuesHint')}
          on={issuesOpen}
          badge={issueCount ? <span className={`badge${errors ? '' : ' blue'}`}>{issueCount}</span> : null}
          onClick={() => setIssuesOpen(!issuesOpen)}
        />
        {exporting && (
          <ExportProgress exporting={exporting} where={where(exporting.route)} onCancel={cancel} />
        )}
        <FileMenu
          target={motionImport}
          label={t('motion.bar.importLabel')}
          items={[
            { id: 'video', label: t('common.transfer.label.video'), hint: t('common.transfer.hint.motionVideo', { size: `${W}×${H}`, fps: info?.fps ?? motion.fps }), icon: <Film />, disabled: !info || !!exporting, run: () => void openExportDialog() },
            { id: 'gif', label: t('common.transfer.label.gif'), hint: t('common.transfer.hint.motionGif'), icon: <GifIcon />, disabled: !info || !!exporting, run: () => void openExportDialog('gif') },
            { id: 'webm-alpha', label: t('common.transfer.label.webmAlpha'), hint: alphaOk ? t('common.transfer.hint.motionWebm') : t('common.transfer.hint.motionWebmNone'), icon: <Alpha />, disabled: !info || !!exporting || !alphaOk, run: () => void exportAlpha() },
            { id: 'lottie', label: t('common.transfer.label.lottie'), hint: t('common.transfer.hint.motionLottie'), icon: <VectorI />, disabled: !info || !!exporting, rule: true, run: () => void exportVector('lottie') },
            { id: 'dotlottie', label: t('common.transfer.label.dotLottie'), hint: t('common.transfer.hint.motionDotLottie'), icon: <VectorI />, disabled: !info || !!exporting, run: () => void exportVector('dotlottie') },
            { id: 'svg', label: t('common.transfer.label.svg'), hint: t('common.transfer.hint.motionSvg'), icon: <FileSvg />, disabled: !info || !!exporting, run: () => void exportVector('svg') },
            { id: 'cover', label: t('common.transfer.label.cover'), hint: coverSpec ? t('common.transfer.hint.motionCover') : t('common.transfer.hint.motionCoverNone'), icon: <Picture />, disabled: !info, rule: true, run: saveCover },
            { id: 'frame', label: t('common.transfer.label.png'), hint: t('common.transfer.hint.motionFrame'), icon: <Picture />, disabled: !info, run: saveFrame },
            { id: 'copy-png', label: t('common.transfer.label.copyPng'), hint: t('common.transfer.hint.motionFrame'), icon: <CopyPicture />, disabled: !info, run: copyFrame },
          ]}
        />
      </KindTopBar>
      <main className="mmain">
        <div ref={stageRef} className="mstage" onPointerDown={(e) => e.target === e.currentTarget && clearSelection()}>
          {!motion.order.length && <div className="lhint">{t('motion.stage.noScenes')}</div>}
          {box.w > 0 && motion.order.length > 0 && (
            <div className="mstack" onPointerDown={(e) => e.target === e.currentTarget && clearSelection()}>
              <div className={`mlayer${playing || exporting ? ' on' : ''}`} aria-hidden={!playing && !exporting}>
                <MotionFrame
                  motion={player.motion}
                  scenes={player.scenes}
                  format={fmt}
                  speed={rate}
                  at={playerAt}
                  base={base}
                  files={playerFiles}
                  box={box}
                  title={t('motion.stage.playerTitle')}
                  control={control}
                  reloadToken={playerAttempt}
                  onLoaded={(i) => {
                    // a piece whose cover is a frame opens on that frame, as one with a cover scene opens on it
                    if (!opened.current && coverAt !== null && !coverScene && tRef.current === 0) {
                      const at = Math.min(i.duration, coverAt / i.speed);
                      control.current?.seek(at);
                      setTime(at);
                    }
                    opened.current = true;
                    setInfo(i);
                    setEffectErrors(i.effectErrors ?? []);
                    setPlaying(false);
                    sound.pause();
                  }}
                  onTime={(v) => keys.current.playing && setTime(v)}
                  onEnded={() => {
                    setPlaying(false);
                    sound.pause();
                  }}
                  onPlayerFailure={(f) => {
                    setFailure(f);
                    if (f) {
                      setPlaying(false);
                      sound.pause();
                    }
                  }}
                  onEffectError={(e) => setEffectErrors((p) => (p.some((x) => x.scene === e.scene && x.code === e.code && x.detail === e.detail) ? p : [...p, e]))}
                />
              </div>
              {/* the player is a frame, so clicks on it never reach here: a clear layer pauses instead */}
              {playing && <button className="mcatch" aria-label={t('motion.stage.pauseLabel')} title={t('motion.stage.pauseHint')} onClick={pause} />}
              {stage.id && scenes[stage.id] !== undefined && (
                <div className={`mlayer medit${playing ? '' : ' on'}`} aria-hidden={playing}>
                  <SlideFrame
                    id={stage.id}
                    scale={scale}
                    use="stage"
                    scene={{
                      file: sceneFile(stage.id),
                      faces: motion.faces,
                      info: { format: fmt, formats, size: [W, H], t: stage.at, landed: stage.landed, pathEditable: true, grid: stageGrid },
                      onPathKey: (m) => movePathKey(sceneFile(stage.id!), m.tid, m.t, m.dx, m.dy),
                    }}
                  />
                </div>
              )}
            </div>
          )}
          {scrollInfo && !cover && current && (
            <ScrollMap spec={scrollInfo.spec} beats={scrollInfo.beats} at={stage.at} onSeek={(ms) => seek((current.start + ms) / rate)} />
          )}
          {failure && (
            <div className="mplayererror" role="alert" data-player-error={failure.code}>
              <span>{failureText}</span>
              <button
                className="btn sm"
                data-player-retry=""
                onClick={() => {
                  setFailure(null);
                  setInfo(null);
                  setPlaying(false);
                  setPlayerAttempt((n) => n + 1);
                }}
              >
                {t('motion.player.retry')}
              </button>
            </div>
          )}
          {effectErrorGroups.map((g) => (
            <div key={`${g.code}:${g.detail}`} className="dashhint">
              {t(g.code === 'fallback' ? 'motion.effect.fallback' : g.code === 'no-webgl2' ? 'motion.effect.noWebgl2' : g.code === 'shader' ? 'motion.effect.shader' : 'motion.effect.draw', { scenes: g.scenes.map((x) => `“${x}”`).join(', '), detail: g.detail })}
            </div>
          ))}
        </div>
        <Timeline
          motion={motion}
          scenes={scenes}
          timeline={timeline}
          format={fmt}
          axisMs={axisMs}
          axis={axis}
          rate={rate}
          time={time}
          duration={duration}
          ready={!!info && !failure}
          notReadyReason={failureText ?? t('motion.player.starting')}
          playing={playing}
          cover={cover}
          coverScene={coverScene}
          coverAt={coverAt}
          current={current}
          stageAt={stageAt}
          stageLanded={stageLanded}
          play={play}
          pause={pause}
          seek={seek}
          showCover={() => setOnCover(true)}
          onDrag={setDrag}
          soundMuted={soundMuted}
          toggleSound={toggleSound}
          durations={sound.durations}
          missing={sound.missing}
        />
        {notesOpen && <MotionNotes motion={motion} scenes={scenes} sceneId={stage.id} />}
        {issuesOpen && <MotionIssues info={info} sound={soundProblems} />}
        <div className={`mprompt${barInPane ? ' in-pane' : barCollapsed ? ' collapsed' : ''}`}>
          <PromptBar />
        </div>
      </main>
      {exportDialog && info && (
        <VideoExportDialog
          size={[W, H]}
          fps={info.fps}
          duration={info.duration}
          scene={scenePick}
          hasCover={!!coverSpec}
          coverFirst={motion.coverFirstFrame === true}
          viaServer={exportDialog.viaServer}
          initialFormat={exportDialog.format}
          onClose={() => setExportDialog(null)}
          onStart={(o) => {
            const via = exportDialog.viaServer;
            setExportDialog(null);
            void exportVideo(o, via);
          }}
        />
      )}
      <KindPanel when={panelOpen} />
      <KindContext />
      <ExpandPanel />
      <KindJournal />
    </div>
  );
}
