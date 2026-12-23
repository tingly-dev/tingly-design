import { actionSource } from '../sdk/actions';
import { editability } from '../editability';
import { portalContainer, showExports, supports } from '../sdk/runtime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { fmtShortDateTime } from '../format';
import { keepsChanges, NOTE_SIZES, attr, isShape, sandboxDoc, isPageKind, pageIdOf, type FromRuntime, type ToRuntime } from '@dc/core';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  flipSelection,
  orderSelection,
  paste,
  resetCrop,
  selectedElement,
  shiftCanvasRow,
  startCrop,
  ungroupSelection,
  updateNote,
  wrapSelection,
} from '../actions';
import { api, type GitState, type Stage, type StagePlan } from '../api';
import { canvasOf, display, toast, useCanvas, useStore } from '../store';
import { contentValuesOf } from '../contentValues';
import { moveSelectionToBoard, moveTargets } from '../canvasMove';
import { gotoBoard } from './canvas/view';
import { restoreStage } from '../stageRestore';
import { getClip } from '../clipboard';
import { lockOf } from '../layerFlags';
import { TEXT_COLORS, sizeOf } from './canvas/Item';
import { copyPng, savePng } from './canvas/Board';
import { copyNotePng, saveNotePng } from './canvas/noteExport';
import { copyOriginalImage, saveOriginalImage } from '../imageExport';
import { Menu, MenuDivider, MenuItem } from './Menu';
import { Segmented } from './Segmented';
import { Close } from './icons';
import { SERVER } from '../base';
import { currentLanguage, htmlLang } from '../i18n';
import { installedFaces, useInstalled } from './ds/ds';
import { Dialog } from './Dialog';
import { SendToItems } from './SendTo';
import { copyLinkTo } from '../pageLink';

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

// ---------------------------------------------------------------- context menu

