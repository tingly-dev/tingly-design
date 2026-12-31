package design

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/dop251/goja"
)

// AgentRunner runs Claude Code for the host. Set Options.Agent to serve the
// editor's built-in agent (delegate, transcript, conversation) over this
// handler; nil leaves the agent off. The runner only executes: the prompts,
// the session file, the transcript and the editor's events are the handler's.
type AgentRunner interface {
	// Start begins one turn. ctx ends when the handler closes.
	Start(ctx context.Context, run AgentRun) (AgentTurn, error)
}

// AgentRun is one Claude Code turn, as `claude -p` would take it.
type AgentRun struct {
	Dir          string // absolute project folder: the working directory
	Prompt       string // the first user message
	SystemPrompt string // --append-system-prompt
	Resume       string // --resume <session> when set; a new session otherwise
	// The file boundary (.design/agent-scope.md). A runner passes every field
	// as given and never widens it: no acceptEdits or bypassPermissions, no
	// bare Read/Edit/Write rule, no tool beyond Tools.
	// SettingSources is --setting-sources and is always "". Pass the flag with
	// the empty value; leaving it out loads the user's, the project's and the
	// local settings files, whose allow rules and hooks widen the boundary.
	// With none loaded the runner passes what it needs from them itself (env,
	// --model, an apiKeyHelper through --settings), never permissions or hooks.
	SettingSources  string
	PermissionMode  string     // --permission-mode: "default", so an edit needs an AllowedTools rule
	Tools           []string   // --tools: the built-in tools that exist in the run
	AllowedTools    []string   // --allowedTools: edit rules for the project folder, exact commands
	DisallowedTools []string   // --disallowedTools: folders that never change
	AddDirs         []string   // --add-dir: the format references the system prompt names (read-only)
	Scope           AgentScope // what the handler refuses before anyone is asked; a runner may check it too
}

// AgentScope is a run's file boundary (core's AgentScope): absolute folders it
// may read, may change, and must never change.
type AgentScope struct {
	Read  []string `json:"read"`
	Write []string `json:"write"`
	Deny  []string `json:"deny,omitempty"`
	Files []string `json:"files,omitempty"` // single files, matched exactly, never their folder
}

// AgentTurn is a running turn. The runner ends it after Claude's final
// `result` message, or on Stop or ctx.
type AgentTurn interface {
	// Messages yields each Claude Code stream-json output line (system,
	// assistant, user, stream_event, result) and is closed when the turn ends.
	Messages() <-chan json.RawMessage
	// Send writes a user message into the running turn (stream-json input).
	// An error means it cannot take one now: the handler keeps the message
	// for the next turn.
	Send(text string) error
	// Stop ends this turn only. Idempotent, and harmless once it has ended.
	Stop()
	// Wait returns after Messages is closed: nil for a turn that ended well,
	// else an error whose text says why (stderr, an exit status).
	Wait() error
}

// AgentTurnRequests is what a turn implements when its agent can stop to ask the
// person (a tool it was not given, a question). Its Messages then carry each
// request as a neutral line, {"td":1,"type":"request","request":{"id","kind":
// "approval"|"ask","tool","input","reason","options","blockedPath","reasonType"}}
// (blockedPath and reasonType: Claude Code's blocked_path and decision_reason_type,
// which let a shell command that names no outside path run; without them a shell
// ask is refused), and the handler answers with Respond. A turn without it never
// asks: what it would ask is refused.
type AgentTurnRequests interface {
	Respond(requestID string, d AgentDecision) error
}

// AgentDecision is the answer to a request (core's AgentDecision).
type AgentDecision struct {
	Allow   bool   `json:"allow"`
	Scope   string `json:"scope,omitempty"`   // "once" or "run": the same tool runs again this request without asking
	Answer  string `json:"answer,omitempty"`  // an ask's answer
	Message string `json:"message,omitempty"` // a refusal's words, told to the agent
	By      string `json:"by,omitempty"`      // "person", "host" or "auto"
}

const agentTimeout = 15 * time.Minute

// agentRun is one request: core's AgentSession (packages/core/src/agentSession.ts, run in a Goja
// VM of its own) decides everything about the turn; this only carries out what it asks for.
type agentRun struct {
	id, project, kind, lang string
	h                       *Handler
	spec                    AgentRun
	mu                      sync.Mutex
	turn                    AgentTurn // the attempt in flight, nil between attempts
	core                    *coreVM
	session                 *goja.Object
	timers                  map[string]*time.Timer
	logTimer                *time.Timer
	ended                   bool
}

