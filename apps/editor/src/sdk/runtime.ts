import type { ComponentType, KeyboardEvent } from 'react';
import { backendSupports, type AgentDecision, type AgentRequest, type AgentSessionApi, type PngWorker, type Turn, type BackendCapabilities } from '@dc/core';

/** What a chat needs to draw and drive the open project's conversation. */
export interface AgentSessionView {
  /** every turn, oldest first: the stored ones with this window's live runs on top */
  turns: Turn[];
  /** the turn running now, if any */
  running: Turn | null;
  /** requests the agent waits on, in the running turn */
  pending: AgentRequest[];
  /** whether there is a conversation the next request continues */
  continues: boolean;
  /** the request box's text, shared with the editor's own bar */
  draft: string;
  setDraft(text: string): void;
  /** send a request; the editor adds what the person is looking at (the same reading as `contextRef`) */
  send(prompt: string): Promise<boolean>;
  /** a message into the running turn */
  interject(text: string): Promise<boolean>;
  stop(): void;
  respond(requestId: string, decision: { allow: boolean; scope?: 'once' | 'run' }): Promise<boolean>;
  /** start the next request from a new conversation (the record stays) */
  newSession(): Promise<void>;
}

/**
 * Parts of the built-in agent's UI a host draws itself (.design/agent-host-integration.md §6.5). Each
 * is optional; what is left out is the editor's own. `RunCard: null` draws no run card over the work.
 */
export interface AgentSlots {
  /** the conversation column's record of turns (the request box stays the editor's, at its foot) */
  Transcript?: ComponentType<{ view: AgentSessionView }>;
  /** a request the agent waits on, wherever the editor would draw its card */
  RequestCard?: ComponentType<{ request: AgentRequest; runId: string; respond: (d: Pick<AgentDecision, 'allow' | 'scope'>) => Promise<boolean> }>;
  /** the run card above the request bar */
  RunCard?: ComponentType<{ view: AgentSessionView }> | null;
}

/** Where a request bar control draws (.design/composer.md §5): the head's left, the head's tools, the row under the text, its end. */
export type ComposerSlot = 'head' | 'tools' | 'options' | 'setup';

/** What a request bar control can read and do. */
export interface ComposerContext {
  /** the open project's kind */
  kind: string | null;
  /** the bar sits at the foot of the conversation column, not floating over the work */
  inPane: boolean;
  /** an agent run is going */
  running: boolean;
  /** sending is off (a read-only preview, no command, nothing to point at) */
  disabled: boolean;
  /** the writing box has the keyboard */
  focused: boolean;
  text: string;
  setText(text: string): void;
  /** give the writing box the keyboard */
  focus(): void;
}

/**
 * One control of the request bar. The bar draws only what is registered: the editor registers its own
 * (`design.*`), a host adds its own and may omit the editor's by id. A feature without `Component` only
 * handles keys.
 */
export interface ComposerFeature {
  /** unique; the editor's are `design.<name>` */
  id: string;
  slot?: ComposerSlot;
  /** lower first within a slot; the editor's are 0–90 in tens, a host's default 100 */
  order?: number;
  /** drawn (and its keys handled) only while this holds */
  when?: (ctx: ComposerContext) => boolean;
  Component?: ComponentType<{ ctx: ComposerContext }>;
  /** a key in the writing box, before the bar's own (Enter sends, Esc lets go); true when it handled the key */
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>, ctx: ComposerContext) => boolean;
}

/** A host's part in the request bar: controls it adds, and the ids of the editor's it leaves out. */
export interface ComposerConfig {
  features?: ComposerFeature[];
  omit?: string[];
}

// Keep the runtime independent of the React entry and its Console imports.
type Open = (context: { project: string; readOnly: boolean }) => void | Promise<void>;