export function ContextMenu() {
  const { t } = useTranslation();
  const menu = useStore((s) => s.menu);
  const sel = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const kind = useStore((s) => s.kind);
  const canvas = useCanvas();
  const lk = useStore((s) => !!lockOf(s));
  if (!menu || !sel) return null;
  const close = () => useStore.setState({ menu: null });
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const el = sel.kind === 'el' ? selectedElement() : null;
  const noteId = sel.kind === 'note' ? sel.id : null;
  const note = noteId ? canvas.notes[noteId] : undefined;
  const image = noteId && note?.kind === 'image' ? note : undefined;
  const isRoot = !!el && !el.el.parent;
  const hasKids = !!el?.el.children.some((c) => c.kind === 'el');
  // a picture element carries its own file: an src with a hole in it is the template's business, not one picture
  const pic = el && el.el.tag === 'img' && !attr(el.el, 'src')?.includes('{{') ? attr(el.el, 'src') : undefined;
  const base = project ? api.rawBase(project) : '';
  const clip = getClip();
  // a slide, scene or artboard selected on its own is a page: it can be copied or sent to another kind
  const pageArg = sel.kind === 'board' && isPageKind(kind) ? pageIdOf(kind, sel.file) : null;
  return (
    <Menu x={menu.x} y={menu.y} onClose={close} label={t('common.edit')}>
      <MenuItem label={t('canvas.menu.cut')} keys={`${mod}X`} disabled={isRoot || lk || sel.kind === 'board'} onSelect={run(cutSelection)} />
      <MenuItem label={t('common.copy')} keys={`${mod}C`} disabled={sel.kind === 'board' && !pageArg} onSelect={run(copySelection)} />
      {showExports() && <MenuItem label={t('common.transfer.label.copyPng')} disabled={sel.kind === 'note' ? !image : false} onSelect={run(() => (image && project ? void copyNotePng(image, project) : sel.kind !== 'note' && void copyPng(sel.file, sel.kind === 'el' ? sel.tid : undefined)))} />}
      {showExports() && <MenuItem label={t('canvas.menu.savePng')} disabled={sel.kind === 'note' ? !image : false} onSelect={run(() => (image && project ? void saveNotePng(image, project) : sel.kind !== 'note' && void savePng(sel.file, sel.kind === 'el' ? sel.tid : undefined)))} />}
      {image && noteId && (
        <>
          <MenuItem label={t('canvas.menu.crop')} disabled={image.locked} onSelect={run(() => startCrop(noteId))} />
          {image.crop && <MenuItem label={t('canvas.menu.resetCrop')} disabled={image.locked} onSelect={run(() => resetCrop(noteId))} />}
        </>
      )}
      {pic && showExports() && (
        <>
          <MenuItem label={t('canvas.menu.copyImage')} onSelect={run(() => void copyOriginalImage(pic, base))} />
          <MenuItem label={t('canvas.menu.saveImage')} onSelect={run(() => void saveOriginalImage(pic, base))} />
        </>
      )}
      <MenuItem label={t('canvas.menu.paste')} keys={`${mod}V`} disabled={!clip || (lk && clip.kind === 'el')} onSelect={run(paste)} />
      <MenuItem label={t('canvas.menu.duplicate')} keys={`${mod}D`} disabled={isRoot} onSelect={run(duplicateSelection)} />
      <MenuDivider />
      <MenuItem label={t('canvas.menu.toLast')} keys="]" disabled={isRoot || lk} onSelect={run(() => orderSelection('last'))} />
      <MenuItem label={t('canvas.menu.toFirst')} keys="[" disabled={isRoot || lk} onSelect={run(() => orderSelection('first'))} />
      {(sel.kind === 'note' || (sel.kind === 'board' && kind === 'design')) && (
        <>
          <MenuItem label={t('common.item.moveUp')} keys="⌥↑" disabled={lk} onSelect={run(() => shiftCanvasRow(sel.kind === 'note' ? { kind: 'note', id: sel.id } : { kind: 'board', file: sel.file }, -1))} />
          <MenuItem label={t('common.item.moveDown')} keys="⌥↓" disabled={lk} onSelect={run(() => shiftCanvasRow(sel.kind === 'note' ? { kind: 'note', id: sel.id } : { kind: 'board', file: sel.file }, 1))} />
        </>
      )}
      {sel.kind === 'el' && !isRoot && !lk && moveTargets(sel.file).length > 0 && (
        <MenuItem label={t('canvas.move.menu')} keys="M" onSelect={run(() => useStore.setState({ moveMenu: { x: menu.x, y: menu.y } }))} />
      )}
      {sel.kind === 'el' && (
        <>
          <MenuDivider />
          <MenuItem label={t('canvas.menu.group')} keys={`${mod}G`} disabled={isRoot || lk} onSelect={run(() => wrapSelection('group'))} />
          <MenuItem label={t('canvas.menu.ungroup')} keys={`⇧${mod}G`} disabled={isRoot || lk || !hasKids} onSelect={run(ungroupSelection)} />
          <MenuItem label={t('canvas.menu.flipH')} keys="⇧H" disabled={lk} onSelect={run(() => flipSelection('x'))} />
          <MenuItem label={t('canvas.menu.flipV')} keys="⇧V" disabled={lk} onSelect={run(() => flipSelection('y'))} />
          <MenuDivider />
          <MenuItem label={t('canvas.menu.wrapFlex')} keys="⇧A" disabled={isRoot || lk} onSelect={run(() => wrapSelection('flex'))} />
          <MenuItem label={t('canvas.menu.wrapGrid')} disabled={isRoot || lk} onSelect={run(() => wrapSelection('grid'))} />
        </>
      )}
      {sel.kind === 'note' && (
        <>
          <MenuDivider />
          <MenuItem label={t('canvas.menu.flipH')} keys="⇧H" disabled={lk} onSelect={run(() => flipSelection('x'))} />
          <MenuItem label={t('canvas.menu.flipV')} keys="⇧V" disabled={lk} onSelect={run(() => flipSelection('y'))} />
        </>
      )}
      <MenuDivider />
      {pageArg && <SendToItems page={pageArg} close={close} />}
      {sel.kind === 'board' && pageArg && copyLinkTo(sel.file) && <MenuItem label={t('common.item.copyLink')} onSelect={run(copyLinkTo(sel.file)!)} />}
      <MenuItem label={sel.kind === 'board' ? t('canvas.menu.deleteBoard') : t('common.delete')} keys="⌫" danger disabled={isRoot || lk} onSelect={run(() => deleteSelection())} />
    </Menu>
  );
}

// ---------------------------------------------------------------- move to artboard

