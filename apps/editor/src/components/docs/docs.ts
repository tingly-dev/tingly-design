import { useMemo } from 'react';
import { create } from 'zustand';
import {
  DOC_COMMENTS,
  DOC_INDEX,
  docLinkTarget,
  headingBySlug,
  mergeBlocks,
  newDocTab,
  parseComments,
  parseDoc,
  rebaseBlocks,
  stringifyComments,
  toggleReaction,
  stringifyDoc,
  tabFile,
  tabOrder,
  uniqueTabId,
  type DocComments,
  type DocJson,
  type DocTab,
  type DocThread,
  markdownToTab,
} from '@dc/core';
import { display, openPane, toast, useStore } from '../../store';
import { deleteFile, edit, editParsed, enqueueResult } from '../../editEngine';
import { api, type DeletedTabGroup } from '../../api';
import { replaceUrl } from '../../host';
import { joinPath } from '@dc/import';
import { keepPicked, type Picked } from '../../importer';
import { filesOf, type ImportTarget } from '../ImportHere';
import { currentLanguage, t } from '../../i18n';
import { offerUndo, putFiles } from '../../undoRemove';
import { readPref } from '../../local';

/** A doc in the editor: which tab is open, the comment column (the store's `pane`), and writing tabs back block by block. */
interface DocsState {
  tab: string | null;
  /** the thread lit in the rail and in the text */
  thread: string | null;
  /** a comment being written on a selection */
  draft: { quote: string; prefix: string; suffix: string } | null;
  settings: boolean;
  showResolved: boolean;
  /** something outside the app (the WeChat preview) asks for the Theme to be opened */
  themeAsked: boolean;
  /** threads of the open tab whose words are no longer in it (the rail says so) */
  unpinned: string[];
  /** the words selected in the open tab ('' for none): what the request bar's head shows a request will carry */
  picked: string;
}

export const useDocs = create<DocsState>(() => ({
  tab: null,
  thread: null,
  draft: null,
  settings: false,
  showResolved: false,
  themeAsked: false,
  unpinned: [],
  picked: '',
}));

export function useDocIndex(): DocJson {
  const text = useStore((s) => display(s, DOC_INDEX));
  return useMemo(() => parseDoc(text), [text]);
}

export function useComments(): DocComments {
  const text = useStore((s) => display(s, DOC_COMMENTS));
  return useMemo(() => parseComments(text), [text]);
}

export function useCurrentTab(): string | null {
  const d = useDocIndex();
  const want = useDocs((s) => s.tab);
  const order = tabOrder(d);
  return want && order.some((t) => t.id === want) ? want : (order[0]?.id ?? null);
}

/** Whether the document has this tab. */
export function hasTab(id: string): boolean {
  return parseDoc(display(useStore.getState(), DOC_INDEX)).tabs.some((x) => x.id === id);
}

/** The document editor's focus function, set while one is mounted (the search dialog sends focus back after a jump). */
export const docFocus: { current: (() => void) | null } = { current: null };

/**
 * A request to show words in a tab: the editor selects them and scrolls to them once the tab is
 * loaded (project-wide search). Held until the tab that asked is the one showing, so opening a
 * tab and asking in the same tick works.
 */
let pendingReveal: { tab: string; needle: string } | null = null;

export function requestDocReveal(tab: string, needle: string): void {
  if (!needle.trim()) return;
  pendingReveal = { tab, needle };
  window.dispatchEvent(new CustomEvent('dc-doc-reveal'));
}

export function takeDocReveal(tab: string): string | null {
  if (!pendingReveal || pendingReveal.tab !== tab) return null;
  const { needle } = pendingReveal;
  pendingReveal = null;
  return needle;
}

export function openTab(id: string): void {
  useDocs.setState({ tab: id, thread: null, draft: null });
  const url = new URL(location.href);
  url.searchParams.set('t', id);
  replaceUrl(url);
}

/**
 * Follows a link that points inside the doc (`#a-heading`, `other-tab.md`, `other-tab.md#a-heading`):
 * opens the tab and scrolls to the heading. False for any other link, which opens as a web page does.
 */
