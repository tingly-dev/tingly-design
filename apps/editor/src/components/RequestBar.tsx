import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { locator } from '../locate';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Box, IconButton, InputBase, Paper, Tooltip, useMediaQuery } from '@mui/material';
import type { Attachment } from '@dc/core';
import { toast, toggleChat, useStore } from '../store';
import type { LastRun } from '../store/agent';
import { stopRun } from '../claude';
import { keepAttachments, useAttachments } from '../attachments';
import { AttachButton, AttachTray } from './Attachments';
import { FollowUp } from './FollowUp';
import { RunFeed, useAutoGrow } from './RunFeed';
import { BarPill, BarTools, HistoryList, useBarKeys } from './AgentBar';
import { useChat } from './ChatPane';
import { BandResizer } from './BandResizer';
import { chatFits } from '../panes';
import { useWindowWidth } from '../hooks';
import { DockLeft, DockRight, Send, Stop } from './icons';

/**
 * The request bar every kind shares: the run feed (or the request history)
 * above, a head row (what the request is about and the bar's tools), attachments, the
 * writing row and the hints under it. Floating at the bottom of the work and folding to a
 * pill, or, while the conversation pane is open, only the input part at the pane's foot (the
 * pane itself is `ChatPane`). What the head says and where a request goes are the kind's: the
 * canvas, deck and motion bar (`PromptBar`) names what is pointed at; every kind hands the
 * request to Claude Code.
 *
 * The writing row is ported from Tingly Box's composer
 * (`frontend/packages/projects/src/components/Composer.tsx` @ tingly-box@3489a4dd9): attach,
 * text, this request's chips and send share one line; when the text needs more than one line
 * (measured against the width the box has on a single line, so it does not flicker), the
 * attach and action groups drop under the text. The editor keeps its own store, attachments,
 * delegation, interject and wording; MUI draws the card and the controls.
 */
