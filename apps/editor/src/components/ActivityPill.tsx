import { useTranslation } from 'react-i18next';
import type { ReadWhat } from '@dc/core';
import { usePointers, pointerLabel, type LivePointer } from '../pointers';

/** A page's name for a person: its file name without folder and extension (`slides/cover.html` → `cover`). */
export const fileLabel = (file: string): string => file.split('/').pop()!.replace(/\.(dc\.html|html|md|json)$/, '') || file;

/**
 * Who is working in the project right now and on what, in words (`.design/live-pointers.md` §8): the newest
 * participant's line ("Claude Code is reading cover") in its colour, and how many more there are. It follows
 * the live pointers, so it appears with them and goes with them; nothing is on the bar when no one else is working.
 */
export function ActivityPill() {
  const { t } = useTranslation();
  const all = usePointers((s) => s.pointers);
  const list = Object.values(all).filter((p) => !p.fading).sort((a, b) => b.at - a.at);
  const top: LivePointer | undefined = list[0];
  if (!top) return null;
  const who = pointerLabel(top.participant);
  const file = top.target.file ? fileLabel(top.target.file) : '';
  // every value is a key under `app.activity`, so the typed `t` accepts the template key
  let key: ReadWhat | 'lookAt' | 'edit';
  if (top.mode === 'read') key = top.what === 'look' && file ? 'lookAt' : (top.what ?? 'file');
  else key = 'edit';
  // a write or a file read with no file to name falls back to the project-level words
  if (!file && (key === 'file' || key === 'search' || key === 'edit')) key = 'look';
  const text = t(`app.activity.${key}`, { who, file });
  return (
    <span className="activity-pill" data-mode={top.mode} role="status" title={list.map((p) => `${pointerLabel(p.participant)} · ${p.mode}`).join('\n')} style={{ ['--pc' as string]: top.color }}>
      <span className="dot" />
      <span className="word">{text}</span>
      {list.length > 1 && <span className="more">+{list.length - 1}</span>}
    </span>
  );
}
