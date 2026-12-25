// The request bar and the conversation: jQuery typed by hand, Claude Code's runs, the stored turns and where the prompt lives.
// Pure: it holds the types, the initial values and the patches; `store/index.ts` composes them into the one `useStore`.
import type { ConfigChange, Conversation, Turn, TurnEntry, Verification } from '@dc/core';
import type { ServerEvent } from '../api';
import { readPref } from '../local';

export interface JqLine {
  code: string;
  ok: boolean;
  error?: string;
}

export interface JqState {
  status: 'idle' | 'running' | 'done' | 'error';
  file?: string;
  prompt?: string;
  lines: JqLine[];
  note?: string;
  startedAt?: number;
  endedAt?: number;
  /** the run saved a change, so it can be undone */
  changed?: boolean;
}

/** One line of a Claude Code run: a step it took, something it said, or a message the person sent into it. */
type DelegateEntry = Extract<TurnEntry, { at: number }>;

export interface DelegateState {
  id: string;
  prompt: string;
  state: 'start' | 'progress' | 'done' | 'error' | 'stopped';
  log: DelegateEntry[];
  startedAt: number;
  endedAt?: number;
  result?: string;
  /** the answer being written now (a partial stream), full text so far */
  stream?: string;
  /** where the request came from (the editor, unless the command line or an agent over MCP sent it) */
  source?: 'editor' | 'cli' | 'mcp';
  /** Claude Code's session id, once it reports one: the next request can continue it */
  session?: string;
  /** this run continued an earlier session instead of starting a fresh one */
  continued?: boolean;
  /** project files the run changed, in the order it first touched them */
  files: string[];
  /** whether the run checked what it drew, and what that check found (the server reads `.runs.json` and the check's own output) */
  verification?: Verification;
  /** each changed file before the run touched it (null: the run created it) and as the run left it, to undo the run */
  before: Record<string, string | null>;
  after: Record<string, string>;
  undone?: boolean;
}

/** Which run the prompt bar's feed shows: jQuery typed by hand, or a Claude Code run by id. */
/** A Claude Code run that has not ended yet. */
export const isRunning = (d: Pick<DelegateState, 'state'>): boolean => d.state === 'start' || d.state === 'progress';

export type LastRun ={ kind: 'jq' } | { kind: 'delegate'; id: string } | null;

export interface AgentState {
  /** jQuery typed by hand in the Code tab (also filled from the run feed) */
  jqDraft: string;
  jq: JqState;
  delegates: DelegateState[];
  /** the run the feed above the prompt shows, and whether the person closed it */
  lastRun: LastRun;
  runHidden: boolean;
  /** how many run feeds are on screen: when none is, a finished run is announced by a toast instead */
  feeds: number;
  /** the prompt bar folded to a pill (kept across sessions) */
  barCollapsed: boolean;
  /** what is typed in the request box and not sent: kept in the store so opening or closing the conversation pane does not lose it */
  draft: string;
  /** the list of earlier requests open above the bar */
  historyOpen: boolean;
  /** the project's stored conversation, oldest first: runs that ended, from the server and from this session (the live ones are read from `delegates`) */
  turns: Turn[];
  /** the conversation pane's button wears this while the person is on another pane: a result arrived, or a run failed */
  chatNote: 'new' | 'failed' | null;
  /** a turn the conversation column should scroll to, set when the bottom feed hands a record over; cleared once it is shown */
  chatFocus: string | null;
  /** the project's Claude Code conversation, kept by the server: the next request continues it */
  conversation: Conversation | null;
  /** settings the person changed by hand since Claude Code last ran: told to it with the next request */
  changes: ConfigChange[];
  /** the change the bar offers a follow-up for */
  followUp: ConfigChange | null;
}

export const agentInitial = (): AgentState => ({
  jqDraft: '',
  jq: { status: 'idle', lines: [] },
  delegates: [],
  conversation: null,
  lastRun: null,
  runHidden: false,
  feeds: 0,
  barCollapsed: readPref('dc.barCollapsed') === '1',
  draft: '',
  historyOpen: false,
  turns: [],
  chatNote: null,
  chatFocus: null,
  changes: [],
  followUp: null,
});

/** What a newly opened project starts from: the conversation of the last one is gone (the bar's own look is kept). */
export const agentReset = (): Partial<AgentState> => ({ delegates: [], conversation: null, lastRun: null, runHidden: false, turns: [], draft: '', chatNote: null, chatFocus: null, historyOpen: false, changes: [], followUp: null });

