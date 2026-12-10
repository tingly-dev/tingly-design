import { isHostMessage, type HostCapability } from '@dc/core';
import { at } from './base';
import { currentLanguage, setLanguage } from './i18n';
import { setTheme, type ThemeInput } from './theme';

/**
 * The page embedding the editor (Tingly Box, say): what we tell it and what it
 * may ask of us. This is the one place that listens to `message`; themes and
 * languages are applied through their own setters. The protocol is in
 * docs/en/embedding.md; bump PROTOCOL in apps/server/src/layout.ts when it
 * changes incompatibly. See .design/embedding-platform.md for the capability seam.
 */

export const EMBEDDED = window.parent !== window;

export type ToHost =
  | { type: 'tingly-design:ready'; version: string | null; protocol: number | null; project: string | null; search: string; language: string }
  | { type: 'tingly-design:location'; project: string | null; search: string };

/** Whether the host offered to do `cap`. This step gates nothing: every capability check is false. */
export function hostHas(_cap: HostCapability): boolean {
  return false;
}

function tell(m: ToHost): void {
  if (EMBEDDED) window.parent.postMessage(m, '*');
}

const projectOf = (search: string) => new URLSearchParams(search).get('p');

/** Loaded: the host learns our version and where we are, so it can mirror the address into its own. */
export function announceReady(health: { version?: string; protocol?: number } | null): void {
  tell({ type: 'tingly-design:ready', version: health?.version ?? null, protocol: health?.protocol ?? null, project: projectOf(location.search), search: location.search, language: currentLanguage() });
}

/** history.replaceState for the editor's own address (slide, tab, view), told to the host. */
export function replaceUrl(url: URL): void {
  history.replaceState(null, '', url);
  tell({ type: 'tingly-design:location', project: projectOf(url.search), search: url.search });
}

/** Go to a project, or back to the launcher. A page load, like following a link. */
export function goTo(project: string | null): void {
  location.href = project ? `${at('')}?p=${encodeURIComponent(project)}` : at('');
}

const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The host may open a project, or the launcher, from its own navigation. */
function openFromHost(project: string | null | undefined, search: string | undefined): void {
  if (typeof search === 'string' && search.startsWith('?') && PROJECT_NAME.test(projectOf(search) ?? '')) {
    location.href = at('') + search;
    return;
  }
  if (project == null || project === '') goTo(null);
  else if (typeof project === 'string' && PROJECT_NAME.test(project)) goTo(project);
}

/** One message from the host: the three it may ask of us. A hello (and anything newer) is ignored for now. */
function onHostMessage(e: MessageEvent): void {
  if (e.source !== window.parent && e.source !== window.opener) return;
  const d: unknown = e.data;
  if (!isHostMessage(d)) return;
  switch (d.type) {
    case 'tingly-design:open':
      return openFromHost(d.project, d.search);
    case 'tingly-design:set-theme':
      if (d.theme) setTheme(d.theme as ThemeInput);
      return;
    case 'tingly-design:set-language':
      if (typeof d.language === 'string') setLanguage(d.language);
      return;
  }
}

/** Listen once, from main.tsx before the first render; the returned function stops listening. */
export function installHost(): () => void {
  window.addEventListener('message', onHostMessage);
  return () => window.removeEventListener('message', onHostMessage);
}

/** The boundary other modules reach for: the one listener and the capability checks (all off in this step). */
export const hostAdapter = { embedded: EMBEDDED, has: hostHas, install: installHost };