/** The "Move to artboard…" list, opened from the context menu or the M key. */
export function MoveToBoardMenu() {
  const { t } = useTranslation();
  const menu = useStore((s) => s.moveMenu);
  const sel = useStore((s) => s.selection);
  const canvas = useCanvas();
  if (!menu || sel?.kind !== 'el') return null;
  const close = () => useStore.setState({ moveMenu: null });
  const boards = moveTargets(sel.file);
  return (
    <Menu x={menu.x} y={menu.y} onClose={close} label={t('canvas.move.menu')}>
      {boards.length ? (
        boards.map((f) => (
          <MenuItem
            key={f}
            label={canvas.boards[f]?.title || f.replace(/\.dc\.html$/, '')}
            onSelect={() => {
              close();
              void moveSelectionToBoard(f);
            }}
          />
        ))
      ) : (
        <MenuItem label={t('canvas.move.none')} disabled onSelect={() => {}} />
      )}
    </Menu>
  );
}

// ---------------------------------------------------------------- note format bar

/** Floats above a selected sticky note or title, like the original's. */
export function NoteFormatBar() {
  const sel = useStore((s) => s.selection);
  // only a selected note mounts the bar, so a zoom gesture on an empty canvas subscribes to nothing
  if (sel?.kind !== 'note') return null;
  return <NoteFormatBarFor id={sel.id} />;
}