export function followDocLink(href: string, from: string | null): boolean {
  const target = docLinkTarget(href);
  if (!target) return false;
  const st = useStore.getState();
  const tab = target.tab ?? from;
  if (!tab || !tabOrder(parseDoc(display(st, DOC_INDEX))).some((x) => x.id === tab)) {
    toast(t('docs.format.linkNoTab', { tab: target.tab ?? '' }), 'error');
    return true;
  }
  const heading = target.slug ? headingBySlug(display(st, tabFile(tab)) ?? '', target.slug) : null;
  if (target.slug && !heading) {
    toast(t('docs.format.linkNoHeading', { slug: target.slug }), 'error');
    return true;
  }
  if (tab !== from) openTab(tab);
  if (heading) requestDocReveal(tab, heading.text);
  return true;
}

export function editDoc(mutate: (d: DocJson) => void, summary: string): void {
  editParsed(DOC_INDEX, parseDoc, stringifyDoc, mutate, { actor: 'human', summary });
}

export function editComments(mutate: (c: DocComments) => void, summary: string): void {
  editParsed(DOC_COMMENTS, parseComments, stringifyComments, mutate, { actor: 'human', summary, undoable: false });
}

// ------------------------------------------------------------------ tabs

export function addTab(title: string, parent?: string, markdown?: string): string {
  const d = parseDoc(display(useStore.getState(), DOC_INDEX));
  const id = uniqueTabId(d, /^[\x20-\x7e]+$/.test(title) ? title : 'tab');
  edit(tabFile(id), () => markdown ?? newDocTab(title), { actor: 'human', summary: `tab ${id} added`, undoable: false });
  editDoc((x) => {
    const tab = parent ? { id, title, parent } : { id, title };
    if (parent) {
      // after the parent's last subtab
      let at = x.tabs.findIndex((t) => t.id === parent);
      while (at + 1 < x.tabs.length && x.tabs[at + 1].parent === parent) at++;
      x.tabs.splice(at + 1, 0, tab);
    } else x.tabs.push(tab);
  }, `tab ${title} added`);
  openTab(id);
  return id;
}

/** A copy of one tab's text, placed right after the tab and its subtabs, at the same level. The subtabs themselves are not copied. */
export function duplicateTab(id: string): string | null {
  const st = useStore.getState();
  const d = parseDoc(display(st, DOC_INDEX));
  const from = d.tabs.find((x) => x.id === id);
  const text = display(st, tabFile(id));
  if (!from || text === undefined) return null;
  const title = t('docs.tab.copyTitle', { title: from.title });
  const copy = uniqueTabId(d, /^[\x20-\x7e]+$/.test(title) ? title : 'tab');
  edit(tabFile(copy), () => text, { actor: 'human', summary: `tab ${copy} added`, undoable: false });
  editDoc((x) => {
    let at = x.tabs.findIndex((y) => y.id === id);
    if (!from.parent) while (at + 1 < x.tabs.length && x.tabs[at + 1].parent === id) at++;
    x.tabs.splice(at + 1, 0, from.parent ? { id: copy, title, parent: from.parent } : { id: copy, title });
  }, `tab ${title} added`);
  openTab(copy);
  return copy;
}

export function renameTab(id: string, title: string): void {
  editDoc((d) => {
    const t = d.tabs.find((x) => x.id === id);
    if (t) t.title = title;
  }, `tab ${id} renamed`);
}

export async function deleteTab(id: string): Promise<void> {
  const st = useStore.getState();
  const d = parseDoc(display(st, DOC_INDEX));
  const target = d.tabs.find((t) => t.id === id);
  if (!target) return;
  // the page and its subpages as they sat: what Undo and the tabs panel put back
  const entries: DocTab[] = d.tabs.filter((t) => t.id === id || t.parent === id);
  const at = d.tabs.findIndex((t) => t.id === id);
  const source = display(st, tabFile(id));
  const title = target.title || id;
  const project = st.project!;
  // the text it had is kept before its file goes, so the tabs panel can still bring it back later
  if (source?.trim()) await api.keepVersion(project, tabFile(id)).catch(() => undefined);
  editDoc((x) => {
    x.tabs = x.tabs.filter((t) => t.id !== id);
    // its subpages stay, as pages of their own: a root's subpages top out, a subpage's move up a level
    for (const t of x.tabs) {
      if (t.parent !== id) continue;
      if (target.parent) t.parent = target.parent;
      else delete t.parent;
    }
  }, `tab ${id} removed`);
  // the page on screen was the one deleted: show the first page that took its place
  if (useDocs.getState().tab === id) useDocs.setState({ tab: entries.find((e) => e.id !== id)?.id ?? null });
  if (!(await deleteFile(tabFile(id)))) return;
  // what the index held (the page and its subpages) is remembered too, so the tabs panel lists it with its name and its place
  await api.markTabDeleted(project, tabFile(id), { index: at, tabs: entries }).catch(() => undefined);
  offerUndo(title, async () => {
    await restoreTabGroup(entries, at);
    // the tab is back, so the delete marker goes the same way the panel's restore drops it
    await api.forgetDeletedTab(project, tabFile(id)).catch(() => undefined);
  });
}

