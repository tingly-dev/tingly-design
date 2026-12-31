/**
 * One agent turn as the editor sees it (.design/agent-host-integration.md): what the agent says is
 * decoded into neutral events, and a session turns those events, and what the person does (a message
 * sent into the turn, Stop), into the turn's record, the editor's events and what the backend should
 * do next. It does no I/O and reads no clock: every input carries `now`, and every effect is an order
 * the backend's thin shell carries out (start or end the agent, write a file, publish, set a timer).
 * The only copy: the Node server runs it directly, the Go backend through Goja.
 */
import { describeTool } from './activity';
import { resumeLost, type Conversation } from './conversation';
import { decodeAgentLine, isCheck, parseCheck, type AgentDecision, type AgentEvent, type AgentRequest } from './agentDecode';
import { countRuns, runsSince, type Verification } from './runs';
import { answerEntry, decisionEntry, interjectionEntry, newConversationEntry, promptEntry, repeatsLastSay, requestEntry, sayEntry, thinkingEntry, toolResultEntry, toolUseEntry, type InterjectionState, type TranscriptEntry, type Turn, MODE_FALLBACK_KIND, iso } from './transcript';
import { interjectNote } from './agentBrief';
import { AGENT_PERMISSION_FALLBACK, type AgentPermissionMode } from './agentPermission';

// ---------------------------------------------------------------- the session

/**
 * How the backend's agent takes its input, which decides a few rules:
 * - `stdin` (Node's own `claude`): the shell keeps the process's input open, so the session ends it
 *   (`endInput`) once the turn is over and no message is pending, waits a moment for a message's
 *   echo, may fall back to a one-shot run when the CLI takes no stream input, and a message the
 *   process could not take is `failed`.
 * - `runner` (a host's runner, Go's `Options.Agent`): the runner ends the turn itself after its
 *   final result, so a message it held is read then, and one it could not take waits for the next turn.
 */
export type AgentDriverKind = 'stdin' | 'runner';

export interface AgentSessionConfig {
  /** the run's id, as the editor's events name it */
  id: string;
  prompt: string;
  source: 'editor' | 'cli' | 'mcp';
  /** the agent session to continue; a new one when unset */
  resume?: string;
  startedAt: number;
  /** where the agent runs, and the absolute project folder (`describeTool`'s two folders) */
  root: string;
  dir: string;
  driver: AgentDriverKind;
  /**
   * What happens when the agent asks to run a tool it was not given: `ask` the person (someone can
   * answer: the editor or a host's channel), or `deny` it at once (no one is there to answer, as for
   * a request from the command line). Unset follows the source (`approvalsFor`).
   */
  approvals?: 'ask' | 'deny';
  /**
   * The permission mode the run was started in (the brief's): when Claude Code reports it started an
   * `auto` it cannot have as `default`, the session moves it to the fallback (.design/agent-scope.md).
   */
  permissionMode?: string;
}

/** Who can answer the agent's requests: a request from the editor has the person watching; one from the command line or MCP has no one. */
export const approvalsFor = (source: AgentSessionConfig['source']): 'ask' | 'deny' => (source === 'editor' ? 'ask' : 'deny');

/** How long a question waits for the person before it is refused. */
export const APPROVAL_WAIT_MS = 5 * 60 * 1000;

export type DelegateServerEvent = {
  type: 'delegate';
  id: string;
  state: 'start' | 'progress' | 'done' | 'error' | 'stopped';
  /** the person's words (start), the answer or what went wrong (the end) */
  text?: string;
  at?: number;
  session?: string;
  continued?: boolean;
  source?: 'editor' | 'cli' | 'mcp';
  /**
   * A row of the turn's record (`Turn.entries`), as written there: a new one is added at the end
   * (`prepend`: at the start), one with the `id` of a row already there replaces it.
   */
  entry?: TranscriptEntry;
  prepend?: boolean;
  stream?: string;
  verification?: Verification;
};

export type AgentTimer = 'stream' | 'echo' | 'close' | 'approval';
export type AgentLaunchMode = 'stream' | 'oneshot';

