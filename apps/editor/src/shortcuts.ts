import { outsideEditor, supports } from './sdk/runtime';
import { nudgeStep, playKeyAction } from '@dc/core';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  flipSelection,
  moveCanvasRowTo,
  moveSelectionStep,
  orderSelection,
  paste,
  selectFirstChild,
  selectParent,
  shiftCanvasRow,
  ungroupSelection,
  wrapSelection,
  type CanvasRow,
} from './actions';
import { expandSelection } from './expand';
import { openMoveMenu } from './canvasMove';
import { slideIds, togglePane, useStore, type Tool } from './store';
import { redo, undo } from './editEngine';
import { fitAll, zoomAt, zoomToSelection } from './components/canvas/view';
import { addSlide, moveSlide, shiftSlide, stepSlide } from './components/slides/slides';
import { moveScene, moveSceneTo } from './components/motion/motion';
import { sceneIdOf } from '@dc/core';
import { presentClearTyped, presentDigit, presentErase, presentFirst, presentJump, presentLast, presentStep, startPresent, startPresenter, stopPresent, toggleBlank, toggleHelp, toggleNotes, unblank } from './components/slides/presentState';
import { closeSearch, openSearch } from './search';
import { selectAll } from './selection';
import { nudgeSelection } from './selectionCommands';

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  k: 'scale',
  h: 'hand',
  t: 'text',
  a: 'frame',
  n: 'note',
  p: 'draw',
  r: 'rect',
  o: 'oval',
  l: 'line',
};

/** A motion piece's player keys (play, step), set by the motion editor while it is open. */
export const motionKeys: { handle: ((key: string, meta: boolean, shift: boolean) => boolean) | null } = { handle: null };

