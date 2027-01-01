import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { locator } from '../locate';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Box, useMediaQuery } from '@mui/material';
import { ATTACH_ACCEPT, ATTACH_LIMITS, keepsChanges, type Attachment } from '@dc/core';
import { Composer } from '@tingly/composer';
import { useStore } from '../store';
import type { LastRun } from '../store/agent';
import { stopRun } from '../claude';
import { attachFiles, discardAttachments, discardLeftovers, settleAttachments, type KeptAttachment } from '../attachments';
import { editability } from '../editability';
import { useTurns } from '../turns';
import { FollowUp } from './FollowUp';
import { RunFeed } from './RunFeed';
import { BarPill, HistoryList, useBarKeys } from './AgentBar';
import { ComposerSlotItems, composerFeatures, targetFeature } from './composerFeatures';
import type { ComposerContext } from '../sdk/runtime';
import { useChat } from './ChatPane';
import { BandResizer } from './BandResizer';

// The files in the box, per project, outside the component: docking the bar into the conversation
// column (or folding it to a pill) mounts it anew, and the files come back with it.
const boxFiles = new Map<string, KeptAttachment[]>();
// at most one sweep of a closed page's leftovers per project and page
const swept = new Set<string>();

/**
 * The request bar every kind shares: the run feed (or the request history) above, then Tingly
 * Box's composer (`@tingly/composer`, copied unchanged from `@tingly/composer`) with Design's
 * extensions. Floating at the bottom of the work and folding to a pill, or, while the conversation
 * tab is showing, only the composer at the tab's foot (the tab itself is `ChatBody`). What the
 * head says and where a request goes are the kind's: the canvas, deck and motion bar (`PromptBar`)
 * names what is pointed at; every kind hands the request to Claude Code.
 *
 * The composer is the same code as Projects' message box: the card, the writing row (attach,
 * text, send / stop), attachments uploaded the moment they are chosen, Up/Down through earlier
 * requests. What is Design's comes in through its slots: the head row (`context`: the kind's
 * target and the bar's tools), the settings row under the card (`modelSlot`: references, ImageGen,
 * "go to setup"), the keys a registered control takes first (`onKeyDown`), and the store's draft.
 * Every control besides the box, `+` and send / stop is a registered feature (`composerFeatures.tsx`,
 * .design/composer.md §5): the kind's target, the editor's own and a host's.
 */