/** Add a turn to the stored ones, or replace the one with its id. */
function upsertTurn(list: Turn[], turn: Turn): Turn[] {
  const i = list.findIndex((t) => t.id === turn.id);
  const next = i < 0 ? [...list, turn] : list.map((t, j) => (j === i ? turn : t));
  return next.slice(-200);
}

/** A run ended: it joins the stored turns, and the conversation button says so when the Agent tab is not showing. */
export const endTurnPatch = (s: AgentState & { pane: string | null }, turn: Turn): Partial<AgentState> => ({
  turns: upsertTurn(s.turns, turn),
  ...(s.pane !== 'chat' ? { chatNote: turn.state === 'done' ? (s.chatNote === 'failed' ? 'failed' : 'new') : turn.state === 'error' ? 'failed' : s.chatNote } : {}),
});

type DelegateEvent = Extract<ServerEvent, { type: 'delegate' }>;

/** A Claude Code run reported something: the run's entry in `delegates` follows, and a new run takes over the feed. */
export function delegateEventPatch(s: AgentState, e: DelegateEvent, now: number): Partial<AgentState> {
  const list = [...s.delegates];
  const i = list.findIndex((x) => x.id === e.id);
  const d: DelegateState =
    i >= 0
      ? { ...list[i] }
      : { id: e.id, prompt: e.text ?? '', state: 'start', log: [], startedAt: e.at ?? now, files: [], before: {}, after: {} };
  if (i >= 0) list[i] = d;
  else list.push(d);
  if (e.state === 'start') {
    d.prompt = e.text ?? d.prompt;
    if (e.at) d.startedAt = e.at;
    if (e.continued) d.continued = true;
    if (e.source) d.source = e.source;
  }
  if (e.session) d.session = e.session;
  if (e.continued === false) d.continued = false;
  if (e.state === 'progress') {
    if (e.interjection) {
      const { text, state, at } = e.interjection;
      const i = d.log.findIndex((x) => 'interject' in x && x.interject === text && (x.state === 'sent' || x.state === 'queued'));
      // a later state replaces the open entry; an unknown one is a new message
      d.log = i >= 0 ? d.log.map((x, j) => (j === i ? { ...x, state } : x)) : [...d.log, { interject: text, state, at }].slice(-80);
    } else if (e.toolError) {
      d.log = [...d.log, { toolError: e.toolError, at: now }].slice(-80);
    } else if (e.request) {
      d.log = [...d.log, { request: e.request, at: now }].slice(-80);
    } else if (e.decision) {
      d.log = [...d.log, { decision: e.decision, at: now }].slice(-80);
    } else if (e.step) {
      d.log = [...d.log, { step: e.step, at: now }].slice(-60);
      if (e.step.changed && !d.files.includes(e.step.changed)) d.files = [...d.files, e.step.changed];
    } else if (e.text) d.log = [...d.log, { say: e.text, at: now }].slice(-60);
    if (e.stream !== undefined) d.stream = e.stream || undefined;
  }
  if (e.verification) d.verification = e.verification;
  if (e.state === 'done' || e.state === 'error' || e.state === 'stopped') {
    // a stopped run says so in the feed's own words (prompt.run.stoppedNote); the server sends no text for it
    d.result = e.state === 'stopped' ? undefined : e.text;
    d.endedAt = now;
    d.stream = undefined;
  }
  if (e.state !== 'start') d.state = e.state;
  // a new run takes over the feed; a later event of an older run does not
  const fresh = i < 0;
  // the server keeps the conversation from the moment a run reports its session, whatever the run's end
  const conversation = e.session ? { session: e.session, prompt: d.prompt, at: now } : s.conversation;
  return { delegates: list.slice(-5), conversation, ...(fresh ? { lastRun: { kind: 'delegate', id: e.id } as LastRun, runHidden: false } : {}) };
}

/** The run a Claude write belongs to: the newest one running, or one that ended a moment ago (its last writes arrive late). */
function creditedRun(list: DelegateState[]): number {
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    if (d.state === 'start' || d.state === 'progress' || (d.endedAt && Date.now() - d.endedAt < 2000)) return i;
  }
  return -1;
}

/** Kept in the file event's single update so undo sees the same version as the editor. */
export function creditWrite(list: DelegateState[], path: string, before: string | null, content: string): Partial<AgentState> {
  const run = creditedRun(list);
  if (run < 0) return {};
  const delegates = [...list];
  const d = { ...delegates[run] };
  if (!(path in d.before)) d.before = { ...d.before, [path]: before };
  d.after = { ...d.after, [path]: content };
  if (!d.files.includes(path)) d.files = [...d.files, path];
  delegates[run] = d;
  return { delegates };
}
