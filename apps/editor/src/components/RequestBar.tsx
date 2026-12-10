import { useEffect, useRef, useState, type ReactNode } from 'react';
import { locator } from '../locate';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Attachment } from '@dc/core';
import { toast, useStore } from '../store';
import type { LastRun } from '../store/agent';
import { stopRun } from '../claude';
import { keepAttachments, useAttachments } from '../attachments';
import { AttachButton, AttachTray } from './Attachments';
import { FollowUp } from './FollowUp';
import { RunFeed, useAutoGrow } from './RunFeed';
import { BarPill, BarTools, HistoryList, useBarKeys } from './AgentBar';
import { useChat } from './ChatPane';
import { BandResizer } from './BandResizer';
import { Send, Stop } from './icons';

/**
 * The request bar every kind shares: the run feed (or the request history)
 * above, a head row (what the request is about and the bar's tools), attachments, the
 * box, a toolbar (paperclip, this request's settings, send or stop) and the
 * hints under it. Floating at the bottom of the work and folding to a pill, or, while
 * the conversation pane is open, only the input part at the pane's foot (the pane itself is
 * `ChatPane`). What the head says and where a request goes are the kind's: the canvas,
 * deck and motion bar (`PromptBar`) names what is pointed at; every kind hands the
 * request to Claude Code.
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
  /** the toolbar's left, after the paperclip: settings of this request (a conversation to continue, ImageGen) */
  options?: ReactNode;
  /** the toolbar's right, before send: the way to set up a missing command */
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

  const [keeping, setKeeping] = useState(false);
  // the Enter hint is quiet: it appears only while the box has the keyboard, and only on the floating bar; the narrow
  // conversation column omits it so focusing or leaving the box never changes the card's height under the pointer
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
      <div className="head">
        {head}
        <BarTools />
      </div>
      <AttachTray items={attach.items} onRemove={attach.remove} />
      <div className="body">
        <BandResizer id="request" name={t('prompt.bar.request')} edge="top" onReset={() => setRegrow((n) => n + 1)} measure={() => box.current?.offsetHeight ?? 44} />
        <div className="compose">
          <AttachButton onFiles={(f) => void attach.add(f)} />
          <textarea
            ref={box}
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={t('prompt.bar.request')}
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
          />
          {picker && <span className="picker">{picker}</span>}
          {busy && (
            <button className="send stop" aria-label={t('common.stop')} title={t('common.stop')} onClick={() => stopRun(busyRun)}>
              <Stop />
            </button>
          )}
          {(!busy || canInterject) && (
            <button
              className={`send${canInterject ? ' interject' : ''}${text.trim() && !disabled && !keeping ? ' ready' : ''}`}
              aria-label={canInterject ? t('prompt.interject.send') : t('common.send')}
              title={canInterject ? t('prompt.interject.send') : t('common.send')}
              onClick={() => void submit()}
              disabled={disabled || keeping || !text.trim()}
            >
              <Send />
            </button>
          )}
        </div>
      </div>
      {(options || showEnterHint) && (
        <div className="tools">
          {options && <div className="opts">{options}</div>}
          {showEnterHint && <span className="prompt-hint inline">{t('prompt.bar.enterHint')}</span>}
        </div>
      )}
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