/** Keyboard shortcuts, shared by the editor window and the artboard frames (which forward their keys). */
export function handleKey(key: string, meta: boolean, shift: boolean, alt = false): boolean {
  const s = useStore.getState();
  const k = key.toLowerCase();
  // the crop window owns the keyboard (CropEditor handles Esc, Enter, arrows and zoom; nothing else should act)
  if (s.cropping) return true;
  // a selected element moves with the arrow keys (1 px, Shift 10 px) before a deck pages or a scene scrubs;
  // Alt+↑ / Alt+↓ steps it among its siblings and never nudges. This comes before the list reordering
  // below, so an element selected inside a slide reorders itself rather than moving the slide.
  if (!meta && !s.present && s.mode !== 'play' && /^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown)$/.test(key) && s.selected.some((x) => x.kind === 'el')) {
    if (alt && (key === 'ArrowUp' || key === 'ArrowDown')) {
      moveSelectionStep(key === 'ArrowUp' ? -1 : 1);
      return true;
    }
    if (alt) return true;
    const step = nudgeStep({ shiftKey: shift });
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    if (nudgeSelection(dx, dy)) return true;
  }
  // Alt+↑/↓ moves the focused row in its list (a page, a slide, a scene, an artboard or canvas item);
  // Alt+Home/End takes it to the start or the end. The mouse has drag for the same moves.
  if (!meta && alt && s.mode !== 'play' && !s.present && (key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End')) {
    const dir = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    const edge = key === 'Home' ? 'first' : key === 'End' ? 'last' : null;
    if (s.kind === 'slides' && s.slide && !s.layout) {
      if (dir) shiftSlide(s.slide, dir);
      else moveSlide(s.slide, edge === 'first' ? (slideIds(s)[0] ?? null) : null);
      return true;
    }
    if (s.kind === 'motion' && s.selection?.kind === 'board') {
      const id = sceneIdOf(s.selection.file);
      if (id && (dir || edge)) {
        if (dir) moveScene(id, dir);
        else moveSceneTo(id, edge!);
        return true;
      }
    }
    if (s.kind === 'design') {
      const row: CanvasRow | null = s.selection?.kind === 'note' ? { kind: 'note', id: s.selection.id } : s.selection?.kind === 'board' ? { kind: 'board', file: s.selection.file } : null;
      if (row && (dir || edge)) {
        if (dir) shiftCanvasRow(row, dir);
        else moveCanvasRowTo(row, edge!);
        return true;
      }
    }
  }
  if (s.kind === 'slides' && slideKey(key, meta, shift)) return true;
  if (s.kind === 'motion') {
    if (motionKeys.handle?.(key, meta, shift)) return true;
    // canvas tools mean nothing on a scene
    if (!meta && !shift && TOOL_KEYS[k]) return true;
  }
  if (key === '?' && !meta && !alt) {
    useStore.setState({ shortcutsOpen: !s.shortcutsOpen });
    return true;
  }
  // the dialog is modal: its own Esc closes it, and nothing behind it hears a key meanwhile
  if (s.shortcutsOpen) return false;
  if (s.focused) {
    if (key === 'Escape') useStore.setState({ focused: null });
    return key === 'Escape';
  }
  if (meta) {
    if (k === 'z') shift ? redo() : undo();
    else if (k === 'y') redo();
    else if (k === 'a') selectAll();
    else if (k === 'c') copySelection();
    else if (k === 'x') cutSelection();
    else if (k === 'v') paste();
    else if (k === 'd') duplicateSelection();
    else if (k === 'g') shift ? ungroupSelection() : wrapSelection('group');
    else if (k === '=' || k === '+') zoomAt(1.25, s.viewport.w / 2, s.viewport.h / 2);
    else if (k === '-') zoomAt(0.8, s.viewport.w / 2, s.viewport.h / 2);
    else if (k === '0') useStore.setState({ view: { ...s.view, zoom: 1 } });
    else if (k === '\\') togglePane('inspector');
    else if (k === 'h' && shift && supports('history')) useStore.setState({ versionsOpen: true });
    else return false;
    return true;
  }
  if (key === 'Escape') {
    if (s.expand) useStore.setState({ expand: null });
    else if (s.menu) useStore.setState({ menu: null });
    else if (s.mode === 'play') {
      useStore.setState({ mode: 'edit' });
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    else if (s.tool !== 'select') useStore.setState({ tool: 'select' });
    else useStore.setState({ selection: null, editingNote: null });
    return true;
  }
  if (key === 'Enter' && shift && s.mode === 'edit') {
    selectParent();
    return true;
  }
  if (key === 'Enter' && !shift && s.mode === 'edit') {
    // down into a container; on something that holds no element, edit it: retype text, or open the form for a picture, a link, an input
    if (!selectFirstChild()) expandSelection();
    return true;
  }
  // playing a canvas: F fills the screen, as it does in a presentation
  if (s.mode === 'play' && !meta && !shift && k === 'f') {
    toggleFullscreen();
    return true;
  }
  if (s.mode === 'play') return false;
  if (!meta && !shift && k === 'm' && s.kind === 'design' && openMoveMenu()) return true;
  if (key === 'Delete' || key === 'Backspace') deleteSelection();
  else if (key === ']') orderSelection('last');
  else if (key === '[') orderSelection('first');
  else if (shift && k === 'a') wrapSelection('flex');
  else if (shift && k === 'h') flipSelection('x');
  else if (shift && k === 'v') flipSelection('y');
  else if (shift && k === 'l') useStore.setState({ tool: 'arrow' });
  else if (shift && k === 's' && s.kind === 'design') useStore.setState({ tool: 'section' });
  else if (shift && (k === '1' || k === '!')) fitAll();
  else if (shift && (k === '2' || k === '@')) zoomToSelection();
  else if (!shift && TOOL_KEYS[k]) useStore.setState({ tool: TOOL_KEYS[k] });
  else return false;
  return true;
}

/** Fills the screen with the editor's page, or gives it back: the same key in a presentation and in a canvas's play mode. */
function toggleFullscreen(): void {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
}

/** Keys that mean something else in a deck: paging, presenting. */
function slideKey(key: string, meta: boolean, shift: boolean): boolean {
  const s = useStore.getState();
  if (s.present) {
    const p = s.present;
    const lower = key.toLowerCase();
    if (key === 'Escape') {
      if (p.help) toggleHelp();
      else if (p.typed) presentClearTyped();
      else stopPresent();
    } else if (p.blank && lower !== 'b' && key !== '?') {
      // a black screen is a pause: the first input brings the slide back without moving on
      unblank();
    } else if (/^[0-9]$/.test(key)) presentDigit(key);
    else if (key === 'Enter') presentJump();
    else if (key === 'Backspace') presentErase();
    else if (playKeyAction(key) === 'first') presentFirst();
    else if (playKeyAction(key) === 'last') presentLast();
    else if (playKeyAction(key) === 'next') presentStep(1);
    else if (playKeyAction(key) === 'prev') presentStep(-1);
    else if (lower === 'b') toggleBlank();
    else if (lower === 'n' || lower === 's') toggleNotes();
    else if (lower === 'f') toggleFullscreen();
    else if (key === '?') toggleHelp();
    return true;
  }
  if (key === 'F5' || (meta && key === 'Enter')) {
    startPresent(shift ? null : 0);
    return true;
  }
  if (key === 'F6') {
    startPresenter(null);
    return true;
  }
  if (meta && shift && (key === 'n' || key === 'N')) {
    addSlide();
    return true;
  }
  const onSlide = s.selection === null || s.selection.kind === 'board';
  if (!meta && onSlide && (key === 'PageDown' || key === 'ArrowDown' || key === 'ArrowRight')) {
    stepSlide(1);
    return true;
  }
  if (!meta && onSlide && (key === 'PageUp' || key === 'ArrowUp' || key === 'ArrowLeft')) {
    stepSlide(-1);
    return true;
  }
  // canvas tools and zoom keys do nothing in a deck
  if (!meta && !shift && TOOL_KEYS[key.toLowerCase()]) return true;
  return false;
}

const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]');