/** The stage's box, measured when it mounts or resizes: reading it per zoom frame forces a layout. */
function useStageBox(): DOMRect | null {
  const [box, setBox] = useState<DOMRect | null>(null);
  useEffect(() => {
    const el = document.querySelector('.stage');
    if (!el) return;
    const measure = () => setBox(el.getBoundingClientRect());
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return box;
}

function NoteFormatBarFor({ id }: { id: string }) {
  const { t } = useTranslation();
  const view = useStore((s) => s.view);
  const canvas = useCanvas();
  const stage = useStageBox();
  const n = canvas.notes[id];
  if (!stage || !n || n.locked || isShape(n) || n.kind === 'section' || n.kind === 'link') return null;
  const left = stage.left + view.x + n.x * view.zoom;
  const top = stage.top + view.y + n.y * view.zoom - 46;
  const size = sizeOf(n);
  const sizeKey = Object.entries(NOTE_SIZES).find(([, v]) => v === size)?.[0] ?? '';
  const up = (p: Parameters<typeof updateNote>[1], what: string) => updateNote(id, p, what);
  return (
    <div className="fmt" style={{ left: Math.max(8, left), top: Math.max(56, top) }} role="toolbar" aria-label={t('canvas.format.label')} onPointerDown={(e) => e.stopPropagation()}>
      <select aria-label={t('canvas.format.size')} value={sizeKey} onChange={(e) => up({ size: NOTE_SIZES[e.currentTarget.value as keyof typeof NOTE_SIZES] }, 'size')}>
        {!sizeKey && <option value="">{size}px</option>}
        {Object.entries(NOTE_SIZES).map(([k, v]) => (
          <option key={k} value={k}>
            {t(`canvas.format.sizes.${k as keyof typeof NOTE_SIZES}`)} {v}
          </option>
        ))}
      </select>
      <button className="ib" title={t('canvas.format.bold')} aria-label={t('canvas.format.bold')} aria-pressed={n.kind === 'title1' ? n.bold !== false : !!n.bold} onClick={() => up({ bold: n.kind === 'title1' ? n.bold === false : !n.bold }, 'bold')}>
        <b>B</b>
      </button>
      <button className="ib" title={t('canvas.format.italic')} aria-label={t('canvas.format.italic')} aria-pressed={!!n.italic} onClick={() => up({ italic: !n.italic }, 'italic')}>
        <i>I</i>
      </button>
      <button className="ib" title={t('canvas.format.list')} aria-label={t('canvas.format.list')} onClick={() => up({ text: (n.text ?? '').split('\n').map((l) => (l.startsWith('- ') ? l.slice(2) : '- ' + l)).join('\n') }, 'list')}>
        ≡
      </button>
      <span className="sep" style={{ width: 1, height: 18, background: 'var(--line)', margin: '0 2px' }} />
      {(['default', 'red', 'blue', 'green'] as const).map((c) => (
        <button key={c} className="ib" title={t('canvas.format.textColor')} aria-label={t('canvas.format.textColorLabel', { color: c })} aria-pressed={(n.color ?? 'default') === c} onClick={() => up({ color: c === 'default' ? undefined : c }, 'color')}>
          <span className="sw" style={{ background: TEXT_COLORS[c] }} />
        </button>
      ))}
      {!n.kind && (
        <>
          <span className="sep" style={{ width: 1, height: 18, background: 'var(--line)', margin: '0 2px' }} />
          {(['default', 'green', 'blue', 'pink', 'gray'] as const).map((f) => (
            <button key={f} className="ib" title={t('canvas.format.fill')} aria-label={t('canvas.format.fillLabel', { color: f })} aria-pressed={(n.fill ?? 'default') === f} onClick={() => up({ fill: f === 'default' ? undefined : f }, 'fill')}>
              <span className="sw" style={{ background: `var(--note-${f})` }} />
            </button>
          ))}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- full window

/** One artboard, full window, running (play mode). Arrows step through artboards. */
export function FocusView() {
  const { t } = useTranslation();
  const file = useStore((s) => s.focused);
  const source = useStore((s) => (s.focused ? display(s, s.focused) : undefined));
  const canvas = useCanvas();
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const srcdoc = useMemo(() => sandboxDoc(SERVER, 'runtime', htmlLang()), []);
  const order = canvas.order;
  const b = file ? canvas.boards[file] : undefined;
  const project = useStore((s) => s.project);
  const installed = useInstalled();
  const faces = useMemo(() => (project ? installedFaces(installed, api.rawBase(project)) : ''), [installed, project]);

  useEffect(() => {
    if (!file) return;
    setReady(false);
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as FromRuntime;
      if (m?.dc === 'ready') setReady(true);
      if (m?.dc === 'goto') gotoBoard(m.target, file);
      if (m?.dc === 'navigate') gotoBoard(m.href, file);
      if (m?.dc === 'key' && m.key === 'Escape') useStore.setState({ focused: null });
    };
    window.addEventListener('message', onMsg);
    const ro = new ResizeObserver(() => box.current && setSize({ w: box.current.clientWidth, h: box.current.clientHeight }));
    if (box.current) ro.observe(box.current);
    return () => {
      window.removeEventListener('message', onMsg);
      ro.disconnect();
    };
  }, [file]);

  useEffect(() => {
    if (!ready || !file || source === undefined) return;
    const project = useStore.getState().project;
    const msg: ToRuntime = { dc: 'render', file, source, files: {}, props: {}, mode: 'play', selected: null, base: project ? api.rawBase(project) : undefined, faces, content: contentValuesOf(useStore.getState()) };
    frame.current?.contentWindow?.postMessage(msg, '*');
  }, [ready, file, source, faces]);

  useEffect(() => {
    if (!file) return;
    const key = (e: KeyboardEvent) => {
      const i = order.indexOf(file);
      if (e.key === 'Escape') useStore.setState({ focused: null });
      else if (e.key === 'ArrowRight' && i < order.length - 1) useStore.setState({ focused: order[i + 1] });
      else if (e.key === 'ArrowLeft' && i > 0) useStore.setState({ focused: order[i - 1] });
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [file, order]);

  if (!file || !b) return null;
  const fill = b.expand === 'fill';
  const scale = fill ? 1 : Math.min(1, (size.w - 48) / b.w, (size.h - 48) / b.h) || 1;
  const w = fill ? size.w : b.w;
  const h = fill ? Math.max(size.h, b.h) : b.h;
  const i = order.indexOf(file);
  return (
    <div className="focus" role="dialog" aria-label={t('canvas.focus.label', { title: b.title ?? file })}>
      <header>
        <span className="t">{b.title ?? file}</span>
        <span style={{ opacity: 0.6 }}>
          {i + 1} / {order.length}
        </span>
        <span style={{ flex: 1 }} />
        <button className="tb" disabled={i <= 0} onClick={() => useStore.setState({ focused: order[i - 1] })} aria-label={t('canvas.focus.prev')}>
          ←
        </button>
        <button className="tb" disabled={i >= order.length - 1} onClick={() => useStore.setState({ focused: order[i + 1] })} aria-label={t('canvas.focus.next')}>
          →
        </button>
        <button className="tb" onClick={() => useStore.setState({ focused: null })} aria-label={t('canvas.focus.exit')}>
          <Close />
        </button>
      </header>
      <div className="viewport" ref={box}>
        <div style={{ width: w * scale, height: h * scale }}>
          <iframe key={file} ref={frame} title={b.title ?? file} sandbox="allow-scripts allow-popups" srcDoc={srcdoc} style={{ width: w, height: h, transform: `scale(${scale})` }} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- journal

function time(iso: string): string {
  const d = new Date(iso);
  const locale = currentLanguage() === 'zh' ? 'zh-CN' : currentLanguage();
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : fmtShortDateTime(d, locale);
}

/**
 * Committing, said before it happens: which repository and branch the commit lands on, or that the
 * project has none yet and confirming gives it one of its own in its folder. One confirmation, no
 * separate "create a repository" step (.design/project-git.md).
 */
function CommitDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<GitState | null>(null);
  const [message, setMessage] = useState(`design(${project}): update`);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.git(project).then(
      (g) => live && setState(g),
      (e: Error) => (toast(e.message, 'error'), onClose()),
    );
    return () => {
      live = false;
    };
  }, [project, onClose]);
  const fresh = !!state && !state.repo;
  const nothing = !!state && !!state.repo && state.changes === 0;
  const submit = async () => {
    if (!state || busy || nothing || !message.trim()) return;
    setBusy(true);
    const r = await api.commit(project, message.trim(), fresh).catch((e: Error) => ({ ok: false, output: e.message }));
    toast(r.output, r.ok ? 'info' : 'error');
    onClose();
  };
  return (
    <Dialog label={t('canvas.journal.commit')} className="lcommit" onClose={onClose} onSubmit={() => void submit()}>
      <div className="commit-where" role="status" data-state={!state ? 'checking' : fresh ? 'new' : 'repo'}>
        {!state
          ? t('canvas.journal.commitChecking')
          : fresh
            ? <>{t('canvas.journal.commitNew', { folder: state.folder })}{state.outer && state.outer !== state.folder && <span className="commit-outer" data-outer="">{t('canvas.journal.commitOuter', { outer: state.outer })}</span>}</>
            : state.branch
              ? t('canvas.journal.commitTo', { repo: state.repo, branch: state.branch })
              : t('canvas.journal.commitToDetached', { repo: state.repo })}
        {state && !fresh && <span className="commit-changes">{nothing ? t('canvas.journal.commitNothing') : t('canvas.journal.commitChanges', { count: state.changes })}</span>}
      </div>
      <input autoFocus className="input" aria-label={t('canvas.journal.commitPrompt')} placeholder={t('canvas.journal.commitPrompt')} value={message} onChange={(e) => setMessage(e.target.value)} />
      <footer>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" type="submit" disabled={!state || busy || nothing || !message.trim()}>
          {fresh ? t('canvas.journal.commitCreate') : t('canvas.journal.commitDo')}
        </button>
      </footer>
    </Dialog>
  );
}

/**
 * Jumping back to a stage, said before it happens: the numbers come from the server's own dry run,
 * so they are exactly what confirming will do (.design/project-stages.md). Forward-only: the jump
 * is a new change, git history is untouched, and the toast's Undo takes the batch back.
 */
function StageDialog({ project, stage, onClose, onDone }: { project: string; stage: Stage; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [plan, setPlan] = useState<StagePlan | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.restoreStage(project, stage.id, true).then(
      (p) => live && setPlan(p),
      (e: Error) => (toast(e.message, 'error'), onClose()),
    );
    return () => {
      live = false;
    };
  }, [project, stage, onClose]);
  const writes = plan?.files.filter((f) => f.after !== null).length ?? 0;
  const removes = plan?.files.filter((f) => f.after === null).length ?? 0;
  const nothing = !!plan && plan.files.length === 0 && plan.binary === 0;
  const submit = async () => {
    if (!plan || busy || nothing) return;
    setBusy(true);
    await restoreStage(project, stage.id).catch((e: Error) => toast(e.message, 'error'));
    onDone();
    onClose();
  };
  return (
    <Dialog label={t('canvas.journal.stageJumpTitle')} className="lcommit" onClose={onClose} onSubmit={() => void submit()}>
      <div className="commit-where" role="status" data-state="stage">
        <b>{stage.message}</b> <span className="hash">{stage.id}</span>
      </div>
      <div className="commit-where" role="status">
        {!plan
          ? t('canvas.journal.commitChecking')
          : nothing
            ? t('canvas.journal.stageNothing')
            : (
              <>
                {writes > 0 && <div>{t('canvas.journal.stageWrites', { count: writes })}</div>}
                {removes > 0 && <div>{t('canvas.journal.stageRemoves', { count: removes })}</div>}
                {plan.binary > 0 && <div>{t('canvas.journal.stageBinary', { count: plan.binary })}</div>}
              </>
            )}
      </div>
      <footer>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" type="submit" disabled={!plan || busy || nothing}>
          {t('canvas.journal.stageJump')}
        </button>
      </footer>
    </Dialog>
  );
}

export function JournalPopover() {
  const { t } = useTranslation();
  const open = useStore((s) => s.journalOpen);
  const journal = useStore((s) => s.journal);
  const project = useStore((s) => s.project);
  const git = actionSource('git') === 'builtin';
  const history = supports('history');
  const write = keepsChanges(editability());
  const tab = git && (!history || open === 'stages') ? 'stages' : 'changes';
  const title = t(history ? 'canvas.journal.title' : 'canvas.journal.stageTab');
  const [stages, setStages] = useState<{ repo: boolean; list: Stage[] } | null>(null);
  const [committing, setCommitting] = useState(false);
  const [stage, setStage] = useState<Stage | null>(null);
  const closeCommit = useMemo(() => () => setCommitting(false), []);
  const closeStage = useMemo(() => () => setStage(null), []);
  const loadStages = useCallback(() => {
    if (!project) return;
    api
      .stages(project)
      .then((r) => setStages({ repo: r.repo, list: r.stages }), (e: Error) => toast(e.message, 'error'));
  }, [project]);
  useEffect(() => {
    if (open && tab === 'stages') loadStages();
  }, [open, tab, loadStages]);
  // the dialogs outlive the popover: a click in them counts as outside the popover, which closes it
  const dialog = git && write && (
    (committing && project && createPortal(<CommitDialog project={project} onClose={closeCommit} />, portalContainer())) ||
    (stage && project && createPortal(<StageDialog project={project} stage={stage} onClose={closeStage} onDone={loadStages} />, portalContainer()))
  );
  if (!open || (!history && !git)) return dialog || null;
  return (
    <section className="journal-pop" aria-label={title}>
      {dialog}
      <header>
        {title}
        {git && history && (
          <Segmented
            value={tab}
            data="jtab"
            label={t('canvas.journal.title')}
            options={[
              { value: 'changes', label: t('canvas.journal.changeTab') },
              { value: 'stages', label: t('canvas.journal.stageTab') },
            ]}
            onChange={(value) => useStore.setState({ journalOpen: value === 'stages' ? 'stages' : true })}
          />
        )}
        {git && write && <button className="btn" title={t('canvas.journal.commitHint')} data-commit="" onClick={() => setCommitting(true)}>
          {t('canvas.journal.commit')}
        </button>}
        <button className="ib" aria-label={t('common.close')} onClick={() => useStore.setState({ journalOpen: false })}>
          <Close />
        </button>
      </header>
      {write && <p className="jhelp">
        {history && <>
        <b>{t('canvas.journal.undoTitle')}</b> {t('canvas.journal.undoHelp')}
        <br />
        <b>{t('canvas.journal.lineTitle')}</b> {t('canvas.journal.lineHelp')}</>}
        {git && <>{history && <br /> }
        <b>{t('canvas.journal.commitTitle')}</b> {t('canvas.journal.commitHint')}
        <br />
        <b>{t('canvas.journal.stageTitle')}</b> {t('canvas.journal.stageHelp')}</>}
      </p>}
      {tab === 'stages' ? (
        <div className="journal" aria-live="polite" data-stages="">
          {(!stages || stages.list.length === 0) && <div className="empty">{stages === null ? t('canvas.journal.commitChecking') : t(write ? 'canvas.journal.stageEmpty' : 'canvas.journal.noCommits')}</div>}
          {stages?.list.map((s) => (
            <div className="sline" key={s.id}>
              <div className="who">
                <b>{s.message}</b>
                <div className="meta">
                  <span className="hash">{s.id}</span>
                  <span>{time(s.at)}</span>
                </div>
              </div>
              {write && <button className="btn sm" data-jump={s.id} onClick={() => setStage(s)}>
                {t('canvas.journal.stageJump')}
              </button>}
            </div>
          ))}
        </div>
      ) : (
        <div className="journal" aria-live="polite">
          {!journal.length && <div className="empty">{t('canvas.journal.empty')}</div>}
          {[...journal].reverse().map((j) => (
            <div className="jline" key={j.id}>
              <div className="bar2" style={{ background: `var(--actor-${j.actor})` }} />
              <div>
                <div className="who">
                  <b style={{ color: `var(--actor-${j.actor})` }}>{t(`app.actor.${j.actor}`)}</b>
                  <span>{j.file}</span>
                  <span style={{ marginLeft: 'auto' }}>{time(j.at)}</span>
                </div>
                <div className="what">{j.summary}</div>
                {j.prompt && <div className="asked">“{j.prompt.length > 120 ? j.prompt.slice(0, 119) + '…' : j.prompt}”</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

