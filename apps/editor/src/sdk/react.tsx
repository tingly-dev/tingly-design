import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { AgentSessionApi, ApiClient, PngWorker } from '@dc/core';
import { Console, type ConsoleProps } from '../Console';
import { bindClient } from '../api';
import { bindAssets } from '../base';
import { MuiProvider } from '../ui/MuiProvider';
import { ProjectImportResultHost } from '../components/ProjectImportResult';
import { setLanguage, t } from '../i18n';
import { closeExecutor } from '../executor';
import { closeProject } from '../store';
import { readContext } from './context';
import { clearBoardFrames } from '../components/canvas/boardFrames';
import { stopDrags } from '../components/windowDrag';
import { resetSearchIndex, useSearchFiles } from '../search';
import { useDocs } from '../components/docs/docs';
import { useDash } from '../components/dash/dash';
import { applySideWidths } from '../sideWidth';
import { applyBandHeights } from '../bandHeight';
import { attachHost, type AgentSlots, type ComposerConfig, type EditorHost } from './runtime';
import { installHeadless } from '../headless';
import { TOKENS, hostTheme, type ResolvedTheme, type ThemeInput, type ThemeMode } from '../theme';

/** Opens a host surface, never authorizes a write. */
export type DesignHostAction = (context: { project: string; readOnly: boolean }) => void | Promise<void>;

/** A lease for this editor mount, not a grant to execute or change files. */
export interface DesignContextReader {
  readonly signal: AbortSignal;
  read(): {
    project: string;
    kind: NonNullable<Parameters<ApiClient['createProject']>[2]>;
    readOnly: boolean;
    file?: string;
    /** Null if the visible file differs from the last server version. */
    version: string | null;
    pointed: { handle: string; tag: string; label: string; snippet: string } | null;
  } | null;
}

/** A theme preset, or `system` to follow the device. */
export type DesignThemeMode = 'light' | 'dark' | 'claude' | 'ds' | 'system';
/**
 * The host's theme for `DesignProvider`: a preset or the object `setTheme` and the postMessage protocol take
 * (start from `base`, override tokens by name, or hand over a MUI palette as it is).
 */
export type DesignTheme = DesignThemeMode | {
  base?: DesignThemeMode;
  name?: string;
  tokens?: Record<string, string>;
  palette?: {
    mode?: 'light' | 'dark';
    primary?: { main?: string; dark?: string; contrastText?: string };
    background?: { default?: string; paper?: string };
    text?: { primary?: string; secondary?: string; disabled?: string };
    divider?: string;
    action?: { hover?: string; selected?: string };
    error?: { main?: string };
    success?: { main?: string };
    warning?: { main?: string };
  };
};
// the public shape is written out (the SDK's declarations carry no editor-kit type); it must stay what the editor reads
true satisfies (DesignTheme extends ThemeInput ? (ThemeMode extends DesignThemeMode ? true : never) : never);

export interface DesignProviderProps {
  contextRef?: { current: DesignContextReader | null };
  /**
   * Theme tokens for this editor, by name without the leading dashes (`{ canvas: '#fafafa', accent: '#e11d48' }`),
   * written on the editor's own element so a host outside it can still set them. The default page is plain white.
   */
  tokens?: Record<string, string>;
  /**
   * The host's theme: a preset id (`light`, `dark`, `claude`, `ds`), `system`, or the same object `setTheme` and
   * the postMessage protocol take. Written on the editor's own element and its portals (never the host's
   * `<html>`), followed by the MUI parts; `tokens` still win over it. Unset, the editor is light.
   */
  theme?: DesignTheme;
  client: ApiClient & { readonly clientId?: string; readonly pngWorker?: PngWorker };
  /** Deployment root containing sandbox/, independent of the client's HTTP base. */
  assetBase?: string;
  onNavigate?: (project: string | null) => void;
  /** Pick a project without having to return home or query a project list. */
  onOpenProject?: DesignHostAction;
  onOpenFolder?: DesignHostAction;
  onOpenGit?: DesignHostAction;
  onOpenChat?: DesignHostAction;
  features?: {
    topBar?: boolean;
    /** false vetoes both built-in and host destinations. */
    agent?: boolean;
    git?: boolean;
    /** Omit the built-in surface without suppressing the corresponding host action. */
    builtinAgent?: boolean;
    builtinGit?: boolean;
    /** Show browser exports even without server export, or hide export entry points. */
    export?: boolean;
    /**
     * Put the Import / Export menu's script API on `window.tinglyDesign` (`exports`, `pick`, `run`) while this editor
     * is mounted, for a host's page renderer (the Go server's `Options.Pages`). Off by default; needs the top bar,
     * which holds the menu. It adds no permission: the items are the menu's own and run in the same sandboxed frames.
     */
    headless?: boolean;
  };
  /**
   * The host takes over the agent's conversation (.design/agent-host-integration.md §6.5). `session` answers
   * every call the editor's request bar, run card, conversation column and request cards make (send, interject,
   * stop, answer a request, the record), so the server runs no agent and writes no transcript for this editor;
   * `subscribe` hands the editor the run's events in the server's `delegate` shape. `slots` draws parts of that UI
   * with the host's own components; read `useAgentSession()` inside them. `composer` adds the host's controls to the
   * request bar and leaves out the editor's by id (.design/composer.md §5). Changing `session` reopens the project.
   */
  agent?: { session?: AgentSessionApi; slots?: AgentSlots; composer?: ComposerConfig };
  /** The host's UI language as a BCP 47 tag (`zh-CN`, `en`); the editor follows it while mounted. Unknown tags keep the editor's own. */
  language?: string;
  children: ReactNode;
}
export interface DesignEditorProps { project: string }
type Config = Omit<DesignProviderProps, 'children'>;
const Context = createContext<Config | { spa: ConsoleProps } | null>(null);

