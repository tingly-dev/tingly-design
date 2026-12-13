import { host } from './sdk/runtime';
import { HOST_CAPABILITIES, isHostMessage, surfaceSearch, parseHello, type HostCapability, type HostCapabilities, type ProjectKind, type Surface } from '@dc/core';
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

/** The origin of the page framing us, when the browser tells it; null when it does not. */
function parentOrigin(): string | null {
  try {
    const ancestors = (location as unknown as { ancestorOrigins?: { length: number; [i: number]: string } }).ancestorOrigins;
    const first = ancestors && ancestors.length > 0 ? ancestors[0] : '';
    if (first && first !== 'null') return first;
  } catch {
    // not exposed here
  }
  try {
    const fromReferrer = document.referrer ? new URL(document.referrer).origin : '';
    if (fromReferrer && fromReferrer !== 'null') return fromReferrer;
  } catch {
    // a referrer that is not a URL
  }
  return null;
}

/**
 * Where host messages are addressed: the parent's origin when known, else '*'.
 * The fallback keeps `wails://`, `file://` and hosts that strip the referrer working.
 */
const TARGET_ORIGIN = EMBEDDED ? parentOrigin() : null;

export type ToHost =
  | {
      type: 'tingly-design:ready';
      version: string | null;
      protocol: number | null;
      project: string | null;
      search: string;
      language: string;
      capabilities: HostCapability[];
      /** Which product surface this frame shows. */
      surface: Surface;
      /** The kind of the open project, when one is open and its files name a kind. */
      kind?: ProjectKind;
    }
  | { type: 'tingly-design:location'; project: string | null; search: string };

/** What the host declared in its hello; empty until one arrives. */
let declared: HostCapabilities = {};

/** Whether the host offered to do `cap`; false until its hello declares it. */
export function hostHas(cap: HostCapability): boolean {
  return declared[cap] === true;
}

function tell(m: ToHost): void {
  if (EMBEDDED) window.parent.postMessage(m, TARGET_ORIGIN ?? '*');
}

const projectOf = (search: string) => new URLSearchParams(search).get('p');

/**
 * Loaded: the host learns our version, where we are, which surface we show, and the capabilities
 * this version understands. A console announces once its project's kind is known, so one `ready`
 * per page load carries the complete picture.
 */
export function announceReady(health: { version?: string; protocol?: number } | null, surface: Surface, kind?: ProjectKind): void {
  tell({
    type: 'tingly-design:ready',
    version: health?.version ?? null,
    protocol: health?.protocol ?? null,
    project: projectOf(location.search),
    search: location.search,
    language: currentLanguage(),
    capabilities: [...HOST_CAPABILITIES],
    surface,
    ...(kind ? { kind } : {}),
  });
}

/** history.replaceState for the editor's own address (slide, tab, view), told to the host. */
export function replaceUrl(url: URL): void {
  if (host) return;
  history.replaceState(null, '', url);
  tell({ type: 'tingly-design:location', project: projectOf(url.search), search: url.search });
}

/** Go to a project, or back to the launcher. A page load, like following a link. */
export function goTo(project: string | null): void {
  if (host) return host.navigate?.(project);
  location.href = project ? `${at('')}?p=${encodeURIComponent(project)}` : at('');
}

/** One message from the host: the four it may ask of us, and its capability declaration. */
function onHostMessage(e: MessageEvent): void {
  if (e.source !== window.parent && e.source !== window.opener) return;
  // with a known parent origin, only messages from it; without one, the source check above stands
  if (TARGET_ORIGIN && e.origin !== TARGET_ORIGIN) return;
  const d: unknown = e.data;
  if (!isHostMessage(d)) return;
  switch (d.type) {
    case 'tingly-design:open': {
      const search = surfaceSearch(d);
      if (search !== null) location.href = at('') + search;
      return;
    }
    case 'tingly-design:set-theme':
      if (d.theme) setTheme(d.theme as ThemeInput);
      return;
    case 'tingly-design:set-language':
      if (typeof d.language === 'string') setLanguage(d.language);
      return;
    case 'tingly-design:hello': {
      // unknown capabilities are dropped by parseHello; a malformed hello declares nothing
      const hello = parseHello(d);
      if (hello) declared = hello.capabilities;
      return;
    }
  }
}

/** Listen once, from main.tsx before the first render; the returned function stops listening. */
export function installHost(): () => void {
  window.addEventListener('message', onHostMessage);
  return () => window.removeEventListener('message', onHostMessage);
}

/** The boundary other modules reach for: the one listener and the capability checks. */
export const hostAdapter = { embedded: EMBEDDED, has: hostHas, install: installHost };
