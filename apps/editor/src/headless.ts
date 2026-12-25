/**
 * The Import / Export menu, driven without a person: the command line opens the editor in the
 * machine's Chrome and asks this page for the same files the menu's items save, so a picture or a
 * PDF made from a terminal is the one the button makes (.design/cli.md §4). Each kind's `FileMenu`
 * offers its export list and, where the list depends on what is showing, a way to show one board,
 * slide, tab or view. While an item runs, files handed to the person and error toasts are caught
 * here instead of reaching the screen.
 */

import { beginCatch, endCatch, type HeadlessFile } from './headlessSink';

export { catchFile, headlessActive, headlessRun } from './headlessSink';
export type { HeadlessFile } from './headlessSink';

export interface HeadlessItem {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** `arg` carries what the command line named for this run (a slides pptx range); most items ignore it */
  run: (arg?: string) => void | Promise<void>;
}

type Items = HeadlessItem[] | (() => HeadlessItem[]);
/** Shows one board, slide, tab or view by its id or name; false when there is none by that name. */
export type Pick = (what: string) => boolean | Promise<boolean>;

let offered: { items: Items; pick?: Pick } | null = null;
let waiting: (() => void)[] = [];

/** Called by `FileMenu` on every render: the list as it is now. */
export function offerExports(items: Items, pick?: Pick): () => void {
  const mine = { items, pick };
  offered = mine;
  for (const fn of waiting.splice(0)) fn();
  return () => {
    if (offered === mine) offered = null;
  };
}

/** The items the open kind's FileMenu is offering now, so the command palette lists the same exports. */
export function offeredExportItems(): HeadlessItem[] {
  if (!offered) return [];
  try {
    return typeof offered.items === 'function' ? offered.items() : offered.items;
  } catch {
    return [];
  }
}

const settle = () => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50))));

async function until(ready: () => boolean, ms = 30_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) return false;
    await new Promise<void>((ok) => {
      waiting.push(ok);
      setTimeout(ok, 500);
    });
  }
  return true;
}

async function current(): Promise<{ items: HeadlessItem[]; pick?: Pick }> {
  if (!(await until(() => !!offered))) throw new Error('no-menu');
  await settle();
  const o = offered!;
  return { items: typeof o.items === 'function' ? o.items() : o.items, pick: o.pick };
}

const api = {
  /** The menu's export items as they are now. */
  async exports() {
    return (await current()).items.map(({ id, label, hint, disabled }) => ({ id, label, hint, disabled: !!disabled }));
  },
  /** Show one board, slide, tab or view; false when the kind has no such thing or none by that name. */
  async pick(what: string): Promise<boolean> {
    const { pick } = await current();
    const ok = pick ? await pick(what) : false;
    await settle();
    return ok;
  },
  /** Run one item and return the files it saved and the errors it would have shown. */
  async run(id: string, arg?: string): Promise<{ files: HeadlessFile[]; errors: string[]; warnings: string[] }> {
    const item = (await current()).items.find((x) => x.id === id);
    if (!item) return { files: [], errors: [`no-item:${id}`], warnings: [] };
    if (item.disabled) return { files: [], errors: [`disabled:${id}`], warnings: [] };
    const mine = { files: [] as Promise<HeadlessFile>[], errors: [] as string[], warnings: [] as string[] };
    beginCatch(mine);
    try {
      await item.run(arg);
    } catch (e) {
      mine.errors.push((e as Error).message);
    } finally {
      endCatch();
    }
    return { files: await Promise.all(mine.files), errors: mine.errors, warnings: mine.warnings };
  },
};

/**
 * Put the script API on `window.tinglyDesign`. The standalone page installs it for good; an SDK mount
 * only when its host opts in (`features.headless`), and calls what this returns when it unmounts, which
 * removes the API unless something else has replaced it since.
 */
export function installHeadless(): () => void {
  const w = window as unknown as { tinglyDesign?: typeof api };
  w.tinglyDesign = api;
  return () => {
    if (w.tinglyDesign === api) delete w.tinglyDesign;
  };
}