/** A host's theme tokens as custom properties; a value that could load something or end the declaration is skipped. */
function hostTokens(tokens?: Record<string, string>): CSSProperties {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens ?? {})) if (/^[a-z][a-z0-9-]*$/.test(k) && v.length < 400 && !/url\(|image\(|[;{}<>]|\/\*|\\/i.test(v)) o[`--${k}`] = v;
  return o as CSSProperties;
}

export function DesignProvider({ children, ...config }: DesignProviderProps) {
  return <Context.Provider value={config}>{children}</Context.Provider>;
}

export function DesignEditor({ project }: DesignEditorProps) {
  const config = useContext(Context);
  if (!config) throw new Error('DesignEditor requires DesignProvider');
  if ('spa' in config) return <Console {...config.spa} project={project} />;
  return <Mount key={project} project={project} {...config} />;
}

function Mount({ project, client, assetBase = '/', onNavigate, features, contextRef, language, tokens, theme, agent: agentHost, ...actions }: DesignEditorProps & Config) {
  useLayoutEffect(() => {
    if (language) setLanguage(language);
  }, [language]);
  const root = useRef<HTMLDivElement>(null);
  const portalsRef = useRef<HTMLElement | null>(null);
  const look = useRef<ResolvedTheme | null>(null);
  const hostVars = hostTokens(tokens);
  const hostVarsRef = useRef(hostVars);
  hostVarsRef.current = hostVars;
  // the host's theme on the editor's own elements; a token the host set by name stays the host's
  const paint = (el: HTMLElement | null) => {
    if (!el) return;
    const th = look.current;
    for (const k of TOKENS) {
      const name = `--${k}`;
      if (name in hostVarsRef.current) continue;
      if (th) el.style.setProperty(name, th.tokens[k]);
      else el.style.removeProperty(name);
    }
    if (th) el.dataset.scheme = th.scheme;
    else delete el.dataset.scheme;
    el.style.colorScheme = th?.scheme ?? '';
  };
  const themeKey = theme === undefined ? undefined : JSON.stringify(theme);
  useLayoutEffect(() => {
    if (themeKey === undefined) return;
    const repaint = () => { paint(root.current); paint(portalsRef.current); };
    const stop = hostTheme(JSON.parse(themeKey) as ThemeInput, (th) => { look.current = th; repaint(); });
    return () => { stop(); look.current = null; repaint(); };
  }, [themeKey]);
  // Publish only committed callbacks. Refresh consumers when availability changes,
  // not for each new inline handler, and never restart the project to change one.
  const callbacks = { navigate: onNavigate, ...actions };
  const current = useRef(callbacks);
  const slots = useRef(agentHost?.slots);
  const composer = useRef(agentHost?.composer);
  useLayoutEffect(() => { slots.current = agentHost?.slots; composer.current = agentHost?.composer; });
  const agentSession = agentHost?.session;
  const [, refresh] = useState(0);
  useLayoutEffect(() => {
    const previous = current.current;
    current.current = callbacks;
    const keys = Object.keys({ ...previous, ...callbacks }) as (keyof typeof callbacks)[];
    if (keys.some(key => !!previous[key] !== !!callbacks[key])) refresh(n => n + 1);
  });
  const topBar = features?.topBar !== false;
  const git = features?.git !== false;
  const agent = features?.agent !== false;
  const builtinAgent = features?.builtinAgent !== false;
  const builtinGit = features?.builtinGit !== false;
  const showExport = features?.export;
  const headless = features?.headless === true;
  useEffect(() => headless ? installHeadless() : undefined, [headless]);
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<ConsoleProps['healthState'] | null>(null);
  useLayoutEffect(() => {
    if (!contextRef) return;
    const controller = new AbortController();
    const { signal } = controller;
    contextRef.current = { signal, read: () => signal.aborted ? null : readContext(project) };
    return () => {
      contextRef.current = null;
      controller.abort();
    };
  }, [contextRef, client, assetBase, project, topBar, agent, git, builtinAgent, builtinGit, showExport, attempt]);
  const probe = useRef<{ client: ApiClient; attempt: number; result: ReturnType<ApiClient['health']> } | null>(null);
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    const portals = document.createElement('div');
    portals.dataset.designPortals = '';
    portals.style.display = 'contents';
    const session: EditorHost = { portals, root: root.current!, project, pngWorker: client.pngWorker, topBar, agent, git, builtinAgent, builtinGit, export: showExport, capabilities: {},
      get navigate() { return current.current.navigate; },
      get onOpenProject() { return current.current.onOpenProject; },
      get onOpenFolder() { return current.current.onOpenFolder; },
      get onOpenGit() { return current.current.onOpenGit; },
      get onOpenChat() { return current.current.onOpenChat; },
      agentSession,
      get agentSlots() { return slots.current; },
      get composer() { return composer.current; },
    };
    const detach = attachHost(session);
    let restoreAssets: () => void;
    try { restoreAssets = bindAssets(assetBase); }
    catch (e) { detach(); throw e; }
    const restoreClient = bindClient(client);
    document.body.append(portals);
    portalsRef.current = portals;
    paint(portals);
    // The editor's keys answer only to events inside it (`outsideEditor`). A click on its chrome or
    // canvas lands on nothing focusable, which leaves the focus on the host's <body>: hold it in
    // the editor instead, so ⌘K, ? and the kind's keys work after any click in it, as standalone.
    const editorRoot = root.current!;
    const holdFocus = () => {
      const active = document.activeElement;
      if (!active || active === document.body || (!editorRoot.contains(active) && !portals.contains(active))) editorRoot.focus({ preventScroll: true });
    };
    editorRoot.addEventListener('pointerdown', holdFocus, true);
    if (document.activeElement === document.body) editorRoot.focus({ preventScroll: true });
    applySideWidths();
    applyBandHeights();
    let active = true;
    setState(null);
    setError(undefined);
    // StrictMode replays effects on the same mount; share only that mount's probe.
    if (probe.current?.client !== client || probe.current.attempt !== attempt) {
      probe.current = { client, attempt, result: Promise.resolve().then(() => client.health()) };
    }
    probe.current.result.then((health) => {
      if (!active) return;
      session.legacyDuplicate = health.duplicateProject;
      session.capabilities = health.backendCapabilities;
      setState({ health, settled: true });
    }, (e: Error) => { if (active) setError(e.message); });
    return () => {
      active = false;
      editorRoot.removeEventListener('pointerdown', holdFocus, true);
      stopDrags();
      closeExecutor();
      clearBoardFrames();
      closeProject();
      resetSearchIndex();
      useSearchFiles.setState(useSearchFiles.getInitialState(), true);
      useDocs.setState(useDocs.getInitialState(), true);
      useDash.setState(useDash.getInitialState(), true);
      portals.remove();
      if (portalsRef.current === portals) portalsRef.current = null;
      restoreClient();
      restoreAssets();
      detach();
    };
  }, [client, assetBase, project, topBar, agent, git, builtinAgent, builtinGit, showExport, attempt, agentSession]);
  return (
    <div ref={root} data-design-editor="" tabIndex={-1} style={{ height: '100%', contain: 'layout paint', outline: 'none', ...hostVars, ...(!topBar && { '--topbar-h': '0px' }) }}>
      <MuiProvider embedded>
        {error && <div role="alert">{t('app.open.failed', { error })} <button className="btn outline" onClick={() => retry(attempt + 1)}>{t('common.retry')}</button></div>}
        {state && <Console project={project} healthState={state} />}
        <ProjectImportResultHost />
      </MuiProvider>
    </div>
  );
}

/** The SPA already owns routing, appearance, health and the protocol-2 adapter. */
export function SpaEditor(props: ConsoleProps) {
  useEffect(() => closeProject, []);
  return (
    <Context.Provider value={{ spa: props }}>
      <DesignEditor project={props.project} />
    </Context.Provider>
  );
}