type agents struct {
	mu       sync.Mutex
	runs     map[string]*agentRun
	active   map[string]int // project -> runs, kept 1.5 s past their end so their writes are credited
	appended map[string]int // transcript lines since the file was last compacted
	skills   string
	leases   map[string]json.RawMessage // project -> core AgentLeases, a host's agent holding it
	leaseAt  map[string]*time.Timer     // when the project's next lease runs out
	vms      chan *coreVM               // Goja VMs kept for requests (sync.Pool drops its VMs at a GC)
	ctx      context.Context
	cancel   context.CancelFunc
	absRoot  string
}

func newAgents(root string, warm bool) (*agents, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &agents{runs: map[string]*agentRun{}, active: map[string]int{}, appended: map[string]int{}, leases: map[string]json.RawMessage{}, leaseAt: map[string]*time.Timer{}, vms: make(chan *coreVM, 2), ctx: ctx, cancel: cancel, absRoot: abs}
	if warm {
		// a request's prompts and turn run in core (Goja): ready one VM now, so the first request does not wait for it
		go a.putVM(corePool.New().(*coreVM))
	}
	return a, nil
}

func (a *agents) close() {
	a.cancel()
	a.mu.Lock()
	runs := make([]*agentRun, 0, len(a.runs))
	for _, r := range a.runs {
		runs = append(runs, r)
	}
	skills := a.skills
	a.mu.Unlock()
	for _, r := range runs {
		r.stop()
	}
	if skills != "" {
		os.RemoveAll(skills)
	}
}

// vm hands a request a Goja VM with core loaded: a kept one, else a new one.
func (a *agents) vm() *coreVM {
	select {
	case c := <-a.vms:
		return c
	default:
		return corePool.New().(*coreVM)
	}
}

// putVM keeps a VM for the next request, or lets it go when enough are kept.
func (a *agents) putVM(c *coreVM) {
	select {
	case a.vms <- c:
	default:
	}
}

// busy says whether a run on the project, or a host's agent holding it, may still write (watcher credit, trash).
func (h *Handler) agentBusy(name string) bool {
	h.agents.mu.Lock()
	defer h.agents.mu.Unlock()
	return h.agents.active[name] > 0
}

func (h *Handler) registerAgent(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects/{p}/delegate", h.delegate)
	mux.HandleFunc("DELETE /api/projects/{p}/delegate/{id}", h.stopDelegate)
	mux.HandleFunc("POST /api/projects/{p}/delegate/{id}/message", h.delegateMessage)
	mux.HandleFunc("POST /api/projects/{p}/delegate/{id}/respond", h.delegateRespond)
	mux.HandleFunc("GET /api/projects/{p}/transcript", h.transcript)
	mux.HandleFunc("GET /api/projects/{p}/conversation", h.conversation)
	mux.HandleFunc("DELETE /api/projects/{p}/conversation", h.conversation)
	// The agent reads the editor makes beside a request. Go has no image
	// generation: it says so instead of failing.
	mux.HandleFunc("GET /api/projects/{p}/image-gen", h.agentRead(object{"configured": false, "global": false, "project": false, "on": false}))
	// the other work a run may read (references.go)
	mux.HandleFunc("GET /api/projects/{p}/references", h.getReferences)
	mux.HandleFunc("PUT /api/projects/{p}/references", h.putReferences)
}

func (h *Handler) agentRead(v any) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		dir, _, err := h.openProject(r.PathValue("p"))
		if err != nil {
			fail(w, 404, "notFound")
			return
		}
		h.releaseProject(dir)
		reply(w, 200, v)
	}
}

var attachedName = regexp.MustCompile(`^uploads/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}$`)

func agentLanguage(r *http.Request) string {
	for _, tag := range strings.Split(r.Header.Get("Accept-Language"), ",") {
		tag = strings.ToLower(strings.TrimSpace(strings.Split(tag, ";")[0]))
		if strings.HasPrefix(tag, "zh") {
			return "zh"
		}
		if strings.HasPrefix(tag, "en") {
			return "en"
		}
	}
	return "en"
}

