/**
 * One agent turn as the editor sees it (.design/agent-host-integration.md): what the agent says is
 * decoded into neutral events, and a session turns those events, and what the person does (a message
 * sent into the turn, Stop), into the turn's record, the editor's events and what the backend should
 * do next. It does no I/O and reads no clock: every input carries `now`, and every effect is an order
 * the backend's thin shell carries out (start or end the agent, write a file, publish, set a timer).
 * The only copy: the Node server runs it directly, the Go backend through Goja.
 */
import { describeTool, type AgentStep } from './activity';
import { resumeLost, type Conversation } from './conversation';
import { decodeClaude, isCheck, parseCheck, type AgentEvent } from './agentDecode';
import { countRuns, runsSince, type Verification } from './runs';
import type { InterjectionState, Turn, TurnEntry } from './transcript';
import { interjectNote } from './agentBrief';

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
}

export type DelegateServerEvent = {
  type: 'delegate';
  id: string;
  state: 'start' | 'progress' | 'done' | 'error' | 'stopped';
  text?: string;
  step?: AgentStep;
  at?: number;
  session?: string;
  continued?: boolean;
  source?: 'editor' | 'cli' | 'mcp';
  interjection?: { text: string; state: InterjectionState; at: number };
  stream?: string;
  toolError?: { tool: string; message: string };
  verification?: Verification;
};

export type AgentTimer = 'stream' | 'echo' | 'close';
export type AgentLaunchMode = 'stream' | 'oneshot';

/** What the shell does for the session, in order. */
export type AgentSessionEffect =
  /** start an attempt of the turn (a retry starts another) */
  | { type: 'launch'; resume?: string; mode: AgentLaunchMode }
  /** write a message into the attempt in flight, then report with a `delivery` input */
  | { type: 'send'; ref: number; text: string }
  /** end the attempt in flight */
  | { type: 'halt' }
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
  | { type: 'next'; prompt: string; source: 'editor' | 'cli' | 'mcp'; resume?: string }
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
  | { type: 'timer'; name: AgentTimer; now: number }
  /**
   * The attempt ended. `ok` it ended well; `stderr` what it printed (or why it could not run); `code`
   * its exit status when known; `runs` the project's `.runs.json` read now (null when absent);
   * `fatal` it never started, so nothing is retried.
   */
  | { type: 'exit'; ok: boolean; stderr: string; code?: number | null; runs: unknown; fatal?: boolean; now: number };

interface Interjection {
  text: string;
  entry: Extract<TurnEntry, { interject: string }>;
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
  private final = '';
  private failure = '';
  private stream = '';
  private pending = new Set<AgentTimer>();
  private interjections: Interjection[] = [];
  /** a message offered to the attempt and not yet answered by its `delivery` */
  private offered: { ref: number; text: string; now: number } | null = null;
  private toolUses = new Map<string, { name: string; command?: string }>();
  private steps = 0;
  private checkFailure: string | undefined;
  private lastCheck: Verification | null = null;
  private out: AgentSessionEffect[] = [];

  constructor(private cfg: AgentSessionConfig) {
    this.resumeId = cfg.resume;
    this.turn = { id: cfg.id, agent: 'claude', prompt: cfg.prompt, source: cfg.source, state: 'running', continued: !!cfg.resume, startedAt: cfg.startedAt, steps: [], files: [] };
  }

  /** Whether the person stopped the turn. */
  get isStopped(): boolean {
    return this.stopped;
  }

  /** What became of the message sent with the `ref`-th `interject` (0-based), once its input is handled. */
  interjectionState(ref: number): InterjectionState | null {
    return this.interjections[ref]?.entry.state ?? null;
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
    return this.interjections.filter((it) => it.entry.state === 'sent' || it.entry.state === 'queued');
  }
  private mark(it: Interjection, state: InterjectionState, now: number): void {
    it.entry.state = state;
    this.touch();
    this.publish({ interjection: { text: it.text, state, at: now } });
  }
  private add(text: string, state: InterjectionState, now: number, keep: boolean): void {
    const entry = { interject: text, state, at: now };
    this.turn.steps.push(entry);
    if (keep) this.interjections.push({ text, entry });
    this.touch();
    this.publish({ interjection: { text, state, at: now } });
  }