/**
 * Put a deleted page back: each page whose file is gone gets its newest kept snapshot as its file again
 * (an empty page comes back empty), the pages take their old place, and subpages that stayed live when a
 * page was deleted go back under it. The toast's Undo and the tabs panel's “Deleted tabs” menu both come
 * through here.
 */
async function restoreTabGroup(entries: DocTab[], at: number): Promise<void> {
  const project = useStore.getState().project!;
  // a parent that is gone itself does not come back as a dangling parent: its subpage tops out
  const ids = new Set(entries.map((e) => e.id));
  const have = parseDoc(display(useStore.getState(), DOC_INDEX));
  const back = entries.map((e) => (!e.parent || ids.has(e.parent) || have.tabs.some((t) => t.id === e.parent) ? e : { id: e.id, title: e.title }));
  // subpages a delete kept are still live: they only go back under their page; the rest come back from their kept text
  const live = new Set(have.tabs.map((t) => t.id));
  const missing = back.filter((e) => !live.has(e.id));
  const files: Record<string, string> = {};
  for (const e of missing) {
    let text = '';
    try {
      const snaps = await api.history(project, tabFile(e.id));
      if (snaps.length) text = (await api.historyItem(project, tabFile(e.id), snaps[0].id)).content;
    } catch {
      // no kept text: the tab comes back empty
    }
    files[tabFile(e.id)] = text;
  }
  await putFiles(files);
  editDoc((x) => {
    for (const e of back) {
      const tab = x.tabs.find((t) => t.id === e.id);
      if (!tab) continue;
      if (e.parent) tab.parent = e.parent;
      else delete tab.parent;
    }
    const gone = new Set(missing.map((m) => m.id));
    const rest = x.tabs.filter((t) => !gone.has(t.id));
    const k = Math.max(0, Math.min(at, rest.length));
    x.tabs = [...rest.slice(0, k), ...missing, ...rest.slice(k)];
  }, `tab ${entries[0].id} restored`);
  openTab(entries[0].id);
}

/** The tabs panel's restore: one deleted tab (with its subtabs) back, then its delete marker is dropped. */
export async function restoreDeletedTab(rec: DeletedTabGroup): Promise<void> {
  const project = useStore.getState().project;
  if (!project) return;
  try {
    await restoreTabGroup(rec.tabs, rec.index);
    void api.forgetDeletedTab(project, tabFile(rec.id)).catch(() => undefined);
    toast(t('docs.deleted.restored', { name: rec.title }), 'info');
  } catch {
    toast(t('common.item.restoreFailed', { name: rec.title }), 'error');
  }
}

/** Move a tab one place up or down among its siblings (its subtabs go with it). */
export function moveTab(id: string, dir: -1 | 1): void {
  editDoc((d) => {
    const t = d.tabs.find((x) => x.id === id);
    if (!t) return;
    const siblings = d.tabs.filter((x) => (x.parent ?? null) === (t.parent ?? null));
    const at = siblings.indexOf(t);
    const other = siblings[at + dir];
    if (!other) return;
    const group = (x: typeof t) => [x, ...d.tabs.filter((c) => c.parent === x.id)];
    const a = group(t);
    const b = group(other);
    const rest = d.tabs.filter((x) => !a.includes(x) && !b.includes(x));
    const anchor = d.tabs.indexOf(dir < 0 ? other : t);
    const before = d.tabs.slice(0, anchor).filter((x) => rest.includes(x));
    const after = rest.filter((x) => !before.includes(x));
    d.tabs = [...before, ...(dir < 0 ? [...a, ...b] : [...b, ...a]), ...after];
  }, `tab ${id} moved`);
}

// --------------------------------------------------------- writing a tab