func (h *Handler) delegate(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	var req delegateRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if dec.Decode(&req) != nil {
		fail(w, 400, "badRequest")
		return
	}
	if strings.TrimSpace(req.Prompt) == "" {
		fail(w, 400, "promptMissing")
		return
	}
	if len(req.Attachments) > 6 {
		fail(w, 400, "badRequest")
		return
	}
	for _, a := range req.Attachments {
		if a.Name == "" || !attachedName.MatchString(a.Path) || strings.Contains(a.Path, "..") {
			fail(w, 400, "badRequest")
			return
		}
	}
	h.pending.sent(name, attachmentPaths(req.Attachments))
	dir, _, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	// a host's agent holds the project (a lease): the built-in one waits for it
	if h.leaseHeld(name) {
		h.releaseProject(dir)
		fail(w, 409, "agentHeld")
		return
	}
	kind := projectKind(dir)
	kept, _ := dir.ReadFile(conversationFile)
	h.releaseProject(dir)
	skills, err := h.agentSkills()
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	lang := agentLanguage(r)
	abs := h.projectPath(h.agents.absRoot, name)
	source := req.Source
	if source != "cli" && source != "mcp" {
		source = "editor"
	}
	id := randomID()
	// one VM for the whole request: the brief, the session it continues and the turn's session
	run := &agentRun{id: id, project: name, kind: kind, lang: lang, h: h, timers: map[string]*time.Timer{}, core: h.agents.vm()}
	// the words and tools of the run: core's agentBrief, the copy the Node server uses
	var brief AgentBrief
	var resume string
	start := now()
	refs := h.refDirs(name)
	if run.json("agentBrief", h.briefInput(kind, name, abs, lang, req.AgentAsk, skills, refs), &brief) != nil ||
		run.json("sessionFor", object{"req": req, "kept": string(kept)}, &resume) != nil ||
		run.open(object{"id": id, "prompt": req.Prompt, "source": source, "resume": resume, "startedAt": start, "root": abs, "dir": abs, "driver": "runner", "scope": brief.Scope}) != nil {
		h.agents.putVM(run.core)
		fail(w, 500, "writeFailed")
		return
	}
	run.spec = AgentRun{Dir: abs, Prompt: brief.Prompt, SystemPrompt: brief.SystemPrompt, SettingSources: brief.SettingSources, PermissionMode: brief.PermissionMode, Tools: brief.Tools,
		AllowedTools: brief.AllowedTools, DisallowedTools: brief.DisallowedTools, AddDirs: addDirs(skills, refs), Scope: brief.Scope}
	h.agents.mu.Lock()
	h.agents.runs[id] = run
	h.agents.active[name]++
	h.agents.mu.Unlock()
	run.mu.Lock()
	run.step(object{"type": "start"}, start)
	run.mu.Unlock()
	reply(w, 200, object{"id": id})
}

func (h *Handler) agentSkills() (string, error) {
	h.agents.mu.Lock()
	defer h.agents.mu.Unlock()
	if h.agents.skills == "" {
		dir, err := writeSkills()
		if err != nil {
			return "", err
		}
		h.agents.skills = dir
	}
	return h.agents.skills, nil
}

