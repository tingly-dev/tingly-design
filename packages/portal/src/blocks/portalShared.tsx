import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { ProjectKind } from '@dc/core/kinds';
import { ProjectKindIcon } from '@dc/editor-kit/components/ProjectKinds';
import { resolvePortalLabels, type PortalLabelOverrides, type PortalLabels } from './portalLabels';

/**
 * The look is a set of CSS variables the host owns. Every one has a default here; the host sets them
 * on any ancestor (they follow a light/dark switch live) or hands the same keys to `tokens`.
 * Nothing is drawn outside the component's own `.tdp` root.
 *
 * The size roles are named after Tingly Box's scale (`radiusPx.card` → `radius-card`, `fontSizes.sm`
 * → `font-size-sm`, `motion.duration.fast` → `motion-fast`, `motion.easing.standard` → `ease`), with
 * Tingly Box's values as defaults, so a host on that scale passes them through and the blocks follow.
 * `radius` is the older single corner: when set and `radius-row` is not, rows and buttons take it.
 */
export const PORTAL_TOKENS = [
  'bg', 'paper', 'hover', 'text', 'text-2', 'text-3', 'line', 'primary', 'danger', 'focus', 'radius', 'font', 'mono', 'font-size', 'z',
  'radius-card', 'radius-row', 'radius-chip', 'font-size-micro', 'font-size-sm', 'font-size-md', 'font-size-base', 'motion-fast', 'ease',
] as const;
export type PortalToken = (typeof PORTAL_TOKENS)[number];
export type PortalTokens = Partial<Record<PortalToken, string>>;

export interface PortalLook {
  /** the host's locale tag: `en`, `zh` or `ru` (anything else reads English) */
  locale?: string;
  /** replace any built-in word */
  labels?: PortalLabelOverrides;
  /** the variables above, by name without the `--tdp-` prefix */
  tokens?: PortalTokens;
  className?: string;
  /** a CSP nonce for the one stylesheet this adds */
  nonce?: string;
  /** a kind's icon; the built-in set by default */
  icon?: (kind: ProjectKind, size: number) => ReactNode;
}

export interface PortalHostState {
  /** nothing can be started */
  disabled?: boolean;
  /** one action is running: a second one waits */
  busy?: boolean;
}

export const tokenStyle = (tokens?: PortalTokens): CSSProperties | undefined =>
  tokens ? (Object.fromEntries(Object.entries(tokens).filter(([, v]) => v).map(([k, v]) => [`--tdp-${k}`, v])) as CSSProperties) : undefined;

export const useLabels = (look: PortalLook): PortalLabels => resolvePortalLabels(look.locale, look.labels);

export function KindMark({ kind, size, look }: { kind: ProjectKind; size: number; look: PortalLook }) {
  return <>{look.icon ? look.icon(kind, size) : <ProjectKindIcon kind={kind} size={size} />}</>;
}

const V = (name: string, fallback: string) => `var(--tdp-${name},${fallback})`;
const EASE = V('ease', 'cubic-bezier(.2,0,0,1)');
// Tingly Box's size roles (see PORTAL_TOKENS): its values as the defaults
const CARD = V('radius-card', '12px');
const ROW = V('radius-row', V('radius', '8px'));
const CHIP = V('radius-chip', '6px');
const MICRO = V('font-size-micro', '11px');
const SM = V('font-size-sm', '12px');
const MD = V('font-size-md', '13px');
const BASE = V('font-size-base', '14px');
const FAST = V('motion-fast', '120ms');
const FONT = V('font', 'system-ui,-apple-system,"Segoe UI",sans-serif');