/**
 * The editor's Markdown for a tab, saved: blocks that mean what the file
 * already says keep their own text; a save that meets someone else's newer
 * version is replayed onto it block by block.
 */
export function saveTab(id: string, markdown: string, summary?: string, from?: string): string {
  const file = tabFile(id);
  const cur = display(useStore.getState(), file) ?? '';
  // `from`: the text the editor's words were loaded from. When someone else's newer text arrived since, my change
  // (from → mine) is replayed onto theirs block by block, so their blocks I did not touch are not written over
  const mine = mergeBlocks(from ?? cur, markdown);
  const next = from !== undefined && from !== cur ? rebaseBlocks(from, mine, cur) : mine;
  if (next === cur) return cur;
  enqueueResult(file, cur, next, (base) => rebaseBlocks(cur, next, base), { actor: 'human', summary: summary ?? `${file} edited`, undoable: false });
  return next;
}

// --------------------------------------------------------------- comments

export function addThread(tab: string, anchor: { quote: string; prefix: string; suffix: string }, text: string): string {
  const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  editComments((c) => {
    c.threads.push({ id, tab, ...anchor, comments: [{ id: id + '-1', author: author(), text, at: new Date().toISOString() }] });
  }, 'comment added');
  useDocs.setState({ thread: id, draft: null });
  openPane('comments');
  return id;
}

export function reply(thread: string, text: string): void {
  editComments((c) => {
    const t = c.threads.find((x) => x.id === thread);
    t?.comments.push({ id: thread + '-' + (t.comments.length + 1) + Math.random().toString(36).slice(2, 4), author: author(), text, at: new Date().toISOString() });
  }, 'comment replied');
}

/** Toggles my reaction on one comment of a thread. */
export function react(thread: string, comment: string, emoji: string): void {
  editComments((c) => {
    const m = c.threads.find((x) => x.id === thread)?.comments.find((x) => x.id === comment);
    if (m) toggleReaction(m, emoji, reactor());
  }, 'comment reaction');
}

/** Records that the person handed a thread to Claude Code: the rail says so until Claude replies in it. */
export function markAsked(thread: string): void {
  editComments((c) => {
    const t = c.threads.find((x) => x.id === thread);
    if (t) t.asked = new Date().toISOString();
  }, 'comment sent to Claude');
}

export function setResolved(thread: string, resolved: boolean): void {
  editComments((c) => {
    const t = c.threads.find((x) => x.id === thread);
    if (!t) return;
    if (resolved) t.resolved = true;
    else delete t.resolved;
  }, resolved ? 'comment resolved' : 'comment reopened');
}

export function deleteThread(thread: string): void {
  let gone: DocThread | undefined;
  let at = -1;
  editComments((c) => {
    at = c.threads.findIndex((x) => x.id === thread);
    gone = c.threads[at];
    c.threads = c.threads.filter((x) => x.id !== thread);
  }, 'comment deleted');
  const was = gone as DocThread | undefined;
  if (!was) return;
  const text = was.comments[0]?.text ?? '';
  offerUndo(text.length > 30 ? text.slice(0, 30) + '…' : text, () =>
    editComments((c) => {
      if (!c.threads.some((x) => x.id === thread)) c.threads.splice(Math.min(at, c.threads.length), 0, was);
    }, 'comment restored'),
  );
}

/** Who a reaction is kept under: the saved name, or a fixed `me` that reads the same in every UI language. */
export const ME = 'me';
export function reactor(): string {
  return readPref('dc.author') || ME;
}

export function author(): string {
  return readPref('dc.author') || t('docs.comments.me');
}

/** The locale dates are shown and written in, following the UI language. */
export function dateLocale(): string {
  return currentLanguage() === 'zh' ? 'zh-CN' : 'en-US';
}

export function threadsOf(c: DocComments, tab: string | null, resolved: boolean): DocThread[] {
  return c.threads.filter((t) => t.tab === tab && (resolved || !t.resolved));
}

// ------------------------------------------------------------------ import