/** What the shell does for the session, in order. */
export type AgentSessionEffect =
  /** start an attempt of the turn (a retry starts another) */
  | { type: 'launch'; resume?: string; mode: AgentLaunchMode }
  /** write a message into the attempt in flight, then report with a `delivery` input */
  | { type: 'send'; ref: number; text: string }
  /** end the attempt in flight */
  | { type: 'halt' }
  /** answer the agent's request (`input` is the tool call it asked about, for Claude's reply) */
  | { type: 'respond'; requestId: string; decision: AgentDecision; input?: unknown }
  /** close the attempt's input: the turn is over (`stdin` driver) */
  | { type: 'endInput' }
  | { type: 'timer'; name: AgentTimer; ms: number }
  | { type: 'cancel'; name: AgentTimer }
  | { type: 'publish'; event: DelegateServerEvent }
  /** write the turn (`turn()`) now (`now: true`), or soon (at most once a second) */
  | { type: 'record'; now: boolean }
  | { type: 'keep'; conversation: Conversation }
  | { type: 'forget' }
  | { type: 'log'; level: 'debug' | 'info' | 'warn'; event: string; fields: Record<string, unknown> }
  /** run the messages this turn could not take as the next turn of the same conversation */
  | { type: 'next'; prompt: string; source: 'editor' | 'cli' | 'mcp'; resume?: string; permissionMode?: string }
  /** change the running process's permission mode (Claude Code's `set_permission_mode` control request) */
  | { type: 'setMode'; mode: string }
  /** the turn is over: release what it held */
  | { type: 'ended' };

export type AgentSessionInput =
  | { type: 'start'; now: number }
  /** the attempt asked for by `launch` is running (and, with `stdin`, has its request) */
  | { type: 'launched'; now: number }
  | { type: 'line'; line: string; now: number }
  | { type: 'event'; event: AgentEvent; now: number }
  /** the person sends a message into the turn; `live` says whether an attempt is running to take it */
  | { type: 'interject'; text: string; live: boolean; now: number }
  | { type: 'delivery'; ref: number; ok: boolean; now: number }
  | { type: 'stop'; now: number }
  /** the person (or a host) answers a request the agent made */
  | { type: 'respond'; requestId: string; decision: AgentDecision; now: number }
  | { type: 'timer'; name: AgentTimer; now: number }
  /**
   * The attempt ended. `ok` it ended well; `stderr` what it printed (or why it could not run); `code`
   * its exit status when known; `runs` the project's `.runs.json` read now (null when absent);
   * `fatal` it never started, so nothing is retried.
   */
  | { type: 'exit'; ok: boolean; stderr: string; code?: number | null; runs: unknown; fatal?: boolean; now: number };

interface Interjection {
  text: string;
  entry: TranscriptEntry & { delivery: InterjectionState };
}

/** A running turn's state machine. Feed it inputs; carry out the effects it returns, in order. */
export class AgentSession {
  readonly turn: Turn;
  private stopped = false;
  private finished = false;
  private mode: AgentLaunchMode = 'stream';
  private resumeId: string | undefined;
  private live = false;
  private closing = false;
  private session = '';
  /** this attempt's process was already moved off a mode it could not have */
  private modeSet = false;
  /** the record already says so */
  private fellBack = false;
  private final = '';
  private failure = '';
  private stream = '';
  private pending = new Set<AgentTimer>();
  private interjections: Interjection[] = [];
  /** a message offered to the attempt and not yet answered by its `delivery` */
  private offered: { ref: number; text: string; now: number } | null = null;
  private toolUses = new Map<string, { name: string; command?: string }>();
  /** messages sent into the turn so far, failed ones too (numbers their rows) */
  private said = 0;
  private steps = 0;
  /** requests waiting for an answer, by id */
  private asks = new Map<string, AgentRequest>();
  /** tools the person let run for the rest of this request */
  private allowedTools = new Set<string>();
  private checkFailure: string | undefined;
  private lastCheck: Verification | null = null;
  private out: AgentSessionEffect[] = [];

  constructor(private cfg: AgentSessionConfig) {
    this.resumeId = cfg.resume;
    const entries = [promptEntry(cfg.id, cfg.prompt, cfg.startedAt)];
    if (!cfg.resume) entries.unshift(newConversationEntry(cfg.startedAt));
    this.turn = { id: cfg.id, agent: 'claude', prompt: cfg.prompt, source: cfg.source, state: 'running', continued: !!cfg.resume, startedAt: cfg.startedAt, entries, files: [] };
  }