func randomID() string {
	b := make([]byte, 4)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// publishAgent sends an event to the project's open editors.
func (h *Handler) publishAgent(name string, event object) {
	value, ok := h.sessions.Load(name)
	if !ok {
		return
	}
	state := value.(*session)
	state.mu.Lock()
	state.publish(event)
	state.mu.Unlock()
}

// withProject runs fn on the project's folder, if it is still there.
func (h *Handler) withProject(name string, fn func(dir *os.Root)) {
	select {
	case <-h.done:
		return
	default:
	}
	h.lifecycle.RLock()
	defer h.lifecycle.RUnlock()
	dir, err := project(h.root, name)
	if err != nil {
		return
	}
	defer dir.Close()
	fn(dir)
}

// --- the session: core's rules in Goja, I/O here ---

// agentEffect is what the session asks for (AgentSessionEffect in core).
type agentEffect struct {
	Type         string          `json:"type"`
	Resume       string          `json:"resume"`
	Ref          int             `json:"ref"`
	Text         string          `json:"text"`
	Name         string          `json:"name"`
	MS           int             `json:"ms"`
	Event        json.RawMessage `json:"event"` // an object for publish, a name for log
	Now          bool            `json:"now"`
	Conversation json.RawMessage `json:"conversation"`
	Prompt       string          `json:"prompt"`
	Source       string          `json:"source"`
	RequestID    string          `json:"requestId"`
	Decision     json.RawMessage `json:"decision"`
}

// json runs one of core's functions (TD[fn]) in the run's VM and decodes its answer into out.
func (r *agentRun) json(fn string, arg, out any) error {
	v, err := r.call(r.core.td, fn, arg)
	if err != nil {
		return err
	}
	v, err = r.core.stringify(goja.Undefined(), v)
	if err != nil {
		return err
	}
	return json.Unmarshal([]byte(v.String()), out)
}

// open makes the run's session in its VM, kept there for the whole turn.
func (r *agentRun) open(cfg object) error {
	v, err := r.call(r.core.td, "agentSession", cfg)
	if err != nil {
		return err
	}
	r.session = v.ToObject(r.core.vm)
	return nil
}

// call runs fn on obj with arg (JSON-able), within the core budget.
func (r *agentRun) call(obj *goja.Object, fn string, arg any) (goja.Value, error) {
	c := r.core
	f, ok := goja.AssertFunction(obj.Get(fn))
	if !ok {
		return nil, errors.New("no session function " + fn)
	}
	data, err := json.Marshal(arg)
	if err != nil {
		return nil, err
	}
	timer := time.AfterFunc(coreBudget, func() { c.vm.Interrupt("deadline") })
	defer func() { timer.Stop(); c.vm.ClearInterrupt() }()
	in, err := c.parse(goja.Undefined(), c.vm.ToValue(string(data)))
	if err != nil {
		return nil, err
	}
	return f(obj, in)
}

// step feeds one input to the session and carries out what it asks for. Called with r.mu held.
func (r *agentRun) step(input object, at int64) {
	if r.ended {
		return
	}
	input["now"] = at
	v, err := r.call(r.session, "step", input)
	if err != nil {
		return
	}
	var effects []agentEffect
	if json.Unmarshal([]byte(v.String()), &effects) != nil {
		return
	}
	for _, e := range effects {
		r.apply(e)
	}
}

func (r *agentRun) apply(e agentEffect) {
	h := r.h
	switch e.Type {
	case "launch":
		spec := r.spec
		spec.Resume = e.Resume
		go r.attempt(spec)
	case "send":
		ok := r.turn != nil && r.turn.Send(e.Text) == nil
		r.step(object{"type": "delivery", "ref": e.Ref, "ok": ok}, now())
	case "halt":
		if t := r.turn; t != nil {
			go t.Stop()
		}
	case "respond":
		if t, ok := r.turn.(AgentTurnRequests); ok {
			var d AgentDecision
			json.Unmarshal(e.Decision, &d)
			go t.Respond(e.RequestID, d)
		}
	case "endInput":
		// a runner ends its turn itself after the final result
	case "timer":
		if old := r.timers[e.Name]; old != nil {
			old.Stop()
		}
		name := e.Name
		var tm *time.Timer
		tm = time.AfterFunc(time.Duration(e.MS)*time.Millisecond, func() {
			r.mu.Lock()
			defer r.mu.Unlock()
			if r.timers[name] == tm {
				delete(r.timers, name)
				r.step(object{"type": "timer", "name": name}, now())
			}
		})
		r.timers[name] = tm
	case "cancel":
		if old := r.timers[e.Name]; old != nil {
			old.Stop()
			delete(r.timers, e.Name)
		}
	case "publish":
		var event object
		if json.Unmarshal(e.Event, &event) == nil {
			h.publishAgent(r.project, event)
		}
	case "record":
		if e.Now {
			if r.logTimer != nil {
				r.logTimer.Stop()
				r.logTimer = nil
			}
			r.record()
		} else if r.logTimer == nil {
			// written at most once a second: steps of a long run make a turn large
			r.logTimer = time.AfterFunc(time.Second, func() {
				r.mu.Lock()
				defer r.mu.Unlock()
				if r.logTimer != nil {
					r.logTimer = nil
					r.record()
				}
			})
		}
	case "keep":
		h.withProject(r.project, func(dir *os.Root) { replace(dir, conversationFile, string(e.Conversation)+"\n") })
	case "forget":
		h.withProject(r.project, func(dir *os.Root) { dir.Remove(conversationFile) })
	case "next":
		req := delegateRequest{AgentAsk: AgentAsk{Prompt: e.Prompt}, Source: e.Source, Resume: e.Resume}
		go h.startQueued(r.project, req, r.lang)
	case "ended":
		r.ended = true
		for name, t := range r.timers {
			t.Stop()
			delete(r.timers, name)
		}
		if r.logTimer != nil {
			r.logTimer.Stop()
			r.logTimer = nil
		}
		// the turn is over: its VM goes back for other calls (nothing of this run touches it again)
		r.session = nil
		h.agents.putVM(r.core)
		h.agents.mu.Lock()
		delete(h.agents.runs, r.id)
		h.agents.mu.Unlock()
		time.AfterFunc(1500*time.Millisecond, func() {
			h.agents.mu.Lock()
			if h.agents.active[r.project]--; h.agents.active[r.project] <= 0 {
				delete(h.agents.active, r.project)
			}
			h.agents.mu.Unlock()
		})
	}
}

// record appends the turn as it is now (core trims it) and compacts the file now and then.
func (r *agentRun) record() {
	if r.session == nil {
		return
	}
	v, err := r.call(r.session, "record", nil)
	if err != nil {
		return
	}
	line := v.String()
	r.h.withProject(r.project, func(dir *os.Root) {
		f, err := dir.OpenFile(transcriptFile, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
		if err != nil {
			return
		}
		f.Write([]byte(line + "\n"))
		f.Close()
		r.h.agents.mu.Lock()
		r.h.agents.appended[r.project]++
		n := r.h.agents.appended[r.project]
		if n >= transcriptTurns*2 {
			r.h.agents.appended[r.project] = 0
		}
		r.h.agents.mu.Unlock()
		if n >= transcriptTurns*2 {
			text, err := dir.ReadFile(transcriptFile)
			var compact string
			if err == nil && runCore("compactTranscript", object{"text": string(text), "limit": transcriptTurns}, &compact, coreBudget) == nil {
				replace(dir, transcriptFile, compact)
			}
		}
	})
}

// runs is the project's .runs.json as an open editor last wrote it, or nil.
func (r *agentRun) runs() any {
	var report any
	r.h.withProject(r.project, func(dir *os.Root) {
		if b, err := dir.ReadFile(".runs.json"); err == nil {
			json.Unmarshal(b, &report)
		}
	})
	return report
}

func (r *agentRun) stop() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.step(object{"type": "stop"}, now())
}

// respond answers a request the agent made; false when it no longer waits.
func (r *agentRun) respond(requestID string, d object) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.ended {
		return false
	}
	pending, err := r.call(r.session, "pending", requestID)
	if err != nil || !pending.ToBoolean() {
		return false
	}
	r.step(object{"type": "respond", "requestId": requestID, "decision": d}, now())
	return true
}