/** The existing commands and store live outside React. One lease owns their environment. */
export interface EditorHost {
  onOpenProject?: Open;
  onOpenFolder?: Open;
  onOpenGit?: Open;
  onOpenChat?: Open;
  pngWorker?: PngWorker;
  root: HTMLElement;
  portals?: HTMLElement;
  project: string;
  navigate?: (project: string | null) => void;
  topBar: boolean;
  agent: boolean;
  git: boolean;
  builtinAgent?: boolean;
  builtinGit?: boolean;
  export?: boolean;
  capabilities?: BackendCapabilities;
  legacyDuplicate?: boolean;
  /** the host's own agent session: the editor's agent UI speaks to it instead of the server's routes */
  agentSession?: AgentSessionApi;
  /** parts of the agent UI the host draws */
  readonly agentSlots?: AgentSlots;
  /** controls the host adds to the request bar, and the editor's it leaves out */
  readonly composer?: ComposerConfig;
}
export let host: EditorHost | null = null;

export function attachHost(next: EditorHost): () => void {
  if (host) throw new Error('Only one DesignEditor may be mounted');
  host = next;
  return () => { host = null; };
}

// The SPA has one health probe but no SDK host. Never fall through from an SDK session
// with legacy health to capabilities from a previous surface.
let spaCapabilities: BackendCapabilities | undefined;
let spaLegacyDuplicate: boolean | undefined;
export function setSpaCapabilities(value: BackendCapabilities | undefined, legacyDuplicate?: boolean) {
  spaLegacyDuplicate = legacyDuplicate;
  spaCapabilities = value;
}
export function legacyBackend() {
  return (host ? host.capabilities : spaCapabilities) === undefined;
}

/**
 * What the open work turns off on top of the backend's own answer: a Markdown file opened on its own keeps
 * to that file (`components/docs/fileDoc.ts`), so uploads, the files pane, git, zips and linked pages go.
 * Capabilities gate the editor's controls; method names gate `canCallApi` (a legacy backend has no list).
 */
const withheld = { caps: new Set<keyof BackendCapabilities>(), methods: new Set<string>() };
export function withhold(caps: (keyof BackendCapabilities)[], methods: string[]): () => void {
  caps.forEach((c) => withheld.caps.add(c));
  methods.forEach((m) => withheld.methods.add(m));
  return () => {
    caps.forEach((c) => withheld.caps.delete(c));
    methods.forEach((m) => withheld.methods.delete(m));
  };
}
export const isWithheld = (method: string): boolean => withheld.methods.has(method);

export function supports(key: keyof BackendCapabilities): boolean {
  if (withheld.caps.has(key)) return false;
  if (host && (key === 'agent' || key === 'git') && !host[key]) return false;
  return backendSupports(host ? host.capabilities : spaCapabilities, key, host ? host.legacyDuplicate : spaLegacyDuplicate);
}

/** A host callback and the built-in surface are independent. Neither grants HTTP access. */
export function builtinEnabled(key: 'agent' | 'git'): boolean {
  if ((key === 'agent' ? host?.builtinAgent : host?.builtinGit) === false) return false;
  // a host that brings its own agent session needs no agent on the server; `features.agent: false` still vetoes it
  if (key === 'agent' && host?.agentSession) return host.agent;
  return supports(key);
}

/** The agent's conversation: the host's own session, when it brings one, else the server's routes. */
export const hostAgentSession = (): AgentSessionApi | undefined => host?.agentSession;

/** A part of the agent UI the host draws, if it draws it. */
export const agentSlot = <K extends keyof AgentSlots>(key: K): AgentSlots[K] | undefined => host?.agentSlots?.[key];

/** The host's part in the request bar, read as each bar draws. */
export const hostComposer = (): ComposerConfig | undefined => host?.composer;

/** Browser downloads need no server renderer. The host may hide all export controls. */
export function showExports(): boolean {
  return host?.export !== false;
}

/** Body-level coordinates without styling, locking or hiding the host's other children. */
export const portalContainer = () => host?.portals ?? document.body;
export const editorBody = () => host?.root ?? document.body;
export const editorRoot = () => host?.root ?? document.documentElement;

export function outsideEditor(e: Event): boolean {
  return !!host && (!(e.target instanceof Node) || (!host.root.contains(e.target) && !host.portals?.contains(e.target)));
}

export const editorQuery = () => new URLSearchParams(host ? { p: host.project } : location.search);