  /** Whether the person stopped the turn. */
  get isStopped(): boolean {
    return this.stopped;
  }

  /** Whether a request the agent made still waits for an answer. */
  isPending(requestId: string): boolean {
    return this.asks.has(requestId);
  }

  /** What became of the message sent with the `ref`-th `interject` (0-based), once its input is handled. */
  interjectionState(ref: number): InterjectionState | null {
    return this.interjections[ref]?.entry.delivery ?? null;
  }

  /** How many messages were sent into the turn so far (the `ref` the next one gets). */
  get interjectionCount(): number {
    return this.interjections.length + (this.offered ? 1 : 0);
  }

  step(input: AgentSessionInput): AgentSessionEffect[] {
    this.out = [];
    if (!this.finished) this.handle(input);
    return this.out;
  }

  // ------------------------------------------------------------------------------------------------

  private emit(e: AgentSessionEffect): void {
    this.out.push(e);
  }
  private publish(fields: Omit<DelegateServerEvent, 'type' | 'id' | 'state'> & { state?: DelegateServerEvent['state'] }): void {
    this.emit({ type: 'publish', event: { type: 'delegate', id: this.cfg.id, state: 'progress', ...fields } });
  }
  /** Add a row to the record and tell the editor. */
  private append(entry: TranscriptEntry): void {
    this.turn.entries.push(entry);
    this.touch();
    this.publish({ entry: { ...entry } });
  }
  private touch(): void {
    this.emit({ type: 'record', now: false });
  }
  private setTimer(name: AgentTimer, ms: number): void {
    this.pending.add(name);
    this.emit({ type: 'timer', name, ms });
  }
  private cancel(name: AgentTimer): void {
    if (!this.pending.delete(name)) return;
    this.emit({ type: 'cancel', name });
  }
  private open(): Interjection[] {
    return this.interjections.filter((it) => it.entry.delivery === 'sent' || it.entry.delivery === 'queued');
  }
  private mark(it: Interjection, state: InterjectionState): void {
    it.entry.delivery = state;
    this.touch();
    this.publish({ entry: { ...it.entry } });
  }
  private add(text: string, state: InterjectionState, now: number, keep: boolean): void {
    const entry = interjectionEntry(this.cfg.id, this.said++, text, state, now) as Interjection['entry'];
    if (keep) this.interjections.push({ text, entry });
    this.append(entry);
  }

  private handle(input: AgentSessionInput): void {
    switch (input.type) {
      case 'start': {
        const { cfg } = this;
        this.emit({ type: 'publish', event: { type: 'delegate', id: cfg.id, state: 'start', text: cfg.prompt, at: input.now, source: cfg.source, ...(cfg.resume ? { continued: true } : {}) } });
        for (const entry of this.turn.entries) this.publish({ entry: { ...entry } });
        this.emit({ type: 'record', now: true });
        this.emit({ type: 'log', level: 'info', event: 'delegate.start', fields: { continued: !!cfg.resume } });
        this.launch(cfg.resume, 'stream');
        return;
      }
      case 'launched': {
        this.live = true;
        this.modeSet = false;
        // a message that came in while the previous attempt was ending goes into this one too
        if (this.mode === 'stream' || this.cfg.driver === 'runner') {
          this.interjections.forEach((it, ref) => {
            if (it.entry.delivery === 'queued') this.emit({ type: 'send', ref, text: interjectNote(it.text) });
          });
        }
        if (this.stopped) this.emit({ type: 'halt' });
        return;
      }
      case 'delivery':
        return this.delivery(input.ref, input.ok, input.now);
      case 'interject':
        return this.interject(input.text, input.live, input.now);
      case 'stop':
        this.stopped = true;
        this.refuseAll('The person stopped the run.', input.now, true);
        if (this.live) this.emit({ type: 'halt' });
        return;
      case 'respond': {
        const req = this.asks.get(input.requestId);
        if (req) this.decide(req, { ...input.decision, by: input.decision.by ?? 'person' }, input.now, true);
        return;
      }
      case 'timer':
        return this.timer(input.name, input.now);
      case 'line':
        for (const event of decodeAgentLine(input.line)) this.event(event, input.now);
        return;
      case 'event':
        return this.event(input.event, input.now);
      case 'exit':
        return this.exit(input);
    }
  }