/** `![a](img/x.png)`, `<img src="img/x.png">`: the relative references in a Markdown file. */
const MD_REF = /(!\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))|(<img\b[^>]*?\ssrc=")([^"]+)(")/g;

/**
 * What a doc takes: each Markdown file becomes a tab after the others, titled
 * by its first heading. The originals are kept in uploads/ like anything
 * brought in; with its folder, the pictures it shows keep the folder's tree
 * there and the tab's links point at them. Pictures on their own (a GIF too)
 * are kept in uploads/ and shown at the end of the open tab.
 */
export const docsImport: ImportTarget = {
  accepts: ['markdown', 'image'],
  get what() {
    return t('docs.import.what');
  },
  page: {
    get what() {
      return t('linked.picker.what', { kind: t('launcher.kind.docs.name').toLowerCase() });
    },
    place: ({ path, title, project }) => {
      const tab = openTabId();
      if (!tab) return t('linked.toast.placed.noTab');
      const alt = t('linked.alt', { title, project }).replace(/[[\]]/g, '');
      edit(tabFile(tab), (src) => `${src.replace(/\s*$/, '')}\n\n![${alt}](../${path})\n`, { actor: 'human', summary: `${tabFile(tab)}: linked page ${title}` });
      return t('linked.toast.placed.doc', { title });
    },
  },
  run: async (picked) => {
    const project = useStore.getState().project!;
    const docs = filesOf(picked, 'markdown');
    // pictures that are not a Markdown file's own are the person's to place
    if (!docs.length) return addPictures(project, filesOf(picked, 'image'));
    // what was brought in is kept as it was (a folder with its tree, so the pictures' links hold); the tabs are copies to edit
    const { at } = await keepPicked(project, picked, docs[0].path.replace(/\.[a-z]+$/i, ''));
    let last = '';
    for (const f of docs) {
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
      const text = new TextDecoder().decode(f.bytes).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      const md = markdownToTab(text).replace(MD_REF, (m, a1, p1, z1, a2, p2, z2) => {
        const ref = p1 ?? p2;
        if (/^([a-z]+:|\/|#)/i.test(ref)) return m;
        let path = ref.split(/[?#]/)[0];
        try {
          path = decodeURI(path);
        } catch {
          // a stray % in a link: look it up as written
        }
        const kept = at.get(joinPath(dir, path));
        return kept ? `${a1 ?? a2}../${kept}${z1 ?? z2}` : m;
      });
      const title = /^#\s+(.+)$/m.exec(md)?.[1].trim() || f.path.split('/').pop()!.replace(/\.[^.]+$/, '');
      last = addTab(title.slice(0, 80), undefined, md.endsWith('\n') ? md : md + '\n');
    }
    if (last) openTab(last);
    return docs.length === 1 ? t('docs.import.addedOne', { name: docs[0].path.split('/').pop() }) : t('docs.import.addedMany', { count: docs.length });
  },
};

/** The tab that is open, or the first when none is: where a picture dropped on the doc as a whole goes. */
function openTabId(): string | undefined {
  const d = parseDoc(display(useStore.getState(), DOC_INDEX));
  const order = tabOrder(d);
  const want = useDocs.getState().tab;
  return want && order.some((x) => x.id === want) ? want : order[0]?.id;
}

/** Pictures onto the end of the open tab, each kept in uploads/ and written as a Markdown image relative to the tab file. */
async function addPictures(project: string, pictures: Picked['files']): Promise<string> {
  const tab = openTabId();
  if (!tab) return t('docs.import.noTab');
  const lines: string[] = [];
  for (const f of pictures) {
    const name = f.path.split('/').pop()!;
    const kept = await api.upload(project, new File([f.bytes as Uint8Array<ArrayBuffer>], name, { type: f.type }), 'uploads');
    lines.push(`![${name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')}](../${kept.path})`);
  }
  edit(tabFile(tab), (src) => `${src.replace(/\s*$/, '')}\n\n${lines.join('\n\n')}\n`, { actor: 'human', summary: `${tabFile(tab)}: ${lines.length} picture(s) added` });
  return pictures.length === 1 ? t('docs.import.pictureOne', { name: pictures[0].path.split('/').pop() }) : t('docs.import.pictureMany', { count: pictures.length });
}

/** Shows one tab, by its id or its title (headless.ts, `views.ts`). */
export function showTab(what: string): boolean {
  const d = parseDoc(display(useStore.getState(), DOC_INDEX));
  const want = what.trim().toLowerCase();
  const tab = tabOrder(d).find((x) => x.id === what) ?? tabOrder(d).find((x) => x.title.trim().toLowerCase() === want);
  if (!tab) return false;
  openTab(tab.id);
  return true;
}
