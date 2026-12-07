import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor } from '@tiptap/react';
import { t as tModule } from '../../i18n';
import { dateLocale } from './docs';
import { fence } from './docEditing';
import { pickImage } from './imageNode';

/**
 * The doc editor's slash menu: the items it offers, the matching, the insertion, its placement under
 * the cursor's line, and the words the paragraph "spark" actions send. `DocEditor.tsx` owns the
 * keyboard handling and the menu's state; these are the menu's data and pure pieces.
 */

export type BlockKey = 'link' | 'p' | 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'todo' | 'quote' | 'code' | 'diagram' | 'formula' | 'table' | 'hr' | 'date' | 'image';

export interface SlashItem {
  key: BlockKey;
  hint: string;
  run: (e: Editor) => void;
}

/** How the editor opens the page picker for the cursor; registered by the mounted `DocEditor`. */
export const linkPicker: { current: (e: Editor) => void } = { current: () => {} };

export const SLASH: SlashItem[] = [
  { key: 'p', hint: 'text paragraph', run: (e) => e.chain().focus().setParagraph().run() },
  { key: 'h1', hint: 'heading h1', run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { key: 'h2', hint: 'heading h2', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { key: 'h3', hint: 'heading h3', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { key: 'ul', hint: 'bullet list', run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: 'ol', hint: 'numbered ordered list', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: 'todo', hint: 'task checklist todo', run: (e) => e.chain().focus().toggleTaskList().run() },
  { key: 'quote', hint: 'quote blockquote', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { key: 'code', hint: 'code block', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { key: 'diagram', hint: 'diagram mermaid flowchart', run: (e) => fence(e, 'mermaid', 'flowchart LR\n  Idea --> Draft --> Ship') },
  { key: 'formula', hint: 'formula math latex equation', run: (e) => fence(e, 'latex', 'E = mc^2') },
  { key: 'table', hint: 'table', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { key: 'hr', hint: 'divider rule hr', run: (e) => e.chain().focus().setHorizontalRule().run() },
  { key: 'date', hint: 'date today', run: (e) => e.chain().focus().insertContent(new Date().toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric' })).run() },
  { key: 'image', hint: 'image picture upload', run: (e) => pickImage(e) },
  { key: 'link', hint: 'linked page project another canvas slide dashboard picture', run: (e) => linkPicker.current(e) },
];

/** The slash typed so far and the cursor's line on screen. */
export interface SlashAt {
  query: string;
  x: number;
  top: number;
  bottom: number;
  index: number;
}

/** The slash menu under the cursor's line, flipped above it when the window has no room below, with the chosen item kept in view. */
export function SlashMenu({ at, children }: { at: SlashAt; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.bottom + 6 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = at.bottom + 6;
    const top = below + r.height <= innerHeight - 8 ? below : Math.max(8, at.top - 6 - r.height);
    setPos({ left: Math.max(8, Math.min(at.x, innerWidth - 8 - r.width)), top });
    (el.querySelector('[aria-selected="true"]') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  return (
    <div ref={ref} className="slashmenu" role="listbox" aria-label={t('docs.editor.slashLabel')} style={pos}>
      {children}
    </div>
  );
}

export interface Spark {
  from: number;
  to: number;
  request: string;
  text: string;
  state: 'running' | 'done' | 'error';
  error?: string;
}

export const SPARKS = [
  ['shorter', 'Make it shorter: keep every point, cut the words.'],
  ['polish', 'Fix spelling, grammar and awkward phrasing. Change nothing else.'],
  ['formal', 'Make it more formal.'],
] as const;

export function matches(q: string): SlashItem[] {
  const s = q.trim().toLowerCase();
  return s ? SLASH.filter((i) => tModule(`docs.block.${i.key}`).toLowerCase().includes(s) || i.hint.includes(s) || i.key.startsWith(s)) : SLASH;
}

/** Insert the item at the cursor: the typed slash goes, the menu closes, then the item runs. */
export function choose(e: Editor, item: SlashItem, close: () => void): void {
  const { $from } = e.state.selection;
  e.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run();
  close();
  item.run(e);
}