  private launch(resume: string | undefined, mode: AgentLaunchMode): void {
    this.resumeId = resume;
    this.mode = mode;
    this.session = '';
    this.final = '';
    this.failure = '';
    this.stream = '';
    this.closing = false;
    this.emit({ type: 'launch', ...(resume ? { resume } : {}), mode });
  }

  private interject(text: string, live: boolean, now: number): void {
    // no attempt that takes input (between attempts, or a one-shot run): keep it for the next turn, and say so
    if (!live || !this.live || (this.cfg.driver === 'stdin' && this.mode === 'oneshot')) return this.add(text, 'queued', now, true);
    this.offered = { ref: this.interjections.length, text, now };
    this.emit({ type: 'send', ref: this.offered.ref, text: interjectNote(text) });
  }

  private delivery(ref: number, ok: boolean, now: number): void {
    if (this.offered && this.offered.ref === ref) {
      const { text } = this.offered;
      this.offered = null;
      if (!ok) {
        // a process that cannot take it now: a dying `claude` lost it, a runner's turn keeps it for the next
        if (this.cfg.driver === 'stdin') return this.add(text, 'failed', now, false);
        return this.add(text, 'queued', now, true);
      }
      this.add(text, 'sent', now, true);
      // a message arriving while the turn was about to end keeps the process open for its next turn
      this.closing = false;
      this.cancel('close');
      return;
    }
    const it = this.interjections[ref];
    if (ok && it && it.entry.delivery === 'queued') this.mark(it, 'sent');
  }

  private timer(name: AgentTimer, now: number): void {
    this.pending.delete(name);
    if (name === 'stream') {
      if (this.stream) this.publish({ stream: this.stream });
    } else if (name === 'echo') {
      // a CLI that does not echo still took the message (it would not finish while holding it)
      for (const it of this.interjections) if (it.entry.delivery === 'sent') this.mark(it, 'read');
      this.scheduleClose();
    } else if (name === 'close') {
      this.closing = true;
      this.emit({ type: 'endInput' });
    } else if (name === 'approval') {
      this.refuseAll('No one answered in time.', now, true);
    }
  }

  private scheduleClose(): void {
    if (this.cfg.driver !== 'stdin' || this.mode !== 'stream' || this.closing || this.open().length) return;
    this.cancel('close');
    this.setTimer('close', 400);
  }

  private endStream(): void {
    this.cancel('stream');
    if (this.stream) {
      this.stream = '';
      this.publish({ stream: '' });
    }
  }

  /** Answer a request: record it, tell the editor and, when the agent still runs, the agent. */
  private decide(req: AgentRequest, d: AgentDecision, now: number, tell: boolean): void {
    this.asks.delete(req.id);
    if (d.allow && d.scope === 'run' && req.tool) this.allowedTools.add(req.tool);
    this.append(decisionEntry(req, { id: req.id, ...d }, now));
    if (tell) this.emit({ type: 'respond', requestId: req.id, decision: d, ...(req.input !== undefined ? { input: req.input } : {}) });
    if (!this.asks.size) this.cancel('approval');
  }

  private refuseAll(message: string, now: number, tell: boolean): void {
    for (const req of [...this.asks.values()]) this.decide(req, { allow: false, message, by: 'auto' }, now, tell);
  }

  private request(req: AgentRequest, now: number): void {
    // what Claude Code asks about follows the run's permission mode (.design/agent-scope.md): no rule of ours comes first
    if (req.tool && this.allowedTools.has(req.tool)) {
      this.append(requestEntry(req, now));
      return this.decide(req, { allow: true, scope: 'run', by: 'auto' }, now, true);
    }
    // no one can answer here: refused at once, as the agent was refused before it could ask
    if ((this.cfg.approvals ?? approvalsFor(this.cfg.source)) !== 'ask') {
      this.append(requestEntry(req, now));
      return this.decide(req, { allow: false, message: 'Not allowed in this run.', by: 'auto' }, now, true);
    }
    this.asks.set(req.id, req);
    this.append(requestEntry(req, now));
    this.cancel('approval');
    this.setTimer('approval', APPROVAL_WAIT_MS);
  }