export function RequestBar({
  variant,
  label,
  head,
  options,
  picker,
  placeholder,
  disabled,
  busyRun,
  busyText,
  interjectable,
  onInterject,
  onSend,
}: {
  /** the bar's class, which carries its look and where it sits in the kind's layout */
  variant: 'prompt' | 'dsask';
  /** the bar's name to assistive tech */
  label: string;
  /** the head row before its tools: what the request is about, where it goes */
  head: ReactNode;
  /** this request's settings (a conversation to continue, references, ImageGen): on the writing row, after the text */
  options?: ReactNode;
  /** the way to set up a missing command, before send */
  picker?: ReactNode;
  placeholder: string;
  /** sending is impossible (nothing to point at, no CLI) */
  disabled?: boolean;
  /** the run this bar would otherwise start again; while there is one the button stops it */
  busyRun: LastRun;
  /** said when a request is sent while that run is going */
  busyText: string;
  /** a Claude Code run is going and this bar can hand it a message without waiting (.design/chat-interject.md) */
  interjectable?: boolean;
  /** send a message into the running turn; false puts the text back in the box */
  onInterject?: (text: string) => Promise<boolean>;
  /** send the request with its kept attachments; false puts the text back (it could not start) */
  onSend: (request: string, files: Attachment[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  // the box's text lives in the store: opening or closing the conversation pane moves the bar to another
  // container without rebuilding what was typed (the same draft follows it back to the bottom)
  const text = useStore((s) => s.draft);
  const setText = (v: string | ((cur: string) => string)) => useStore.setState((s) => ({ draft: typeof v === 'function' ? v(s.draft) : v }));
  const box = useRef<HTMLTextAreaElement>(null);
  const attach = useAttachments();
  const collapsed = useStore((s) => s.barCollapsed);
  const historyOpen = useStore((s) => s.historyOpen);
  const chat = useChat();
  const inPane = !!chat.composer;
  useBarKeys(box);
  // a height the person gave the box holds the text in a fixed box; giving it back measures the text again
  const [regrow, setRegrow] = useState(0);
  useAutoGrow(box, text, regrow);

  const busy = !!busyRun;
  const canInterject = busy && busyRun?.kind === 'delegate' && !!onInterject && interjectable !== false;
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!blocked) return;
    const t = setTimeout(() => setBlocked(false), 4000);
    return () => clearTimeout(t);
  }, [blocked]);
  useEffect(() => {
    if (!busy) setBlocked(false);
  }, [busy]);

  // the writing row: while the text fits on one line, attach, text, chips and send share it; when the
  // text needs more, or the row is too narrow to hold them, the groups drop under the text. The
  // decision is made from the text against the width the box has on one line, never the rendered
  // textarea, so widening the box in the two-row layout does not flip back on the next keystroke.
  const rowRef = useRef<HTMLDivElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const oneLine = useRef({ width: 0, font: '' });
  const canvasCtx = useRef<CanvasRenderingContext2D | null>(null);
  const [multi, setMulti] = useState(false);
  const [narrow, setNarrow] = useState(false);
  // the 340 px conversation column and a window under 560 px keep one writing row and wrap the chips under it
  const mobile = useMediaQuery('(max-width: 560px)');
  const stacked = narrow || mobile;
  const measureLayout = useCallback(() => {
    const row = rowRef.current;
    const el = box.current;
    if (!row || !el) return;
    const cs = getComputedStyle(el);
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    oneLine.current = {
      width:
        row.clientWidth -
        (attachRef.current?.offsetWidth ?? 0) -
        (optionsRef.current?.offsetWidth ?? 0) -
        (actionsRef.current?.offsetWidth ?? 0) -
        3 * gap,
      font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
    };
    setNarrow(row.clientWidth < 420);
  }, []);
  const decideMulti = useCallback((value: string) => {
    if (value.includes('\n')) return true;
    const { width, font } = oneLine.current;
    if (width <= 0 || value === '') return false;
    canvasCtx.current ??= (() => {
      try {
        return document.createElement('canvas').getContext('2d');
      } catch {
        return null;
      }
    })();
    const ctx = canvasCtx.current;
    if (!ctx) return false;
    ctx.font = font;
    return ctx.measureText(value).width > width;
  }, []);
  useLayoutEffect(() => {
    // the bar moves between the bottom of the work and the conversation column: measure again in its new width
    measureLayout();
    setMulti(decideMulti(text));
  }, [text, inPane, measureLayout, decideMulti]);
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      measureLayout();
      setMulti(decideMulti(box.current?.value ?? ''));
    });
    ro.observe(row);
    if (attachRef.current) ro.observe(attachRef.current);
    if (optionsRef.current) ro.observe(optionsRef.current);
    if (actionsRef.current) ro.observe(actionsRef.current);
    measureLayout();
    return () => ro.disconnect();
  }, [inPane, measureLayout, decideMulti]);

  const [keeping, setKeeping] = useState(false);
  // the Enter hint is quiet: it appears only while the box has the keyboard, in the head row where
  // it costs no height; the narrow conversation column omits it
  const [focused, setFocused] = useState(false);
  const showEnterHint = !inPane && focused && !canInterject && !blocked && !text.includes('\n');
  const submit = async () => {
    const req = text.trim();
    const project = useStore.getState().project;
    if (!req || !project || disabled || keeping) return;
    // a message into the running Claude Code turn: the run keeps going, the message shows up at once
    if (busy) {
      // attachments are kept for a fresh request: a mid-run message carries the words only
      if (!canInterject || attach.items.length) return setBlocked(true);
      setText('');
      if (!(await onInterject!(req))) setText((cur) => cur || req);
      return;
    }
    let files: Attachment[] = [];
    if (attach.items.length) {
      setKeeping(true);
      try {
        files = await keepAttachments(project, attach.items);
      } catch (e) {
        toast(t('prompt.attach.keepFailed', { error: (e as Error).message }), 'error');
        return;
      } finally {
        setKeeping(false);
      }
    }
    // the request moves into the feed at once; it comes back if the run could not start
    setText('');
    if (await onSend(req, files)) attach.clear();
    else setText((cur) => cur || req);
  };
  const reuse = (p: string) => {
    setText(p);
    requestAnimationFrame(() => box.current?.focus());
  };
  // the record puts a request back in the box and shows a file through this bar
  const { bridge } = chat;
  const kind = useStore((s) => s.kind);
  const onOpen = locator(kind);
  const latest = useRef({ reuse, onOpen });
  latest.current = { reuse, onOpen };
  useEffect(() => {
    bridge.current = { onOpen: (f) => latest.current.onOpen?.(f), onReuse: (p) => latest.current.reuse(p) };
    return () => {
      bridge.current = {};
    };
  }, [bridge]);

  if (collapsed && !inPane)
    return (
      <div className={`${variant} collapsed`} role="region" aria-label={label}>
        <BarPill />
      </div>
    );

  const sendButton = !busy || canInterject;

  const bar = (
    <div
      className={`${variant}${inPane ? ' chat-composer' : ''}${attach.over ? ' dropping' : ''}${disabled ? ' bar-disabled' : ''}`}
      role="region"
      aria-label={label}
      onDragOver={attach.handlers.onDragOver}
      onDragLeave={attach.handlers.onDragLeave}
      onDrop={attach.handlers.onDrop}
      // a control of the card never takes the keyboard from the writing box: it would drop the Enter hint, the
      // card would get shorter between mousedown and mouseup, and the click would land beside the button
      onMouseDown={(e) => {
        if (e.button === 0 && (e.target as HTMLElement).closest('button')) e.preventDefault();
      }}
    >
      {!inPane && (historyOpen ? <HistoryList onReuse={reuse} onOpen={onOpen} /> : <RunFeed onReuse={reuse} onOpen={onOpen} />)}
      <FollowUp onEdit={reuse} />
      <Paper
        elevation={0}
        className="composer-card"
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          borderRadius: 'var(--r-float)',
          backgroundColor: 'var(--panel)',
          border: inPane ? '1px solid var(--line)' : 'none',
          boxShadow: inPane ? 'none' : 'var(--lift-shadow)',
          transition: 'box-shadow 0.15s var(--ease)',
          '&:focus-within': { boxShadow: 'var(--lift-shadow), 0 0 0 3px var(--accent-soft)' },
          ...(attach.over && { outline: '2px dashed var(--accent)', outlineOffset: 2 }),
        }}
      >
        <div className="head">
          {head}
          <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: '2px', minWidth: 0 }}>
            {showEnterHint && (
              <Box component="span" className="head-hint" title={t('prompt.bar.enterHint')}>
                {t('prompt.bar.enterHint')}
              </Box>
            )}
            <DockButton />
            <BarTools />
          </Box>
        </div>
        <AttachTray items={attach.items} onRemove={attach.remove} />
        <div className="body">
          <BandResizer id="request" name={t('prompt.bar.request')} edge="top" onReset={() => setRegrow((n) => n + 1)} measure={() => box.current?.offsetHeight ?? 44} />
          <Box
            ref={rowRef}
            className="composer-row"
            sx={{
              display: 'grid',
              columnGap: '8px',
              rowGap: '6px',
              alignItems: 'end',
              gridTemplateColumns: stacked ? 'auto minmax(0, 1fr) auto' : 'auto minmax(0, 1fr) auto auto',
              gridTemplateAreas: stacked
                ? '"attach input actions" "options options options"'
                : multi
                  ? '"input input input input" "attach options . actions"'
                  : '"attach input options actions"',
              paddingBottom: '10px',
              minWidth: 0,
            }}
          >
            <Box ref={attachRef} sx={{ gridArea: 'attach', display: 'flex', alignItems: 'flex-end', minWidth: 0 }}>
              <AttachButton onFiles={(f) => void attach.add(f)} disabled={disabled} />
            </Box>
            <Box sx={{ gridArea: 'input', minWidth: 0 }}>
              <InputBase
                inputRef={box}
                inputComponent="textarea"
                fullWidth
                value={text}
                placeholder={stacked && !disabled ? t('prompt.bar.request') : placeholder}
                inputProps={{ rows: 1, 'aria-label': t('prompt.bar.request') }}
                onChange={(e) => setText(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onPaste={attach.handlers.onPaste}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  // Esc lets go of the box: the floating card folds its run row and the page keeps its keys
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.currentTarget.blur();
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                sx={{
                  alignItems: 'flex-start',
                  fontSize: '14.5px',
                  lineHeight: 1.5,
                  padding: '6px 0',
                  color: 'var(--ink)',
                  '& textarea': { padding: 0, minHeight: '32px', maxHeight: '180px', overflowY: 'auto' },
                  '& textarea::placeholder': { color: 'var(--faint)', opacity: 1 },
                }}
              />
            </Box>
            <Box
              ref={optionsRef}
              className="opts"
              sx={{
                gridArea: 'options',
                display: 'flex',
                alignItems: 'center',
                justifyContent: stacked ? 'flex-end' : 'flex-start',
                gap: '6px',
                flexWrap: 'wrap',
                minWidth: 0,
              }}
            >
              {options}
              {picker && <span className="picker">{picker}</span>}
            </Box>
            <Box
              ref={actionsRef}
              sx={{ gridArea: 'actions', display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', gap: '6px', minWidth: 0 }}
            >
              {busy && (
                <Tooltip title={t('common.stop')}>
                  <span>
                    <IconButton
                      className="send stop"
                      size="small"
                      aria-label={t('common.stop')}
                      onClick={() => stopRun(busyRun)}
                      sx={{ p: 0, width: 32, height: 32 }}
                    >
                      <Stop size={14} />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              {sendButton && (
                <Tooltip title={canInterject ? t('prompt.interject.send') : t('common.send')}>
                  <span>
                    <IconButton
                      className={`send${canInterject ? ' interject' : ''}${text.trim() && !disabled && !keeping ? ' ready' : ''}`}
                      size="small"
                      aria-label={canInterject ? t('prompt.interject.send') : t('common.send')}
                      onClick={() => void submit()}
                      disabled={disabled || keeping || !text.trim()}
                      sx={{ p: 0, width: 32, height: 32 }}
                    >
                      <Send size={16} />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
            </Box>
          </Box>
        </div>
      </Paper>
      {attach.over && <div className="drop-hint">{t('prompt.attach.dropHint')}</div>}
      {blocked ? (
        <div className="prompt-hint warn" role="status">
          {busyText}
        </div>
      ) : (
        canInterject && text.trim() && <div className="prompt-hint">{t('prompt.interject.hint')}</div>
      )}
    </div>
  );
  return inPane ? createPortal(bar, chat.composer!) : bar;
}

/**
 * Moves the request bar between the bottom of the work and the conversation column's foot
 * (#668). The column's open state is the position, and `toggleChat` already remembers it in
 * this browser, so the bar comes back where the person left it.
 */
function DockButton() {
  const { t } = useTranslation();
  const inPane = !!useChat().composer;
  const kind = useStore((s) => s.kind);
  const pane = useStore((s) => s.pane);
  const width = useWindowWidth();
  if (!kind) return null;
  const fits = chatFits(kind, pane, width);
  const label = inPane ? t('prompt.bar.float') : t('prompt.bar.dock');
  return (
    <Tooltip title={!inPane && !fits ? t('common.pane.chatNarrow') : label}>
      <span>
        <IconButton
          className="dock"
          size="small"
          aria-label={label}
          disabled={!inPane && !fits}
          onClick={toggleChat}
          sx={{ p: 0, width: 26, height: 26 }}
        >
          {inPane ? <DockRight /> : <DockLeft />}
        </IconButton>
      </span>
    </Tooltip>
  );
}