/** Every rule starts at `.tdp`: no element selector, `:root` or `body` is ever touched. */
export const PORTAL_CSS = `
.tdp{box-sizing:border-box;color:${V('text', '#1f2328')};font:${V('font-size', '14px')}/1.4 ${FONT};text-align:left}
:where(.tdp) *,:where(.tdp) *::before,:where(.tdp) *::after{box-sizing:inherit}
:where(.tdp) button{font:inherit;color:inherit;background:none;border:0;margin:0;padding:0;cursor:pointer;text-align:left}
:where(.tdp) button:disabled{cursor:default;opacity:.55}
:where(.tdp) :focus-visible{outline:2px solid ${V('focus', '#2f6fed')};outline-offset:-2px}
.tdp-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.tdp-list.tdp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.tdp-item{position:relative;display:flex;align-items:stretch;min-width:0;border-bottom:1px solid ${V('line', '#e3e6ea')};background:${V('paper', 'transparent')}}
.tdp-grid .tdp-item{flex-direction:column;border:1px solid ${V('line', '#e3e6ea')};border-radius:${CARD};overflow:hidden}
.tdp-open{flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:10px 12px;min-height:44px}
.tdp-grid .tdp-open{flex-direction:column;align-items:stretch}
.tdp-kic{flex:none;display:grid;place-items:center;width:24px;color:${V('text-2', '#59636e')}}
.tdp-text{min-width:0;display:flex;flex-direction:column;gap:2px}
.tdp-name{font-weight:600;overflow-wrap:anywhere}
.tdp-sub{display:flex;flex-wrap:wrap;gap:2px 10px;color:${V('text-2', '#59636e')};font-size:.9em}
.tdp-recent{color:${V('primary', '#2f6fed')};font-size:.85em;font-weight:500}
.tdp-thumb{position:relative;flex:none;width:96px;aspect-ratio:16/10;overflow:hidden;border:1px solid ${V('line', '#e3e6ea')};border-radius:${CHIP};background:${V('bg', '#f6f8fa')}}
.tdp-grid .tdp-thumb{width:auto;border:0;border-radius:0;border-bottom:1px solid ${V('line', '#e3e6ea')}}
.tdp-more{flex:none;align-self:center;display:grid;place-items:center;width:44px;height:44px;border-radius:${ROW};color:${V('text-2', '#59636e')}}
.tdp-grid .tdp-more{position:absolute;top:4px;right:4px;background:${V('paper', '#fff')};border:1px solid ${V('line', '#e3e6ea')}}
.tdp-peek{position:fixed;z-index:${V('z', '1300')};pointer-events:none;overflow:hidden;border:1px solid ${V('line', '#e3e6ea')};border-radius:${ROW};background:${V('paper', '#fff')};box-shadow:0 8px 28px rgba(0,0,0,.18)}
.tdp-empty{padding:24px 12px;color:${V('text-2', '#59636e')}}
.tdp-pop{position:fixed;z-index:${V('z', '1300')};min-width:180px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;padding:4px;border:1px solid ${V('line', '#e3e6ea')};border-radius:${ROW};background:${V('paper', '#fff')};box-shadow:0 8px 28px rgba(0,0,0,.18)}
.tdp-mi{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:6px 10px;border-radius:${CHIP}}
.tdp-mi:focus-visible{background:${V('hover', 'rgba(0,0,0,.06)')}}
.tdp-mi.tdp-danger{color:${V('danger', '#cf222e')}}
.tdp-form{display:flex;flex-direction:column;gap:6px;padding:6px}
.tdp-input{width:100%;min-height:36px;padding:6px 8px;font:inherit;color:inherit;background:${V('bg', '#fff')};border:1px solid ${V('line', '#c9ced4')};border-radius:${CHIP}}
.tdp-note{color:${V('text-2', '#59636e')};font-size:.85em}
.tdp-btn{display:inline-flex;align-items:center;min-height:32px;padding:4px 12px;border:1px solid ${V('line', '#c9ced4')};border-radius:${ROW}}
.tdp-trow{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid ${V('line', '#e3e6ea')}}
.tdp-trow .tdp-text{flex:1}
.tdp-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.tdp-kcard{display:flex;flex-direction:column;gap:4px;min-height:44px;padding:12px;border:1px solid ${V('line', '#e3e6ea')};border-radius:${ROW};background:${V('paper', 'transparent')}}
.tdp-menu{display:flex;flex-direction:column}
.tdp-chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px}
.tdp-chip{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 12px;border:1px solid ${V('line', '#e3e6ea')};border-radius:${ROW};background:${V('paper', 'transparent')}}
.tdp-chip .tdp-name{font-weight:500}
/* the toolbar: the editor launcher's own look, from tokens */
.tdp-toolbar{display:flex;flex-direction:column;gap:18px;line-height:1.45}
.tdp-tabrow{display:flex;align-items:center;justify-content:center;gap:6px}
.tdp .ltabs{flex:1;display:flex;justify-content:center;gap:2px;flex-wrap:wrap;min-width:0}
.tdp .ltabs button{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:0;border-radius:${ROW};background:none;color:${V('text-2', '#59636e')};font:inherit;font-size:${MD};transition:background-color ${FAST} ${EASE},color ${FAST} ${EASE}}
.tdp .ltabs button .n{font-size:${MICRO};color:${V('text-3', '#8b949e')};font-variant-numeric:tabular-nums}
.tdp .ltabs button[aria-selected='true']{background:color-mix(in srgb,${V('text', '#1f2328')} 7%,transparent);color:${V('text', '#1f2328')};font-weight:500}
.tdp-tbnew{display:grid;place-items:center;width:30px;height:30px;border-radius:${ROW};color:${V('text-2', '#59636e')}}
.tdp .lfilters{display:flex;align-items:center;gap:12px}
.tdp .lsearch{display:flex;align-items:center;gap:10px;height:40px;flex:1;min-width:0;padding:0 12px 0 14px;background:${V('paper', '#fff')};border:1px solid ${V('line', '#d0d7de')};border-radius:${CARD};color:${V('text-3', '#8b949e')};transition:border-color ${FAST} ${EASE},box-shadow ${FAST} ${EASE}}
.tdp .lsearch:focus-within{border-color:color-mix(in srgb,${V('text', '#1f2328')} 35%,${V('line', '#d0d7de')});box-shadow:0 0 0 3px color-mix(in srgb,${V('text', '#1f2328')} 6%,transparent)}
.tdp .lsearch input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;font-size:${BASE};color:${V('text', '#1f2328')}}
.tdp .lsearch kbd{font:${MICRO} ${V('mono', 'ui-monospace,Menlo,Consolas,monospace')};border:1px solid ${V('line', '#d0d7de')};border-radius:${CHIP};padding:0 5px;color:${V('text-3', '#8b949e')}}
.tdp .ltools{display:flex;align-items:center;flex-wrap:wrap;gap:4px;margin-left:auto}
.tdp .ltrash{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:26px;padding:4px 6px;border-radius:${CHIP};white-space:nowrap;font-size:${SM};font-weight:500;color:${V('primary', '#2f6fed')}}
.tdp .ltrash .n{color:${V('text-2', '#59636e')}}
.tdp .lsort{appearance:none;height:30px;border:1px solid ${V('line', '#d0d7de')};border-radius:${ROW};background-color:transparent;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='%238b8f98' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.5l3 3 3-3'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 7px center;background-size:12px;padding:0 24px 0 8px;font:inherit;font-size:${MD};color:${V('text-2', '#59636e')};cursor:pointer}
.tdp .lsort:hover{background-color:color-mix(in srgb,${V('text', '#1f2328')} 5%,transparent);color:${V('text', '#1f2328')}}
.tdp .lsort:focus-visible{outline:none;border-color:${V('focus', '#2f6fed')};box-shadow:0 0 0 2px color-mix(in srgb,${V('focus', '#2f6fed')} 30%,transparent)}
.tdp .lview{display:inline-flex;height:30px;gap:2px}
.tdp .lview button{display:grid;place-items:center;width:30px;border-radius:${ROW};color:${V('text-3', '#8b949e')}}
.tdp .lview button[aria-pressed='true']{background:color-mix(in srgb,${V('text', '#1f2328')} 7%,transparent);color:${V('text', '#1f2328')}}
@media (max-width:640px){.tdp .lfilters{flex-wrap:wrap}.tdp .lfilters .lsearch{flex-basis:100%}}
/* a tap leaves :hover behind on touch screens, so a lit button would stay lit: hover is for a real pointer only */
@media (hover:hover) and (pointer:fine){
.tdp .ltabs button:hover:not([aria-selected='true']),.tdp-tbnew:hover{color:${V('text', '#1f2328')};background:color-mix(in srgb,${V('text', '#1f2328')} 4%,transparent)}
.tdp .lview button:hover{color:${V('text', '#1f2328')}}
.tdp .ltrash:hover{color:${V('primary', '#2f6fed')};background:${V('hover', 'rgba(0,0,0,.05)')}}
.tdp-open:hover,.tdp-mi:hover,.tdp-more:hover,.tdp-btn:hover,.tdp-kcard:hover,.tdp-chip:hover{background:${V('hover', 'rgba(0,0,0,.05)')}}
}
@media (pointer:coarse){.tdp-btn,.tdp-mi{min-height:44px}}
`;