export function RequestBar({
  variant,
  label,
  head,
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
  /** what the request is about (the kind's target chip), the head's first control (`design.target`) */
  head: ReactNode;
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
  const setText = useCallback((v: string) => useStore.setState({ draft: v }), []);
  const box = useRef<HTMLTextAreaElement>(null);
  const project = useStore((s) => s.project);
  const collapsed = useStore((s) => s.barCollapsed);
  const historyOpen = useStore((s) => s.historyOpen);
  const chat = useChat();
  const inPane = !!chat.composer;
  useBarKeys(box);

  const busy = !!busyRun;
  // a kind preview never runs a request: it would write the project through the server
  const readOnly = !keepsChanges(editability());
  const off = disabled || readOnly;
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

  // the files this box holds; a page closed before sending left some behind: take those back once
  const [seed] = useState(() => (project ? boxFiles.get(project) : undefined));
  useEffect(() => {
    if (!project || swept.has(project) || readOnly) return;
    swept.add(project);
    discardLeftovers(project, (boxFiles.get(project) ?? []).map((a) => a.path));
  }, [project, readOnly]);
  const sending = useRef<Set<string>>(new Set());
  const onReadyChange = useCallback(
    (ready: KeptAttachment[]) => {
      if (!project) return;
      const now = new Set(ready.map((a) => a.path));
      // one taken off before it was sent goes back to the server
      const gone = (boxFiles.get(project) ?? []).map((a) => a.path).filter((p) => !now.has(p) && !sending.current.has(p));
      boxFiles.set(project, ready);
      discardAttachments(project, gone);
    },
    [project],
  );
  const attach = useCallback((files: File[]) => attachFiles(project!, files), [project]);

  // the narrow conversation column keeps one short placeholder instead of a sentence cut in the middle
  const [narrow, setNarrow] = useState(false);
  const mobile = useMediaQuery('(max-width: 560px)');
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rowRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 420));
    ro.observe(el);
    return () => ro.disconnect();
  }, [inPane, collapsed]);
  const stacked = narrow || mobile;

  // the Enter hint is quiet: it appears only while the box has the keyboard, in the head row
  const [focused, setFocused] = useState(false);

  const send = async (req: string, files: KeptAttachment[]): Promise<boolean> => {
    if (!project || off) return false;
    // a message into the running Claude Code turn: the run keeps going, the message shows up at once
    if (busy) {
      // attachments are kept for a fresh request: a mid-run message carries the words only
      if (!canInterject || files.length) {
        setBlocked(true);
        return false;
      }
      return onInterject!(req);
    }
    for (const f of files) sending.current.add(f.path);
    try {
      const ok = await onSend(req, files);
      if (ok) settleAttachments(project, files);
      return ok;
    } finally {
      // the composer has cleared what was sent by now; a refused request keeps its files in the box
      requestAnimationFrame(() => sending.current.clear());
    }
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

  // Up/Down go through this project's earlier requests, newest first (the record the history list shows)
  const turns = useTurns();
  const history = useMemo(() => [...turns].reverse().map((r) => ({ text: r.prompt, at: r.startedAt })), [turns]);

  const ctx: ComposerContext = {
    kind,
    inPane,
    running: busy,
    disabled: off,
    focused,
    text,
    setText,
    focus: () => box.current?.focus(),
  };
  // one stable control for the kind's target: it draws whatever head this bar has now
  const headNow = useRef(head);
  headNow.current = head;
  const own = useMemo(() => [targetFeature(headNow)], []);
  const features = composerFeatures(own, ctx);
  const ctxNow = useRef(ctx);
  ctxNow.current = ctx;
  const featuresNow = useRef(features);
  featuresNow.current = features;
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    // a registered control's keys come first (a host's command menu)
    for (const f of featuresNow.current) if (f.onKeyDown?.(e, ctxNow.current)) return true;
    // Esc lets go of the box: the floating card folds its run row and the page keeps its keys
    if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.blur();
      return true;
    }
    return false;
  }, []);
  const setup = features.some((f) => f.slot === 'setup' && f.Component);
  const options = features.some((f) => (f.slot === 'options' || f.slot === 'setup') && f.Component);

  if (collapsed && !inPane)
    return (
      <div className={`${variant} collapsed`} role="region" aria-label={label}>
        <BarPill />
      </div>
    );

  const bar = (
    <div
      className={`${variant}${inPane ? ' chat-composer' : ''}${off ? ' bar-disabled' : ''}`}
      role="region"
      aria-label={label}
      // a control of the card never takes the keyboard from the writing box: it would drop the Enter hint, the
      // card would get shorter between mousedown and mouseup, and the click would land beside the button
      onMouseDown={(e) => {
        if (e.button === 0 && (e.target as HTMLElement).closest('button')) e.preventDefault();
      }}
    >
      {!inPane && (historyOpen ? <HistoryList onReuse={reuse} /> : <RunFeed onReuse={reuse} />)}
      <FollowUp onEdit={reuse} />
      <Box ref={rowRef} className="body" sx={{ position: 'relative', minWidth: 0 }}>
        <BandResizer id="request" name={t('prompt.bar.request')} edge="top" measure={() => box.current?.offsetHeight ?? 44} />
        <Composer<KeptAttachment>
          key={project ?? ''}
          text={text}
          onTextChange={setText}
          onSend={send}
          attach={project && !readOnly ? attach : undefined}
          accept={ATTACH_ACCEPT}
          maxFiles={ATTACH_LIMITS.count}
          attachSeed={seed}
          onReadyChange={onReadyChange}
          streaming={busy}
          onStop={busyRun ? () => stopRun(busyRun) : undefined}
          sendWhileStreaming={canInterject}
          // nothing to point at or no CLI: the box still takes words, Send waits; a preview takes none
          disabled={readOnly}
          canSubmit={!off}
          placeholder={readOnly ? t('app.preview.readOnly') : stacked && !disabled ? t('prompt.bar.request') : placeholder}
          ariaLabel={t('prompt.bar.request')}
          history={history}
          inputRef={box}
          onKeyDown={onKeyDown}
          onFocusChange={setFocused}
          // the head is the composer's context row: the thing this request is about on the left, its tools at the end
          context={
            <Box className="head" sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: 1, minWidth: 0, flexWrap: stacked ? 'nowrap' : 'wrap', rowGap: 0.5 }}>
              <ComposerSlotItems features={features} slot="head" ctx={ctx} />
              <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 0.25, minWidth: 0, flexShrink: 0 }}>
                <ComposerSlotItems features={features} slot="tools" ctx={ctx} />
              </Box>
            </Box>
          }
          // this request's settings sit under the card, as Tingly Box puts its pickers under the composer;
          // a narrow column scrolls them sideways instead of stacking rows
          modelSlot={
            options ? (
              <Box
                className="opts"
                sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, '& > *': { flexShrink: 0 } }}
              >
                <ComposerSlotItems features={features} slot="options" ctx={ctx} />
                {setup && (
                  <Box component="span" className="picker" sx={{ ml: 'auto' }}>
                    <ComposerSlotItems features={features} slot="setup" ctx={ctx} />
                  </Box>
                )}
              </Box>
            ) : (
              <span />
            )
          }
        />
      </Box>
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
