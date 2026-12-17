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
	Dir          string   // absolute project folder: the working directory
	Prompt       string   // the first user message
	SystemPrompt string   // --append-system-prompt
	Resume       string   // --resume <session> when set; a new session otherwise
	AllowedTools []string // --allowedTools, edits accepted (--permission-mode acceptEdits)
	AddDirs      []string // --add-dir: the format references the system prompt names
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

const agentTimeout = 15 * time.Minute

type agentRun struct {
	id, project string
	h           *Handler
	mu          sync.Mutex
	turn        AgentTurn // the attempt in flight, nil between attempts
	stopped     bool
	log         turn
	logTimer    *time.Timer
	interjects  []*interjection
	stream      string
	streamTimer *time.Timer
}

type interjection struct {
	text  string
	entry object
}

type agents struct {
	mu       sync.Mutex
	runs     map[string]*agentRun
	active   map[string]int // project -> runs, kept 1.5 s past their end so their writes are credited
	appended map[string]int // transcript lines since the file was last compacted
	skills   string
	ctx      context.Context
	cancel   context.CancelFunc
	absRoot  string
}

func newAgents(root string) (*agents, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &agents{runs: map[string]*agentRun{}, active: map[string]int{}, appended: map[string]int{}, ctx: ctx, cancel: cancel, absRoot: abs}, nil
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

// busy says whether a run on the project may still write (watcher credit, trash).
func (h *Handler) agentBusy(name string) bool {
	if h.agent == nil {
		return false
	}
	h.agents.mu.Lock()
	defer h.agents.mu.Unlock()
	return h.agents.active[name] > 0
}

func (h *Handler) registerAgent(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects/{p}/delegate", h.delegate)
	mux.HandleFunc("DELETE /api/projects/{p}/delegate/{id}", h.stopDelegate)
	mux.HandleFunc("POST /api/projects/{p}/delegate/{id}/message", h.delegateMessage)
	mux.HandleFunc("GET /api/projects/{p}/transcript", h.transcript)
	mux.HandleFunc("GET /api/projects/{p}/conversation", h.conversation)
	mux.HandleFunc("DELETE /api/projects/{p}/conversation", h.conversation)
	// The agent reads the editor makes beside a request. Go has neither image
	// generation nor reference folders: it says so instead of failing.
	mux.HandleFunc("GET /api/projects/{p}/image-gen", h.agentRead(object{"configured": false, "global": false, "project": false, "on": false}))
	mux.HandleFunc("GET /api/projects/{p}/references", h.agentRead(object{"references": []any{}}))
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
	dir, _, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	kind := projectKind(dir)
	kept := readConversation(dir)
	h.releaseProject(dir)
	skills, err := h.agentSkills()
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	id := randomID()
	abs := filepath.Join(h.agents.absRoot, name)
	run := &agentRun{id: id, project: name, h: h}
	resume := sessionFor(req, kept)
	source := req.Source
	if source != "cli" && source != "mcp" {
		source = "editor"
	}
	h.agents.mu.Lock()
	h.agents.runs[id] = run
	h.agents.active[name]++
	h.agents.mu.Unlock()
	start := now()
	continued := resume != ""
	run.log = turn{ID: id, Agent: "claude", Prompt: req.Prompt, Source: source, State: "running", Continued: &continued, StartedAt: start, Steps: []object{}, Files: []string{}}
	event := object{"type": "delegate", "id": id, "state": "start", "text": req.Prompt, "at": start, "source": source}
	if continued {
		event["continued"] = true
	}
	run.mu.Lock()
	h.publishAgent(name, event)
	run.record()
	run.mu.Unlock()
	spec := AgentRun{
		Dir:          abs,
		Prompt:       agentPrompt(req, kind, abs, name, agentLanguage(r)),
		SystemPrompt: agentSystem(kind, skills),
		AllowedTools: []string{"Read", "Edit", "Write", "Glob", "Grep"},
		AddDirs:      []string{filepath.Join(skills, ".claude", "skills")},
	}
	go run.attempts(spec, resume, req, kind, agentLanguage(r), start)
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

func (r *agentRun) progress(fields object) {
	event := object{"type": "delegate", "id": r.id, "state": "progress"}
	for k, v := range fields {
		event[k] = v
	}
	r.h.publishAgent(r.project, event)
}

// record writes the turn now; touch at most once a second (server transcript.ts TurnWriter).
func (r *agentRun) record() {
	b, err := json.Marshal(trimTurn(r.log))
	if err != nil {
		return
	}
	r.h.withProject(r.project, func(dir *os.Root) {
		f, err := dir.OpenFile(transcriptFile, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
		if err != nil {
			return
		}
		f.Write(append(b, '\n'))
		f.Close()
		r.h.agents.mu.Lock()
		r.h.agents.appended[r.project]++
		n := r.h.agents.appended[r.project]
		if n >= transcriptTurns*2 {
			r.h.agents.appended[r.project] = 0
		}
		r.h.agents.mu.Unlock()
		if n >= transcriptTurns*2 {
			compactTranscript(dir)
		}
	})
}

func compactTranscript(dir *os.Root) {
	text, err := dir.ReadFile(transcriptFile)
	if err != nil {
		return
	}
	var b strings.Builder
	for _, raw := range parseTranscript(string(text), transcriptTurns) {
		var t turn
		if json.Unmarshal(raw, &t) != nil {
			continue
		}
		line, _ := json.Marshal(trimTurn(t))
		b.Write(line)
		b.WriteByte('\n')
	}
	replace(dir, transcriptFile, b.String())
}

func (r *agentRun) touch() {
	if r.logTimer != nil {
		return
	}
	r.logTimer = time.AfterFunc(time.Second, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.logTimer != nil {
			r.logTimer = nil
			r.record()
		}
	})
}

func (r *agentRun) keepConversation(session, prompt string) {
	b, _ := json.Marshal(conversation{session, prompt, now()})
	r.h.withProject(r.project, func(dir *os.Root) { replace(dir, conversationFile, string(b)+"\n") })
}

func (r *agentRun) stop() {
	r.mu.Lock()
	r.stopped = true
	t := r.turn
	r.mu.Unlock()
	if t != nil {
		t.Stop()
	}
}

func (r *agentRun) mark(it *interjection, state string) {
	it.entry["state"] = state
	r.touch()
	r.progress(object{"interjection": object{"text": it.text, "state": state, "at": now()}})
}

func (r *agentRun) open(state string) []*interjection {
	var out []*interjection
	for _, it := range r.interjects {
		if it.entry["state"] == state {
			out = append(out, it)
		}
	}
	return out
}

// send hands a message to the turn: sent into it, or queued for the next one.
func (r *agentRun) send(text string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	state := "queued"
	if r.turn != nil && r.turn.Send(agentInterject(text)) == nil {
		state = "sent"
	}
	entry := object{"interject": text, "state": state, "at": now()}
	r.log.Steps = append(r.log.Steps, entry)
	r.interjects = append(r.interjects, &interjection{text, entry})
	r.touch()
	r.progress(object{"interjection": object{"text": text, "state": state, "at": now()}})
	return state
}

func (r *agentRun) flushStream() {
	if r.streamTimer != nil {
		return
	}
	r.streamTimer = time.AfterFunc(90*time.Millisecond, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.streamTimer != nil {
			r.streamTimer = nil
			if r.stream != "" {
				r.progress(object{"stream": r.stream})
			}
		}
	})
}

func (r *agentRun) endStream() {
	if r.streamTimer != nil {
		r.streamTimer.Stop()
		r.streamTimer = nil
	}
	if r.stream != "" {
		r.stream = ""
		r.progress(object{"stream": ""})
	}
}

// attempts runs the turn; a resume Claude Code no longer has is retried once as a new conversation.
func (r *agentRun) attempts(spec AgentRun, resume string, req delegateRequest, kind, lang string, started int64) {
	h := r.h
	spec.Resume = resume
	ok, text, session := r.attempt(spec)
	if resume != "" && session == "" && !ok && !r.isStopped() && resumeLost.MatchString(text) {
		h.withProject(r.project, func(dir *os.Root) { dir.Remove(conversationFile) })
		r.mu.Lock()
		continued := false
		r.log.Continued = &continued
		for _, it := range r.open("sent") {
			r.mark(it, "queued")
		}
		r.progress(object{"continued": false})
		r.mu.Unlock()
		spec.Resume = ""
		ok, text, session = r.attempt(spec)
	}
	r.mu.Lock()
	// messages written but never taken up did not reach the agent
	for _, it := range r.open("sent") {
		r.mark(it, "failed")
	}
	queued := r.open("queued")
	stopped := r.stopped
	if ok && session != "" {
		r.keepConversation(session, req.Prompt)
	}
	if ok && !stopped {
		for _, it := range queued {
			r.mark(it, "read")
		}
	}
	r.mu.Unlock()
	if ok && text == "" {
		text = "Done."
	}
	r.finish(ok, text, started)
	if ok && !stopped && len(queued) > 0 {
		texts := make([]string, len(queued))
		for i, it := range queued {
			texts[i] = it.text
		}
		next := delegateRequest{Prompt: strings.Join(texts, "\n\n"), Source: req.Source, Resume: session}
		h.startQueued(r.project, next, kind, lang)
	}
}

func (r *agentRun) isStopped() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stopped
}