  private event(e: AgentEvent, now: number): void {
    const { turn } = this;
    switch (e.type) {
      case 'request':
        return this.request(e.request, now);
      case 'init': {
        // Claude Code starts an auto mode the model cannot have in default, without a word: move it on as Tingly Box does
        const asked = this.cfg.permissionMode;
        const fallback = asked ? AGENT_PERMISSION_FALLBACK[asked as AgentPermissionMode] : undefined;
        if (!fallback || e.permissionMode !== 'default' || this.modeSet) return;
        this.modeSet = true;
        this.emit({ type: 'setMode', mode: fallback });
        if (this.fellBack) return;
        this.fellBack = true;
        this.append({ kind: MODE_FALLBACK_KIND, content: '', payload: { asked, mode: fallback }, timestamp: iso(now) });
        this.emit({ type: 'log', level: 'info', event: 'delegate.modeFallback', fields: { asked, mode: fallback } });
        return;
      }
      case 'session':
        // kept as soon as it is known: even a stopped or failed run leaves a conversation the next request can continue
        if (this.session) return;
        this.session = e.id;
        this.emit({ type: 'keep', conversation: { session: e.id, prompt: this.cfg.prompt, at: now } });
        this.publish({ session: e.id });
        return;
      case 'echo':
        // the CLI echoes a message once it has taken it up: the person's message was read
        for (const it of this.interjections) if (it.entry.delivery === 'sent' && e.text.includes(it.text)) this.mark(it, 'read');
        return;
      case 'toolResult': {
        // what came back joins the call in the record, and a check's answer is the run's evidence
        const use = this.toolUses.get(e.id);
        if (use) this.append(toolResultEntry(e.id, e.text || (e.error ? 'failed' : ''), e.error, now));
        if (e.error) {
          if (isCheck(use?.command)) this.checkFailure = e.text.slice(0, 300) || 'failed';
        } else if (use?.name === 'Bash' && isCheck(use.command)) {
          const found = parseCheck(e.text);
          if (found) this.lastCheck = found;
        }
        return;
      }
      case 'streamStart':
        this.stream = e.text;
        return;
      case 'streamDelta':
        this.stream += e.text;
        if (!this.pending.has('stream')) this.setTimer('stream', 90);
        return;
      case 'blockEnd':
        this.endStream();
        return;
      case 'say':
        this.append(sayEntry(e.text, now));
        return;
      case 'thinking':
        this.append(thinkingEntry(e.text, now));
        return;
      case 'tool': {
        this.steps++;
        const id = e.id || `${this.cfg.id}:call:${this.steps}`;
        this.toolUses.set(id, { name: e.name, command: typeof e.input.command === 'string' ? e.input.command : undefined });
        this.emit({ type: 'log', level: 'debug', event: 'delegate.step', fields: { tool: e.name, n: this.steps } });
        const step = describeTool(e.name, e.input, this.cfg.root, this.cfg.dir);
        if (step.changed && !turn.files.includes(step.changed)) turn.files.push(step.changed);
        this.append(toolUseEntry(id, e.name, e.input, step, now, this.cfg.root, this.cfg.dir));
        return;
      }
      case 'result':
        if (e.text) this.final = this.final ? `${this.final}\n\n${e.text}` : e.text;
        if (e.error) this.failure += e.text;
        if (this.cfg.driver === 'runner') {
          // the turn is over: a message it holds was taken up, echoed or not
          for (const it of this.interjections) if (it.entry.delivery === 'sent') this.mark(it, 'read');
        } else if (this.mode === 'stream') {
          if (!this.open().length) this.scheduleClose();
          else {
            this.cancel('echo');
            this.setTimer('echo', 3000);
          }
        }
        return;
    }
  }