let injected: HTMLStyleElement | null = null;
/** The stylesheet goes in once per document, with the host's nonce if it has one. */
export function usePortalStyle(nonce?: string): void {
  useLayoutEffect(() => {
    if (injected?.isConnected) return;
    const el = document.createElement('style');
    if (nonce) el.nonce = nonce;
    el.dataset.tdPortal = '';
    el.textContent = PORTAL_CSS;
    document.head.append(el);
    injected = el;
  }, [nonce]);
}

/** A popover menu at a point, kept inside the viewport, closed by Escape, an outside press or a scroll. */
export function PopMenu({ at, label, onClose, look, children }: { at: { x: number; y: number }; label: string; onClose: () => void; look: PortalLook; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vv = window.visualViewport;
    const vw = vv?.width ?? window.innerWidth;
    const vh = vv?.height ?? window.innerHeight;
    const { width, height } = el.getBoundingClientRect();
    // from the right edge of the trigger, then back inside the window with an 8px margin
    const left = Math.max(8, Math.min(vw - width - 8, at.x - width));
    const top = at.y + height + 8 > vh ? Math.max(8, at.y - height - 44) : at.y;
    setPos({ left, top });
  }, [at.x, at.y, children]);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input,button:not(:disabled)');
    first?.focus();
    const out = (e: Event) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    document.addEventListener('pointerdown', out, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', out, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (!items.length) return;
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  };
  return createPortal(
    <div className={`tdp${look.className ? ' ' + look.className : ''}`} style={tokenStyle(look.tokens)}>
      <div ref={ref} className="tdp-pop" role="menu" aria-label={label} style={pos} onKeyDown={arrows}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MenuEntry({ label, onSelect, danger, disabled, icon }: { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; icon?: ReactNode }) {
  return (
    <button type="button" role="menuitem" className={`tdp-mi${danger ? ' tdp-danger' : ''}`} disabled={disabled} onClick={onSelect}>
      {icon}
      {label}
    </button>
  );
}

/** What a failed call looks like to the host: which action, the HTTP status when there was one, the error. */
export type PortalAction = 'rename' | 'duplicate' | 'trash' | 'restore';
export interface PortalError {
  action: PortalAction;
  /** 401, 403, 409 … as the server sent it; undefined for a failure that never reached it */
  status?: number;
  error: Error;
  name?: string;
}

export function toPortalError(action: PortalAction, error: unknown, name?: string): PortalError {
  const e = error instanceof Error ? error : new Error(String(error));
  const status = (error as { status?: unknown } | null)?.status;
  return { action, status: typeof status === 'number' ? status : undefined, error: e, name };
}

const ID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A project's title for people. A server that was never given one may answer the folder name; when that name is a
 * generated id (a UUID), it is not a title, and the row reads as untitled rather than printing it.
 */
export function titleOf(p: { name: string; title?: string }, untitled: string): string {
  const title = p.title?.trim() ?? '';
  return !title || (title === p.name && ID_NAME.test(title)) ? untitled : title;
}