/** Text the person has selected in the editor's own page (a conversation turn, a label): ⌘C and ⌘X belong to it, as on any page. */
const textSelected = () => {
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim() !== '';
};

/**
 * A click inside a sandboxed frame does not move focus out of the editor (the runtime prevents the
 * mousedown so nothing in the work reacts), so a panel field used just before keeps it and swallows
 * the keys meant for the new selection, and text selected in the page keeps ⌘C for itself. Frames call this when they report a selection.
 */
export function leaveField(): void {
  const a = document.activeElement;
  if (typingIn(a)) (a as HTMLElement).blur();
  // the same click leaves text selected in the page (a conversation turn): ⌘C then means the element just clicked
  if (!typingIn(a)) window.getSelection()?.removeAllRanges();
}

export function installShortcuts(): () => void {
  // a ⌘V waiting for its paste event; browsers that send none for a page with no text field get the in-app paste anyway
  let waiting = 0;
  let paste = 0;
  const onKey = (e: KeyboardEvent) => {
    if (outsideEditor(e)) return;
    // Cmd/Ctrl+K belongs to search even while typing in the editor; with the dialog open it closes it
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      const s = useStore.getState();
      if (s.kind && !s.present) {
        e.preventDefault();
        if (s.searchOpen) closeSearch();
        else openSearch();
        return;
      }
    }
    if (typingIn(e.target)) return;
    // the browser copies selected text; only with none selected is ⌘C (or ⌘X) the selected element's, which the frames' keys reach through handleKey
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[cx]$/i.test(e.key) && textSelected()) return;
    // ⌘V in the editor window goes through the browser's paste event (onPaste), so
    // files and SVG on the system clipboard can reach the import first
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v' && !useStore.getState().present) {
      clearTimeout(waiting);
      waiting = window.setTimeout(() => handleKey('v', true, false), 150);
      return;
    }
    if (handleKey(e.key, e.metaKey || e.ctrlKey, e.shiftKey, e.altKey)) e.preventDefault();
  };
  const onPaste = (e: ClipboardEvent) => {
    if (outsideEditor(e)) return;
    clearTimeout(waiting);
    if (typingIn(e.target) || typingIn(document.activeElement)) return;
    const files = !!e.clipboardData?.files.length;
    // after every listener has run: whatever the import did not take is the in-app clipboard's
    paste = window.setTimeout(() => {
      if (!e.defaultPrevented && !files) handleKey('v', true, false);
    });
  };
  // leaving full screen by the browser's own Esc also ends a canvas's play mode, as it ends a presentation
  const onFullscreen = () => {
    const s = useStore.getState();
    if (!document.fullscreenElement && s.mode === 'play' && !s.present) useStore.setState({ mode: 'edit' });
  };
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('keydown', onKey);
  window.addEventListener('paste', onPaste);
  return () => {
    clearTimeout(paste);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('paste', onPaste);
    clearTimeout(waiting);
  };
}