// send hands a message to the turn: sent into it, or queued for the next one.
func (r *agentRun) send(text string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.ended {
		return "queued"
	}
	count, err := r.call(r.session, "count", nil)
	if err != nil {
		return "queued"
	}
	ref := count.ToInteger()
	r.step(object{"type": "interject", "text": text, "live": r.turn != nil}, now())
	if r.ended {
		// the turn ended meanwhile
		return "queued"
	}
	state, err := r.call(r.session, "state", ref)
	if err != nil || state.String() == "null" {
		return "queued"
	}
	return state.String()
}

// attempt runs one attempt of the turn to its end, feeding the session what the runner says.
func (r *agentRun) attempt(spec AgentRun) {
	ctx, cancel := context.WithTimeout(r.h.agents.ctx, agentTimeout)
	defer cancel()
	t, err := r.h.agent.Start(ctx, spec)
	if err != nil {
		runs := r.runs()
		r.mu.Lock()
		r.step(object{"type": "exit", "ok": false, "stderr": err.Error(), "runs": runs}, now())
		r.mu.Unlock()
		return
	}
	r.mu.Lock()
	r.turn = t
	r.step(object{"type": "launched"}, now())
	r.mu.Unlock()
	go func() {
		<-ctx.Done()
		t.Stop()
	}()
	for line := range t.Messages() {
		r.mu.Lock()
		r.step(object{"type": "line", "line": string(line)}, now())
		r.mu.Unlock()
	}
	err = t.Wait()
	ok := err == nil && ctx.Err() == nil
	stderr := ""
	if err != nil {
		stderr = err.Error()
	} else if ctx.Err() != nil {
		stderr = ctx.Err().Error()
	}
	runs := r.runs()
	r.mu.Lock()
	r.turn = nil
	r.step(object{"type": "exit", "ok": ok, "stderr": stderr, "runs": runs}, now())
	r.mu.Unlock()
}