  private exit(input: Extract<AgentSessionInput, { type: 'exit' }>): void {
    const now = input.now;
    this.live = false;
    for (const t of ['close', 'echo', 'stream'] as const) this.cancel(t);
    // the attempt is gone: what it asked can no longer be answered
    this.refuseAll('The run ended before an answer.', now, false);
    if (input.fatal) return this.finish(false, input.stderr, input.runs, now);
    const { cfg } = this;
    const runner = cfg.driver === 'runner';
    const why = (runner ? this.failure || input.stderr : input.stderr + this.failure) || this.final || (runner ? '' : `claude exited with ${input.code}`);
    const resuming = !!this.resumeId && !this.session && !this.stopped && (!runner || !input.ok) && resumeLost(why);
    const fallback = !runner && this.mode === 'stream' && !this.session && !this.stopped && /--input-format|input format|stream-json/i.test(why);
    if (resuming || fallback) {
      // this attempt is replaced: what came in meanwhile waits for the next one instead of failing
      for (const it of this.open().filter((x) => x.entry.delivery === 'sent')) this.mark(it, 'queued');
      if (resuming) {
        this.emit({ type: 'log', level: 'warn', event: 'delegate.resumeLost', fields: {} });
        this.emit({ type: 'forget' });
        this.turn.continued = false;
        // the turn begins a new conversation after all: its record opens with the divider
        if (this.turn.entries[0]?.kind !== 'command') {
          const divider = newConversationEntry(now);
          this.turn.entries.unshift(divider);
          this.touch();
          this.publish({ continued: false, entry: divider, prepend: true });
        } else this.publish({ continued: false });
        return this.launch(undefined, this.mode);
      }
      this.emit({ type: 'log', level: 'warn', event: 'delegate.streamUnsupported', fields: {} });
      return this.launch(this.resumeId, 'oneshot');
    }
    // messages written but never echoed did not reach the agent
    for (const it of this.open().filter((x) => x.entry.delivery === 'sent')) this.mark(it, 'failed');
    const queued = this.open().filter((x) => x.entry.delivery === 'queued');
    if (input.ok) {
      const session = this.session;
      if (session) this.emit({ type: 'keep', conversation: { session, prompt: cfg.prompt, at: now } });
      // a turn that could not take a message mid-run: the queued ones are the next turn
      if (queued.length && !this.stopped) for (const it of queued) this.mark(it, 'read');
      this.finish(true, this.final || 'Done.', input.runs, now);
      if (queued.length && !this.stopped) this.emit({ type: 'next', prompt: queued.map((it) => it.text).join('\n\n'), source: cfg.source, ...(session ? { resume: session } : {}), ...(cfg.permissionMode ? { permissionMode: cfg.permissionMode } : {}) });
      return;
    }
    this.finish(false, why.slice(0, 800), input.runs, now);
  }

  /** What a run can say about checking itself: a fresh report, the last successful check, or nothing. */
  private verification(ok: boolean, text: string, report: unknown): Verification {
    if (this.checkFailure) return { state: 'failed', reason: this.checkFailure };
    if (report && runsSince(report, this.cfg.startedAt)) {
      const counted = countRuns(report);
      if (counted) {
        const at = typeof (report as { at?: unknown }).at === 'string' ? String((report as { at: string }).at) : undefined;
        return counted.errors ? { state: 'failed', ...counted, ...(at ? { at } : {}), reason: `${counted.errors} error(s) in the report` } : { state: 'verified', ...counted, ...(at ? { at } : {}) };
      }
    }
    if (this.lastCheck) return this.lastCheck;
    if (this.stopped) return { state: 'unverified', reason: 'stopped' };
    return { state: 'unverified', ...(ok ? {} : { reason: text.trim().slice(0, 200) || 'the run ended with an error' }) };
  }

  private finish(ok: boolean, text: string, runs: unknown, now: number): void {
    this.finished = true;
    for (const t of ['close', 'echo', 'stream', 'approval'] as const) this.cancel(t);
    const state = this.stopped ? 'stopped' : ok ? 'done' : 'error';
    const verification = this.verification(ok, text, runs);
    const fields = { outcome: state, ms: now - this.cfg.startedAt, steps: this.steps, verification: verification.state };
    this.emit(state === 'error' ? { type: 'log', level: 'warn', event: 'delegate.finish', fields: { ...fields, error: text.slice(0, 300) } } : { type: 'log', level: 'info', event: 'delegate.finish', fields });
    const { turn } = this;
    turn.verification = verification;
    turn.state = state;
    turn.endedAt = now;
    if (!this.stopped && text) turn.answer = text;
    // the answer closes the record, unless it is the reply the agent just wrote
    if (state === 'done' && text && !repeatsLastSay(turn.entries, text)) {
      const answer = answerEntry(this.cfg.id, text, now);
      turn.entries.push(answer);
      this.publish({ entry: { ...answer } });
    }
    this.emit({ type: 'record', now: true });
    this.emit({ type: 'publish', event: { type: 'delegate', id: this.cfg.id, state, ...(this.stopped ? {} : { text }), stream: '', verification } });
    this.emit({ type: 'ended' });
  }
}
