import type { ReactNode } from 'react';

/** One item of the Import / Export menu. In its own file so a kind's export builder can type its list without importing `FileMenu.tsx` (which imports the builders back). */
export interface ExportItem {
  id: string;
  /** the format, in words: "PNG image", "PDF" */
  label: string;
  /** one line: what it contains, or how it is made when that is not obvious */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** does the export; the command line's `arg` (a slides pptx range) reaches items that take one. A thrown error becomes a toast. Saving and its own toasts are the item's business */
  run: (arg?: string) => void | Promise<void>;
  /** put a rule above this item (a new family of formats) */
  rule?: boolean;
}