// attempt runs one turn to its end: whether it went well, its final words (or why it failed) and its session.
func (r *agentRun) attempt(spec AgentRun) (ok bool, text, session string) {
	ctx, cancel := context.WithTimeout(r.h.agents.ctx, agentTimeout)
	defer cancel()
	t, err := r.h.agent.Start(ctx, spec)
	if err != nil {
		return false, err.Error(), ""
	}
	r.mu.Lock()
	r.turn = t
	stopped := r.stopped
	// a message that came in while the previous attempt was ending goes into this one
	for _, it := range r.open("queued") {
		if t.Send(agentInterject(it.text)) == nil {
			r.mark(it, "sent")
		}
	}
	r.mu.Unlock()
	if stopped {
		t.Stop()
	}
	go func() {
		<-ctx.Done()
		t.Stop()
	}()
	tools := map[string]string{} // tool call id -> tool name
	var final, failure string
	for line := range t.Messages() {
		var msg struct {
			Type      string `json:"type"`
			SessionID string `json:"session_id"`
			IsReplay  bool   `json:"isReplay"`
			Message   struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
			Event struct {
				Type         string `json:"type"`
				ContentBlock struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"content_block"`
				Delta struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"delta"`
			} `json:"event"`
			Result  json.RawMessage `json:"result"`
			IsError bool            `json:"is_error"`
		}
		if json.Unmarshal(line, &msg) != nil {
			continue
		}
		r.mu.Lock()
		if session == "" && sessionID.MatchString(msg.SessionID) {
			// kept as soon as it is known: even a stopped run leaves a conversation to continue
			session = msg.SessionID
			r.keepConversation(session, r.log.Prompt)
			r.progress(object{"session": session})
		}
		switch msg.Type {
		case "user":
			if msg.IsReplay {
				echo := contentText(msg.Message.Content)
				for _, it := range r.open("sent") {
					if strings.Contains(echo, it.text) {
						r.mark(it, "read")
					}
				}
				break
			}
			var parts []struct {
				Type      string          `json:"type"`
				ToolUseID string          `json:"tool_use_id"`
				Content   json.RawMessage `json:"content"`
				IsError   bool            `json:"is_error"`
			}
			json.Unmarshal(msg.Message.Content, &parts)
			for _, p := range parts {
				if p.Type != "tool_result" || !p.IsError {
					continue
				}
				tool := tools[p.ToolUseID]
				if tool == "" {
					tool = "tool"
				}
				message := cut(strings.TrimSpace(contentText(p.Content)), 300)
				if message == "" {
					message = "failed"
				}
				te := object{"tool": tool, "message": message}
				r.log.Steps = append(r.log.Steps, object{"toolError": te, "at": now()})
				r.touch()
				r.progress(object{"toolError": te})
			}
		case "stream_event":
			if msg.Event.Type == "content_block_start" && msg.Event.ContentBlock.Type == "text" {
				r.stream = msg.Event.ContentBlock.Text
			} else if msg.Event.Type == "content_block_delta" && msg.Event.Delta.Type == "text_delta" {
				r.stream += msg.Event.Delta.Text
				r.flushStream()
			}
		case "assistant":
			r.endStream()
			var parts []struct {
				Type  string          `json:"type"`
				Text  string          `json:"text"`
				ID    string          `json:"id"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			}
			json.Unmarshal(msg.Message.Content, &parts)
			for _, p := range parts {
				if p.Type == "text" && strings.TrimSpace(p.Text) != "" {
					say := cut(strings.TrimSpace(p.Text), 300)
					r.log.Steps = append(r.log.Steps, object{"say": say, "at": now()})
					r.touch()
					r.progress(object{"text": say})
				} else if p.Type == "tool_use" {
					if p.ID != "" {
						tools[p.ID] = p.Name
					}
					step := describeTool(p.Name, p.Input, spec.Dir)
					r.log.Steps = append(r.log.Steps, object{"step": step, "at": now()})
					if changed, _ := step["changed"].(string); changed != "" && !contains(r.log.Files, changed) {
						r.log.Files = append(r.log.Files, changed)
					}
					r.touch()
					r.progress(object{"step": step})
				}
			}
		case "result":
			var s string
			json.Unmarshal(msg.Result, &s)
			if s != "" {
				if final != "" {
					final += "\n\n"
				}
				final += s
			}
			if msg.IsError {
				failure += s
			}
			// the turn is over: a message it holds was taken up, echoed or not
			for _, it := range r.open("sent") {
				r.mark(it, "read")
			}
		}
		r.mu.Unlock()
	}
	err = t.Wait()
	r.mu.Lock()
	r.turn = nil
	if r.streamTimer != nil {
		r.streamTimer.Stop()
		r.streamTimer = nil
	}
	r.mu.Unlock()
	if err == nil && ctx.Err() == nil {
		return true, final, session
	}
	why := failure
	if err != nil && why == "" {
		why = err.Error()
	}
	if why == "" {
		why = final
	}
	if why == "" && ctx.Err() != nil {
		why = ctx.Err().Error()
	}
	return false, cut(why, 800), session
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// contentText is the text of a stream-json content: a string, or text blocks.
func contentText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var parts []struct {
		Text string `json:"text"`
	}
	json.Unmarshal(raw, &parts)
	var b strings.Builder
	for _, p := range parts {
		b.WriteString(p.Text)
	}
	return b.String()
}

func (r *agentRun) finish(ok bool, text string, started int64) {
	h := r.h
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.logTimer != nil {
		r.logTimer.Stop()
		r.logTimer = nil
	}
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
	state := "error"
	if r.stopped {
		state = "stopped"
	} else if ok {
		state = "done"
	}
	verification := r.verification(ok, text, started)
	r.log.State = state
	r.log.EndedAt = now()
	r.log.Verification = verification
	event := object{"type": "delegate", "id": r.id, "state": state, "stream": "", "verification": verification}
	if !r.stopped {
		r.log.Answer = &text
		event["text"] = text
	}
	r.record()
	h.publishAgent(r.project, event)
}

// verification is what an open editor's .runs.json says of the run (core runs.ts); Go has no check command.
func (r *agentRun) verification(ok bool, text string, started int64) object {
	var report map[string]any
	r.h.withProject(r.project, func(dir *os.Root) {
		if b, err := dir.ReadFile(".runs.json"); err == nil {
			json.Unmarshal(b, &report)
		}
	})
	if at, _ := report["at"].(string); at != "" {
		if when, err := time.Parse(time.RFC3339Nano, at); err == nil && when.UnixMilli() >= started-1000 {
			if errs, warns, pics, known := countRuns(report); known {
				v := object{"state": "verified", "errors": errs, "warnings": warns, "pictures": pics, "at": at}
				if errs > 0 {
					v["state"] = "failed"
					v["reason"] = itoa(errs) + " error(s) in the report"
				}
				return v
			}
		}
	}
	if r.stopped {
		return object{"state": "unverified", "reason": "stopped"}
	}
	if !ok {
		reason := cut(strings.TrimSpace(text), 200)
		if reason == "" {
			reason = "the run ended with an error"
		}
		return object{"state": "unverified", "reason": reason}
	}
	return object{"state": "unverified"}
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func countRuns(r map[string]any) (errors, warnings, pictures int, known bool) {
	arr := func(v any) []any { a, _ := v.([]any); return a }
	level := func(p any) string {
		if m, ok := p.(map[string]any); ok {
			if s, ok := m["level"].(string); ok {
				return s
			}
		}
		return "warning"
	}
	count := func(list []any) {
		for _, p := range list {
			if level(p) == "error" {
				errors++
			} else {
				warnings++
			}
		}
	}
	_, hasProblems := r["problems"].([]any)
	if looks := arr(r["looks"]); hasProblems || len(looks) > 0 {
		count(arr(r["problems"]))
		for _, l := range looks {
			if m, ok := l.(map[string]any); ok {
				if s, _ := m["picture"].(string); s != "" {
					pictures++
				}
				count(arr(m["problems"]))
			}
		}
		return errors, warnings, pictures, true
	}
	_, slides := r["slides"].([]any)
	_, deck := r["deck"].([]any)
	if slides || deck {
		for _, s := range arr(r["slides"]) {
			if m, ok := s.(map[string]any); ok {
				warnings += len(arr(m["problems"]))
				if p, _ := m["picture"].(string); p != "" {
					pictures++
				}
			}
		}
		return 0, warnings + len(arr(r["deck"])), pictures, true
	}
	if e, ok := r["errors"].([]any); ok {
		return len(e), len(arr(r["drawn"])), 0, true
	}
	return 0, 0, 0, false
}

// startQueued runs the messages a turn could not take as the next turn of its conversation.
func (h *Handler) startQueued(name string, req delegateRequest, kind, lang string) {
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
	reply(w, 200, readConversation(dir))
}

func (h *Handler) transcript(w http.ResponseWriter, r *http.Request) {
	dir, _, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	text, _ := dir.ReadFile(transcriptFile)
	h.releaseProject(dir)
	turns := parseTranscript(string(text), 100)
	lang := agentLanguage(r)
	out := make([]json.RawMessage, len(turns))
	for i, raw := range turns {
		out[i] = raw
		var t map[string]any
		if json.Unmarshal(raw, &t) != nil || t["state"] != "running" {
			continue
		}
		at, _ := t["startedAt"].(float64)
		h.agents.mu.Lock()
		_, running := h.agents.runs[t["id"].(string)]
		h.agents.mu.Unlock()
		// a turn lost with its process (a restart, a crash) is not still running
		if !running && now()-int64(at) > 20_000 {
			t["state"] = "error"
			if _, has := t["answer"]; !has {
				t["answer"] = agentText.Interrupted[lang]
			}
			out[i], _ = json.Marshal(t)
		}
	}
	reply(w, 200, out)
}
