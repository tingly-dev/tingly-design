import { PAGE_AT, pageHref, readPageHref, sceneFile, slideFile, tabFile, type ProjectKind } from '@dc/core';
import { followDocLink } from './components/docs/docs';
import { motionLocator } from './components/motion/motion';
import { replaceUrl } from './host';
import { host } from './sdk/runtime';
import { t } from './i18n';
import { LOCATE } from './locate';
import { toast, useStore } from './store';

/**
 * Page links (.design/page-links.md): `?p=<project>&at=<file>[#anchor]` opens a project at one page
 * in every kind, by the file that holds it, through `LOCATE` (the same table that shows a file a run
 * changed). This module reads one when a project opens, makes one for "Copy link", and follows one
 * clicked in a Claude Code answer.
 */

/** When a kind's view can show a file: a motion piece needs its player mounted, a canvas its measured viewport. */
const READY: Record<ProjectKind, () => boolean> = {
  design: () => useStore.getState().viewport.w > 0,
  slides: () => true,
  'design-system': () => true,
  dashboard: () => true,
  docs: () => true,
  motion: () => !!motionLocator.current,
};

/** Shows a page of the open project; a doc tab's anchor scrolls to that heading. False when the kind cannot show that file. */
export function showPage(kind: ProjectKind, file: string, anchor: string | null): boolean {
  if (kind === 'docs' && anchor) {
    const tab = /^tabs\/(.+)\.md$/.exec(file)?.[1];
    if (tab) return followDocLink(`${tab}.md#${anchor}`, null);
  }
  return LOCATE[kind]?.(file) ?? false;
}

/**
 * Applies the page the address names once the kind's view is up, then takes `at` out of the address
 * (the kind's own keys, `s`, `t`, `v`, keep it from then on). Tries for two seconds; a page that is not
 * there says so once. Returns a cancel for an editor that closes first.
 */
export function applyPageLink(kind: ProjectKind): () => void {
  if (host) return () => {};
  const url = new URL(location.href);
  const file = url.searchParams.get(PAGE_AT);
  if (!file) return () => {};
  const anchor = kind === 'docs' && url.hash.length > 1 ? decodeHash(url.hash) : null;
  const until = Date.now() + 2000;
  let frame = 0;
  const done = (shown: boolean) => {
    const now = new URL(location.href);
    now.searchParams.delete(PAGE_AT);
    if (anchor) now.hash = '';
    replaceUrl(now);
    if (!shown) toast(t('common.item.linkNotFound', { file }), 'error');
  };
  const step = () => {
    if (useStore.getState().kind !== kind) return;
    if (READY[kind]() && showPage(kind, file, anchor)) return done(true);
    if (Date.now() > until) return done(false);
    frame = requestAnimationFrame(step);
  };
  // after the kind's own first fit (the canvas fits its boards on the first frame)
  frame = requestAnimationFrame(() => (frame = requestAnimationFrame(step)));
  return () => cancelAnimationFrame(frame);
}

function decodeHash(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return hash.slice(1);
  }
}

/** The full address of a page of the open project, or null inside a host (whose address is its own). */
export function pageUrl(file: string, anchor?: string | null): string | null {
  const project = useStore.getState().project;
  if (host || !project) return null;
  return new URL(`${location.pathname}${pageHref(project, file, anchor)}`, location.origin).href;
}

/** Copies a page's address and says so; offered only where there is an address to give. */
export function copyPageLink(file: string, anchor?: string | null): void {
  const url = pageUrl(file, anchor);
  if (!url) return;
  const ok = () => toast(t('common.item.linkCopied'));
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(ok, () => toast(url));
  else toast(url);
}

/** "Copy link" for a menu, or undefined where there is no address (inside a host). */
export const copyLinkTo = (file: string): (() => void) | undefined => (host ? undefined : () => copyPageLink(file));

/** The file of a list item each kind names by id. */
export const slideLink = (id: string) => copyLinkTo(slideFile(id));
export const sceneLink = (id: string) => copyLinkTo(sceneFile(id));
export const tabLink = (id: string) => copyLinkTo(tabFile(id));

/**
 * Follows a page link clicked in a Claude Code answer: a page of the open project is shown in place,
 * another project opens like any project link. False when `href` is not a page link.
 */
export function followPageLink(href: string): boolean {
  const link = readPageHref(href);
  if (!link) return false;
  const s = useStore.getState();
  if (link.project === s.project && s.kind) {
    if (link.at && !showPage(s.kind, link.at, link.anchor)) toast(t('common.item.linkNotFound', { file: link.at }), 'error');
    return true;
  }
  if (host) host.navigate?.(link.project);
  else location.assign(new URL(`${location.pathname}${pageHref(link.project, link.at, link.anchor)}`, location.origin).href);
  return true;
}