  private handle(input: AgentSessionInput): void {
    switch (input.type) {
      case 'start': {
        const { cfg } = this;
        this.emit({ type: 'publish', event: { type: 'delegate', id: cfg.id, state: 'start', text: cfg.prompt, at: input.now, source: cfg.source, ...(cfg.resume ? { continued: true } : {}) } });
        this.emit({ type: 'record', now: true });
        this.emit({ type: 'log', level: 'info', event: 'delegate.start', fields: { continued: !!cfg.resume } });
        this.launch(cfg.resume, 'stream');
        return;
      }
      case 'launched': {
        this.live = true;
        // a message that came in while the previous attempt was ending goes into this one too
        if (this.mode === 'stream' || this.cfg.driver === 'runner') {
          this.interjections.forEach((it, ref) => {
            if (it.entry.state === 'queued') this.emit({ type: 'send', ref, text: interjectNote(it.text) });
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
        if (this.live) this.emit({ type: 'halt' });
        return;
      case 'timer':
        return this.timer(input.name, input.now);
      case 'line':
        for (const event of decodeClaude(input.line)) this.event(event, input.now);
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
    if (ok && it && it.entry.state === 'queued') this.mark(it, 'sent', now);
  }

  private timer(name: AgentTimer, now: number): void {
    this.pending.delete(name);
    if (name === 'stream') {
      if (this.stream) this.publish({ stream: this.stream });
    } else if (name === 'echo') {
      // a CLI that does not echo still took the message (it would not finish while holding it)
      for (const it of this.interjections) if (it.entry.state === 'sent') this.mark(it, 'read', now);
      this.scheduleClose();
    } else if (name === 'close') {
      this.closing = true;
      this.emit({ type: 'endInput' });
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

  private event(e: AgentEvent, now: number): void {
    const { turn } = this;
    switch (e.type) {
      case 'session':
        // kept as soon as it is known: even a stopped or failed run leaves a conversation the next request can continue
        if (this.session) return;
        this.session = e.id;
        this.emit({ type: 'keep', conversation: { session: e.id, prompt: this.cfg.prompt, at: now } });
        this.publish({ session: e.id });
        return;
      case 'echo':
        // the CLI echoes a message once it has taken it up: the person's message was read
        for (const it of this.interjections) if (it.entry.state === 'sent' && e.text.includes(it.text)) this.mark(it, 'read', now);
        return;
      case 'toolResult': {
        // a failure is shown as its own line, and a check's answer is the run's evidence
        const use = this.toolUses.get(e.id);
        if (e.error) {
          const tool = use?.name ?? 'tool';
          const message = e.text.slice(0, 300) || 'failed';
          turn.steps.push({ toolError: { tool, message }, at: now });
          this.touch();
          this.publish({ toolError: { tool, message } });
          if (isCheck(use?.command)) this.checkFailure = message;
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
      case 'say': {
        const text = e.text.slice(0, 300);
        turn.steps.push({ say: text, at: now });
        this.touch();
        this.publish({ text });
        return;
      }
      case 'tool': {
        this.steps++;
        if (e.id) this.toolUses.set(e.id, { name: e.name, command: typeof e.input.command === 'string' ? e.input.command : undefined });
        this.emit({ type: 'log', level: 'debug', event: 'delegate.step', fields: { tool: e.name, n: this.steps } });
        const step = describeTool(e.name, e.input, this.cfg.root, this.cfg.dir);
        turn.steps.push({ step, at: now });
        if (step.changed && !turn.files.includes(step.changed)) turn.files.push(step.changed);
        this.touch();
        this.publish({ step });
        return;
      }
      case 'result':
        if (e.text) this.final = this.final ? `${this.final}\n\n${e.text}` : e.text;
        if (e.error) this.failure += e.text;
        if (this.cfg.driver === 'runner') {
          // the turn is over: a message it holds was taken up, echoed or not
          for (const it of this.interjections) if (it.entry.state === 'sent') this.mark(it, 'read', now);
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
    if (input.fatal) return this.finish(false, input.stderr, input.runs, now);
    const { cfg } = this;
    const runner = cfg.driver === 'runner';
    const why = (runner ? this.failure || input.stderr : input.stderr + this.failure) || this.final || (runner ? '' : `claude exited with ${input.code}`);
    const resuming = !!this.resumeId && !this.session && !this.stopped && (!runner || !input.ok) && resumeLost(why);
    const fallback = !runner && this.mode === 'stream' && !this.session && !this.stopped && /--input-format|input format|stream-json/i.test(why);
    if (resuming || fallback) {
      // this attempt is replaced: what came in meanwhile waits for the next one instead of failing
      for (const it of this.open().filter((x) => x.entry.state === 'sent')) this.mark(it, 'queued', now);
      if (resuming) {
        this.emit({ type: 'log', level: 'warn', event: 'delegate.resumeLost', fields: {} });
        this.emit({ type: 'forget' });
        this.turn.continued = false;
        this.publish({ continued: false });
        return this.launch(undefined, this.mode);
      }
      this.emit({ type: 'log', level: 'warn', event: 'delegate.streamUnsupported', fields: {} });
      return this.launch(this.resumeId, 'oneshot');
    }
    // messages written but never echoed did not reach the agent
    for (const it of this.open().filter((x) => x.entry.state === 'sent')) this.mark(it, 'failed', now);
    const queued = this.open().filter((x) => x.entry.state === 'queued');
    if (input.ok) {
      const session = this.session;
      if (session) this.emit({ type: 'keep', conversation: { session, prompt: cfg.prompt, at: now } });
      // a turn that could not take a message mid-run: the queued ones are the next turn
      if (queued.length && !this.stopped) for (const it of queued) this.mark(it, 'read', now);
      this.finish(true, this.final || 'Done.', input.runs, now);
      if (queued.length && !this.stopped) this.emit({ type: 'next', prompt: queued.map((it) => it.text).join('\n\n'), source: cfg.source, ...(session ? { resume: session } : {}) });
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
    for (const t of ['close', 'echo', 'stream'] as const) this.cancel(t);
    const state = this.stopped ? 'stopped' : ok ? 'done' : 'error';
    const verification = this.verification(ok, text, runs);
    const fields = { outcome: state, ms: now - this.cfg.startedAt, steps: this.steps, verification: verification.state };
    this.emit(state === 'error' ? { type: 'log', level: 'warn', event: 'delegate.finish', fields: { ...fields, error: text.slice(0, 300) } } : { type: 'log', level: 'info', event: 'delegate.finish', fields });
    const { turn } = this;
    turn.verification = verification;
    turn.state = state;
    turn.endedAt = now;
    if (!this.stopped && text) turn.answer = text;
    this.emit({ type: 'record', now: true });
    this.emit({ type: 'publish', event: { type: 'delegate', id: this.cfg.id, state, ...(this.stopped ? {} : { text }), stream: '', verification } });
    this.emit({ type: 'ended' });
  }
}