// startQueued runs the messages a turn could not take as the next turn of its conversation.
func (h *Handler) startQueued(name string, req delegateRequest, lang string) {
	body, _ := json.Marshal(req)
	r, _ := http.NewRequest("POST", "/", strings.NewReader(string(body)))
	r.SetPathValue("p", name)
	if lang == "zh" {
		r.Header.Set("Accept-Language", "zh")
	}
	h.delegate(discard{}, r)
}

type discard struct{}

func (discard) Header() http.Header         { return http.Header{} }
func (discard) Write(b []byte) (int, error) { return len(b), nil }
func (discard) WriteHeader(int)             {}

func (h *Handler) findRun(w http.ResponseWriter, r *http.Request) *agentRun {
	name := r.PathValue("p")
	dir, _, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "notFound")
		return nil
	}
	h.releaseProject(dir)
	h.agents.mu.Lock()
	run := h.agents.runs[r.PathValue("id")]
	h.agents.mu.Unlock()
	if run == nil || run.project != name {
		fail(w, 404, "taskFinished")
		return nil
	}
	return run
}

func (h *Handler) delegateRespond(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RequestID *string `json:"requestId"`
		Allow     *bool   `json:"allow"`
		Scope     string  `json:"scope"`
		Message   string  `json:"message"`
		Answer    string  `json:"answer"`
	}
	if json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body) != nil || body.RequestID == nil || body.Allow == nil {
		fail(w, 400, "badRequest")
		return
	}
	d := object{"allow": *body.Allow}
	if body.Scope == "run" || body.Scope == "once" {
		d["scope"] = body.Scope
	}
	if m := strings.TrimSpace(body.Message); m != "" {
		d["message"] = m
	}
	if body.Answer != "" {
		d["answer"] = body.Answer
	}
	if run := h.findRun(w, r); run != nil {
		if !run.respond(*body.RequestID, d) {
			fail(w, 404, "requestGone")
			return
		}
		reply(w, 200, object{"ok": true})
	}
}

func (h *Handler) stopDelegate(w http.ResponseWriter, r *http.Request) {
	if run := h.findRun(w, r); run != nil {
		run.stop()
		reply(w, 200, object{"ok": true})
	}
}

func (h *Handler) delegateMessage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Text string `json:"text"`
	}
	json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body)
	text := strings.TrimSpace(body.Text)
	if text == "" {
		fail(w, 400, "promptMissing")
		return
	}
	if run := h.findRun(w, r); run != nil {
		reply(w, 200, object{"ok": true, "state": run.send(text)})
	}
}

func (h *Handler) conversation(w http.ResponseWriter, r *http.Request) {
	dir, _, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer h.releaseProject(dir)
	if r.Method == "DELETE" {
		if err := dir.Remove(conversationFile); err != nil && !errors.Is(err, os.ErrNotExist) {
			fail(w, 500, "writeFailed")
			return
		}
		reply(w, 200, object{"ok": true})
		return
	}
	text, _ := dir.ReadFile(conversationFile)
	var kept json.RawMessage
	if runCore("parseConversation", object{"text": string(text)}, &kept, coreBudget) != nil {
		kept = json.RawMessage("null")
	}
	reply(w, 200, kept)
}

func (h *Handler) transcript(w http.ResponseWriter, r *http.Request) {
	dir, _, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	text, _ := dir.ReadFile(transcriptFile)
	h.releaseProject(dir)
	var turns []map[string]any
	if runCore("parseTranscript", object{"text": string(text), "limit": 100}, &turns, coreBudget) != nil {
		turns = []map[string]any{}
	}
	var interrupted string
	for _, t := range turns {
		if t["state"] != "running" {
			continue
		}
		at, _ := t["startedAt"].(float64)
		id, _ := t["id"].(string)
		h.agents.mu.Lock()
		_, running := h.agents.runs[id]
		h.agents.mu.Unlock()
		// a turn lost with its process (a restart, a crash) is not still running
		if !running && now()-int64(at) > 20_000 {
			t["state"] = "error"
			if _, has := t["answer"]; !has {
				if interrupted == "" {
					runCore("agentInterrupted", object{"lang": agentLanguage(r)}, &interrupted, coreBudget)
				}
				t["answer"] = interrupted
			}
		}
	}
	reply(w, 200, turns)
}
