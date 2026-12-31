package design_test

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	design "github.com/tingly-dev/tingly-design/go"
	"github.com/tingly-dev/tingly-design/go/agentfake"
)

const api = "/api/projects/demo/"

type agentEnv struct {
	t      *testing.T
	srv    *httptest.Server
	dir    string
	runner *agentfake.Runner
	events chan map[string]any
}

func newAgentEnv(t *testing.T, runner design.AgentRunner) *agentEnv {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "demo")
	if err := os.CopyFS(dir, os.DirFS("../projects/tingly-box-console-canvas")); err != nil {
		t.Fatal(err)
	}
	h, err := design.NewHandler(design.Options{ProjectsDir: root, Agent: runner})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(func() { srv.Close(); h.Close() })
	e := &agentEnv{t: t, srv: srv, dir: dir}
	e.runner, _ = runner.(*agentfake.Runner)
	return e
}

func (e *agentEnv) do(method, path, body string) (int, string) {
	e.t.Helper()
	req, _ := http.NewRequest(method, e.srv.URL+path, strings.NewReader(body))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	var b strings.Builder
	bufio.NewReader(res.Body).WriteTo(&b)
	return res.StatusCode, b.String()
}

func (e *agentEnv) want(method, path, body string, status int, contains string) string {
	e.t.Helper()
	code, text := e.do(method, path, body)
	if code != status || !strings.Contains(text, contains) {
		e.t.Fatalf("%s %s: got %d %.300s; want %d %s", method, path, code, text, status, contains)
	}
	return text
}

// subscribe opens the project's event stream, as the editor does, and returns once it is live.
func (e *agentEnv) subscribe() {
	res, err := http.Get(e.srv.URL + api + "events")
	if err != nil {
		e.t.Fatal(err)
	}
	e.t.Cleanup(func() { res.Body.Close() })
	e.events = make(chan map[string]any, 256)
	hello := make(chan struct{})
	go func() {
		reader := bufio.NewReader(res.Body)
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			if strings.HasPrefix(line, "event: hello") {
				close(hello)
			}
			if data, ok := strings.CutPrefix(line, "data: "); ok {
				var v map[string]any
				if json.Unmarshal([]byte(data), &v) == nil && v["type"] != nil {
					e.events <- v
				}
			}
		}
	}()
	select {
	case <-hello:
	case <-time.After(5 * time.Second):
		e.t.Fatal("no hello")
	}
}

// until reads events until one matches, returning everything read for the run.
func (e *agentEnv) until(match func(map[string]any) bool) []map[string]any {
	e.t.Helper()
	var seen []map[string]any
	timeout := time.After(10 * time.Second)
	for {
		select {
		case ev := <-e.events:
			seen = append(seen, ev)
			if match(ev) {
				return seen
			}
		case <-timeout:
			e.t.Fatalf("event not seen; got %v", seen)
		}
	}
}

func startOf(events []map[string]any, id string) map[string]any {
	for _, ev := range events {
		if ev["id"] == id && ev["state"] == "start" {
			return ev
		}
	}
	return nil
}

func ended(id string) func(map[string]any) bool {
	return func(ev map[string]any) bool {
		s, _ := ev["state"].(string)
		return ev["type"] == "delegate" && ev["id"] == id && (s == "done" || s == "error" || s == "stopped")
	}
}

func (e *agentEnv) start(body string) string {
	e.t.Helper()
	var v struct{ ID string }
	json.Unmarshal([]byte(e.want("POST", api+"delegate", body, 200, `"id"`)), &v)
	if len(v.ID) != 8 {
		e.t.Fatalf("id %q", v.ID)
	}
	return v.ID
}

func (e *agentEnv) turn(id string) map[string]any {
	e.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		var turns []map[string]any
		json.Unmarshal([]byte(e.want("GET", api+"transcript", "", 200, "")), &turns)
		for _, t := range turns {
			if t["id"] == id && t["state"] != "running" {
				return t
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	e.t.Fatalf("turn %s did not end", id)
	return nil
}

func TestAgentOffIsUnchanged(t *testing.T) {
	e := newAgentEnv(t, nil)
	e.want("GET", "/api/health", "", 200, `"agent":false`)
	e.want("GET", "/api/health", "", 200, `"claudeCli":false`)
	for _, route := range [][2]string{{"POST", "delegate"}, {"GET", "transcript"}, {"GET", "conversation"}, {"DELETE", "conversation"}, {"DELETE", "delegate/abcd1234"}, {"POST", "delegate/abcd1234/message"}, {"GET", "references"}, {"GET", "image-gen"}} {
		e.want(route[0], api+route[1], `{"prompt":"hi"}`, 404, "notFound")
	}
}

func TestAgentTurn(t *testing.T) {
	e := newAgentEnv(t, &agentfake.Runner{})
	e.want("GET", "/api/health", "", 200, `"agent":true`)
	e.want("GET", "/api/health", "", 200, `"claudeCli":true`)
	e.want("GET", api+"conversation", "", 200, "null")
	e.want("GET", api+"transcript", "", 200, "[]")
	e.want("GET", api+"references", "", 200, `{"references":[]}`)
	e.want("GET", api+"image-gen", "", 200, `"configured":false`)
	e.want("GET", "/api/projects/nope/references", "", 404, "notFound")
	e.subscribe()

	id := e.start(`{"prompt":"EDIT Main.dc.html","file":"Main.dc.html"}`)
	events := e.until(ended(id))
	first := startOf(events, id)
	if first["state"] != "start" || first["text"] != "EDIT Main.dc.html" || first["source"] != "editor" || first["continued"] != nil {
		t.Fatalf("start %v", first)
	}
	var steps, streams, says, session int
	for _, ev := range events {
		if ev["id"] != id {
			continue
		}
		entry, _ := ev["entry"].(map[string]any)
		if entry != nil && entry["step"] != nil {
			steps++
			step := entry["step"].(map[string]any)
			if step["op"] != "write" || step["changed"] != "Main.dc.html" {
				t.Fatalf("step %v", step)
			}
		}
		if s, ok := ev["stream"].(string); ok && s != "" {
			streams++
		}
		if entry != nil && entry["role"] == "assistant" && entry["content"] == agentfake.Answer {
			says++
		}
		if ev["session"] != nil {
			session++
		}
	}
	if steps != 1 || says != 1 || session != 1 || streams == 0 {
		t.Fatalf("steps %d says %d session %d streams %d: %v", steps, says, session, streams, events)
	}
	last := events[len(events)-1]
	if last["state"] != "done" || last["text"] != agentfake.Answer || last["stream"] != "" || last["verification"].(map[string]any)["state"] != "unverified" {
		t.Fatalf("done %v", last)
	}
	// the open editor hears the agent's write, credited to Claude: the watcher's poll may come before or after the end
	credited := func(ev map[string]any) bool {
		return ev["type"] == "file" && ev["path"] == "Main.dc.html" && ev["actor"] == "claude" && strings.Contains(ev["content"].(string), "fake agent")
	}
	if !slices.ContainsFunc(events, credited) {
		e.until(credited)
	}

	turn := e.turn(id)
	if turn["agent"] != "claude" || turn["prompt"] != "EDIT Main.dc.html" || turn["state"] != "done" || turn["answer"] != agentfake.Answer || turn["continued"] != false {
		t.Fatalf("turn %v", turn)
	}
	if files := turn["files"].([]any); len(files) != 1 || files[0] != "Main.dc.html" {
		t.Fatalf("files %v", files)
	}
	const session1 = "00000000-0000-4000-8000-000000000001"
	conv := e.want("GET", api+"conversation", "", 200, session1)
	if !strings.Contains(conv, `"prompt":"EDIT Main.dc.html"`) {
		t.Fatal(conv)
	}
	b, _ := os.ReadFile(filepath.Join(e.dir, ".claude-session.json"))
	if !strings.Contains(string(b), session1) {
		t.Fatalf("session file %s", b)
	}

	run := e.runner.Runs()[0]
	if run.Dir != e.dir && !strings.HasSuffix(run.Dir, "/demo") || run.Resume != "" || !strings.Contains(run.Prompt, "Canvas folder: "+run.Dir+"/") ||
		!strings.Contains(run.Prompt, "The person is looking at the artboard "+run.Dir+"/Main.dc.html.") || !strings.HasSuffix(run.Prompt, "Request: EDIT Main.dc.html") {
		t.Fatalf("run %+v", run)
	}
	skill := filepath.Join(run.AddDirs[0], "dc-canvas", "SKILL.md")
	if !strings.Contains(run.SystemPrompt, "read "+skill+": it is the full format reference") {
		t.Fatalf("system %.300s", run.SystemPrompt)
	}
	if _, err := os.Stat(skill); err != nil {
		t.Fatal(err)
	}
	// the file boundary reaches the runner (.design/agent-scope.md): edits only in the project, no acceptEdits, nothing bare
	if run.PermissionMode != "default" || !slices.Equal(run.Tools, []string{"default"}) || slices.Contains(run.AllowedTools, "Bash") || slices.Contains(run.AllowedTools, "Edit") || slices.Contains(run.AllowedTools, "Read") ||
		!slices.Contains(run.AllowedTools, "Edit(/"+filepath.ToSlash(run.Dir)+"/**)") || run.Scope.Write[0] != run.Dir || !slices.Contains(run.Scope.Read, run.AddDirs[0]) ||
		!slices.Contains(run.Scope.Deny, run.AddDirs[0]) {
		t.Fatalf("boundary %+v %+v %v %v", run.Scope, run.AllowedTools, run.Tools, run.PermissionMode)
	}

	// the next request continues the conversation; fresh starts a new one
	id = e.start(`{"prompt":"again"}`)
	if ev := startOf(e.until(ended(id)), id); ev["continued"] != true {
		t.Fatalf("continued %v", ev)
	}
	if r := e.runner.Runs()[1]; r.Resume != session1 {
		t.Fatalf("resume %q", r.Resume)
	}
	e.until(ended(e.start(`{"prompt":"new","fresh":true}`)))
	if r := e.runner.Runs()[2]; r.Resume != "" {
		t.Fatalf("fresh resumed %q", r.Resume)
	}
	e.want("GET", api+"conversation", "", 200, "00000000-0000-4000-8000-000000000003")

	// forgetting the conversation keeps the transcript
	e.want("DELETE", api+"conversation", "", 200, `{"ok":true}`)
	e.want("GET", api+"conversation", "", 200, "null")
	e.want("GET", api+"transcript", "", 200, `"prompt":"again"`)
	e.start(`{"prompt":"after forgetting"}`)
	if r := e.runner.Runs()[3]; r.Resume != "" {
		t.Fatalf("resumed a forgotten conversation %q", r.Resume)
	}
}

func TestAgentFailStopAndMessages(t *testing.T) {
	e := newAgentEnv(t, &agentfake.Runner{})
	e.subscribe()
	id := e.start(`{"prompt":"FAIL now","fresh":true}`)
	if last := e.until(ended(id)); last[len(last)-1]["state"] != "error" || !strings.Contains(last[len(last)-1]["text"].(string), "fake failure") {
		t.Fatalf("fail %v", last)
	}
	if turn := e.turn(id); turn["state"] != "error" || !strings.Contains(turn["answer"].(string), "fake failure") {
		t.Fatalf("turn %v", turn)
	}

	hang := e.start(`{"prompt":"HANG here","fresh":true}`)
	// a message goes into the running turn and is read when the CLI echoes it
	e.want("POST", api+"delegate/"+hang+"/message", `{"text":"  also this  "}`, 200, `"state":"sent"`)
	e.until(func(ev map[string]any) bool {
		i, _ := ev["entry"].(map[string]any)
		return ev["id"] == hang && i != nil && i["content"] == "also this" && i["delivery"] == "read"
	})
	e.want("POST", api+"delegate/"+hang+"/message", `{"text":"  "}`, 400, "promptMissing")
	e.want("DELETE", api+"delegate/nope1234", "", 404, "taskFinished")
	e.want("DELETE", "/api/projects/other/delegate/"+hang, "", 404, "notFound")
	// trashing waits for the run to end
	e.want("DELETE", "/api/projects/demo", "", 409, "projectBusy")
	e.want("DELETE", api+"delegate/"+hang, "", 200, `{"ok":true}`)
	if last := e.until(ended(hang)); last[len(last)-1]["state"] != "stopped" || last[len(last)-1]["text"] != nil {
		t.Fatalf("stop %v", last[len(last)-1])
	}
	turn := e.turn(hang)
	if turn["state"] != "stopped" || turn["answer"] != nil {
		t.Fatalf("stopped turn %v", turn)
	}
	if i := entryWhere(turn, "delivery"); i == nil || i["content"] != "also this" || i["delivery"] != "read" {
		t.Fatalf("interjection %v", turn["entries"])
	}
	e.want("DELETE", api+"delegate/"+hang, "", 404, "taskFinished")
	e.want("POST", api+"delegate/"+hang+"/message", `{"text":"late"}`, 404, "taskFinished")

	// a turn that waits for a message answers once it has one
	wait := e.start(`{"prompt":"WAIT for it","fresh":true}`)
	e.want("POST", api+"delegate/"+wait+"/message", `{"text":"go on"}`, 200, `"state":"sent"`)
	e.until(ended(wait))
	if turn := e.turn(wait); turn["state"] != "done" {
		t.Fatalf("wait %v", turn)
	}
}

func TestAgentRejects(t *testing.T) {
	e := newAgentEnv(t, &agentfake.Runner{})
	e.subscribe()
	hang := e.start(`{"prompt":"HANG","fresh":true}`)
	e.until(func(ev map[string]any) bool { return ev["id"] == hang && ev["session"] != nil })
	e.want("DELETE", api+"delegate/"+hang, "", 200, "ok")
	e.until(ended(hang))
	// requests that are malformed never start
	e.want("POST", api+"delegate", `{"prompt":"  "}`, 400, "promptMissing")
	e.want("POST", api+"delegate", `{"prompt":"x","attachments":[{"name":"a","path":"canvas.json"}]}`, 400, "badRequest")
	e.want("POST", api+"delegate", `{"prompt":"x","attachments":[{"name":"a","path":"uploads/../canvas.json"}]}`, 400, "badRequest")
	e.want("POST", "/api/projects/..%2Fx/delegate", `{"prompt":"x"}`, 404, "")
	if n := len(e.runner.Runs()); n != 1 {
		t.Fatalf("runs %d", n)
	}
}

func TestAgentResumeLost(t *testing.T) {
	runner := &agentfake.Runner{Lost: map[string]bool{"11111111-2222-3333-4444-555555555555": true}}
	e := newAgentEnv(t, runner)
	os.WriteFile(filepath.Join(e.dir, ".claude-session.json"), []byte(`{"session":"11111111-2222-3333-4444-555555555555","prompt":"old","at":1}`+"\n"), 0o600)
	e.subscribe()
	id := e.start(`{"prompt":"hello"}`)
	events := e.until(ended(id))
	if ev := startOf(events, id); ev["continued"] != true {
		t.Fatalf("start %v", ev)
	}
	lost := false
	for _, ev := range events {
		if ev["continued"] == false {
			lost = true
		}
	}
	if !lost || events[len(events)-1]["state"] != "done" {
		t.Fatalf("events %v", events)
	}
	if runs := runner.Runs(); len(runs) != 2 || runs[1].Resume != "" {
		t.Fatalf("runs %+v", runs)
	}
	if turn := e.turn(id); turn["continued"] != false {
		t.Fatalf("turn %v", turn)
	}
	e.want("GET", api+"conversation", "", 200, "00000000-0000-4000-8000-000000000002")
}

func TestAgentInterruptedTurn(t *testing.T) {
	e := newAgentEnv(t, &agentfake.Runner{})
	line := `{"id":"dead0001","agent":"claude","prompt":"p","source":"editor","state":"running","startedAt":1000,"entries":[],"files":[]}`
	other := `{"id":"x","agent":"bot"}`
	os.WriteFile(filepath.Join(e.dir, ".transcript.jsonl"), []byte(line+"\n"+other+"\nnot json\n"), 0o600)
	var turns []map[string]any
	req, _ := http.NewRequest("GET", e.srv.URL+api+"transcript", nil)
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")
	res, _ := http.DefaultClient.Do(req)
	json.NewDecoder(res.Body).Decode(&turns)
	res.Body.Close()
	if len(turns) != 1 || turns[0]["state"] != "error" || turns[0]["answer"] != "这次运行在结束前被中断了。" {
		t.Fatalf("turns %v", turns)
	}
}

// oneShot is a runner whose turns take no input, like a claude without stream-json input.
type oneShot struct{ agentfake.Runner }
type noInput struct{ design.AgentTurn }

func (noInput) Send(string) error { return os.ErrClosed }
func (o *oneShot) Start(ctx context.Context, run design.AgentRun) (design.AgentTurn, error) {
	t, err := o.Runner.Start(ctx, run)
	return noInput{t}, err
}

func TestAgentQueuedMessageRunsNext(t *testing.T) {
	runner := &oneShot{}
	e := newAgentEnv(t, runner)
	e.subscribe()
	// a stopped turn keeps a queued message unsent
	hang := e.start(`{"prompt":"HANG","fresh":true}`)
	e.until(func(ev map[string]any) bool { return ev["id"] == hang && ev["session"] != nil })
	e.want("POST", api+"delegate/"+hang+"/message", `{"text":"never"}`, 200, `"state":"queued"`)
	e.want("DELETE", api+"delegate/"+hang, "", 200, "ok")
	e.until(ended(hang))
	// a turn that ends well runs it next, in the same conversation
	slow := e.start(`{"prompt":"SLOW","fresh":true,"source":"cli"}`)
	e.until(func(ev map[string]any) bool { return ev["id"] == slow && ev["session"] != nil })
	e.want("POST", api+"delegate/"+slow+"/message", `{"text":"then this"}`, 200, `"state":"queued"`)
	e.until(ended(slow))
	next := e.until(func(ev map[string]any) bool { return ev["state"] == "start" && ev["text"] == "then this" })
	ev := next[len(next)-1]
	if ev["source"] != "cli" || ev["continued"] != true {
		t.Fatalf("next %v", ev)
	}
	e.until(ended(ev["id"].(string)))
	runs := runner.Runs()
	if len(runs) != 3 || runs[2].Resume != "00000000-0000-4000-8000-000000000002" || !strings.HasSuffix(runs[2].Prompt, "Request: then this") {
		t.Fatalf("runs %+v", runs[len(runs)-1])
	}
	if i := entryWhere(e.turn(slow), "delivery"); i == nil || i["content"] != "then this" || i["delivery"] != "read" {
		t.Fatalf("queued entry %v", e.turn(slow)["entries"])
	}
}

// A turn that asks the person (design.AgentTurnRequests): the editor sees the request, answers it,
// and the agent hears the answer; a request from the command line has no one to ask and is refused.
func TestAgentRequests(t *testing.T) {
	e := newAgentEnv(t, &agentfake.Runner{})
	e.subscribe()
	id := e.start(`{"prompt":"ASK AskUserQuestion"}`)
	var request map[string]any
	e.until(func(ev map[string]any) bool {
		entry, _ := ev["entry"].(map[string]any)
		request, _ = entry["request"].(map[string]any)
		return ev["id"] == id && request != nil
	})
	if request["id"] != "ask-1" || request["kind"] != "approval" || request["tool"] != "AskUserQuestion" || request["reason"] != "needs AskUserQuestion" {
		t.Fatalf("request %v", request)
	}
	e.want("POST", api+"delegate/"+id+"/respond", `{"requestId":"nope","allow":true}`, 404, "requestGone")
	e.want("POST", api+"delegate/"+id+"/respond", `{"allow":true}`, 400, "badRequest")
	e.want("POST", api+"delegate/"+id+"/respond", `{"requestId":"ask-1","allow":true,"scope":"run"}`, 200, `"ok":true`)
	events := e.until(ended(id))
	if last := events[len(events)-1]; last["state"] != "done" || last["text"] != "Allowed AskUserQuestion" {
		t.Fatalf("end %v", last)
	}
	turn := e.turn(id)
	req, _ := entryWhere(turn, "request")["request"].(map[string]any)
	dec, _ := entryWhere(turn, "decision")["decision"].(map[string]any)
	if req["id"] != "ask-1" || dec["id"] != "ask-1" || dec["allow"] != true || dec["scope"] != "run" || dec["by"] != "person" {
		t.Fatalf("entries %v", turn["entries"])
	}
	// a shell command could reach any file: refused before anyone is asked, whoever would answer (.design/agent-scope.md)
	sh := e.start(`{"prompt":"ASK Bash"}`)
	events = e.until(ended(sh))
	if last := events[len(events)-1]; !strings.HasPrefix(fmt.Sprint(last["text"]), "Refused: Not allowed in this run: it reaches files outside the folders") {
		t.Fatalf("bash end %v", last)
	}
	for _, entry := range e.turn(sh)["entries"].([]any) {
		if d, ok := entry.(map[string]any)["decision"].(map[string]any); ok && d["by"] != "auto" {
			t.Fatalf("bash decided by %v", d["by"])
		}
	}
	// from the command line no one is there to answer: refused at once
	cli := e.start(`{"prompt":"ASK AskUserQuestion","source":"cli"}`)
	events = e.until(ended(cli))
	if last := events[len(events)-1]; last["text"] != "Refused: Not allowed in this run." {
		t.Fatalf("cli end %v", last)
	}
}

// A host's own agent, with no runner here: the brief and the lease (.design/agent-host-integration.md §6.3).
func TestAgentHostBriefAndLease(t *testing.T) {
	e := newAgentEnv(t, nil)
	e.want("GET", "/api/health", "", 200, `"agentBrief":true`)
	e.want("GET", "/api/health", "", 200, `"agentLease":true`)
	e.want("POST", api+"delegate", `{"prompt":"x"}`, 404, "notFound")
	var brief design.AgentBrief
	json.Unmarshal([]byte(e.want("POST", api+"agent/brief", `{"prompt":"Bigger title","file":"Main.dc.html"}`, 200, `"prompt"`)), &brief)
	if !strings.HasPrefix(brief.Prompt, "Canvas folder: ") || !strings.HasSuffix(brief.Prompt, "Request: Bigger title") || !strings.Contains(brief.Prompt, "looking at the artboard") ||
		!strings.Contains(brief.SystemPrompt, "dc-canvas") || !slices.Equal(brief.AllowedTools[1:], []string{"WebFetch", "WebSearch"}) || !strings.HasPrefix(brief.AllowedTools[0], "Edit(//") || !slices.Equal(brief.Tools, []string{"default"}) || brief.PermissionMode != "default" ||
		len(brief.Scope.Write) != 1 || brief.Scope.Write[0] != brief.Dir || len(brief.AddDirs) != 1 || brief.Scope.Read[0] != brief.AddDirs[0] || brief.Dir == "" {
		t.Fatalf("brief %+v", brief)
	}
	e.want("POST", api+"agent/brief", `{"prompt":" "}`, 400, "promptMissing")
	e.want("POST", "/api/projects/nope/agent/brief", `{"prompt":"x"}`, 404, "notFound")
	var lease struct {
		ID          string
		ExpiresAt   int64
		Participant map[string]any
	}
	json.Unmarshal([]byte(e.want("POST", api+"agent/lease", `{"participant":{"id":"tb","name":"Tingly Box"},"ttlMs":60000}`, 200, `"id"`)), &lease)
	if lease.Participant["name"] != "Tingly Box" || lease.ExpiresAt == 0 {
		t.Fatalf("lease %+v", lease)
	}
	e.want("POST", api+"agent/lease", `{}`, 409, "agentHeld")
	// while it is held, outside edits that wait for an agent wait for it too
	e.want("POST", api+"agent/lease/"+lease.ID, `{"ttlMs":120000}`, 200, `"expiresAt"`)
	e.want("DELETE", api+"agent/lease/"+lease.ID, "", 200, `"ok":true`)
	e.want("DELETE", api+"agent/lease/"+lease.ID, "", 404, "leaseGone")
	e.want("POST", api+"agent/lease/"+lease.ID, `{}`, 404, "leaseGone")
	// a short lease runs out on its own
	json.Unmarshal([]byte(e.want("POST", api+"agent/lease", `{"ttlMs":1000}`, 200, `"id"`)), &lease)
	time.Sleep(1100 * time.Millisecond)
	e.want("POST", api+"agent/lease", `{}`, 200, `"id"`)
}

// The built-in agent waits while a host's agent holds the project, through the Go methods too.
func TestAgentLeaseBlocksTheBuiltInRun(t *testing.T) {
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "demo"), os.DirFS("../projects/tingly-box-console-canvas")); err != nil {
		t.Fatal(err)
	}
	h, err := design.NewHandler(design.Options{ProjectsDir: root, Agent: &agentfake.Runner{}})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(func() { srv.Close(); h.Close() })
	e := &agentEnv{t: t, srv: srv}
	release, err := h.Lease("demo", design.AgentHolder{ID: "host"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.Lease("demo", design.AgentHolder{ID: "other"}); !errors.Is(err, design.ErrAgentHeld) {
		t.Fatalf("second lease: %v", err)
	}
	e.want("POST", api+"delegate", `{"prompt":"hello"}`, 409, "agentHeld")
	release()
	e.want("POST", api+"delegate", `{"prompt":"hello"}`, 200, `"id"`)
	if _, err := h.Lease("demo", design.AgentHolder{ID: "host"}); !errors.Is(err, design.ErrAgentHeld) {
		t.Fatalf("lease during a run: %v", err)
	}
	brief, err := h.Brief("demo", design.AgentAsk{Prompt: "hi"})
	if err != nil || !strings.HasSuffix(brief.Prompt, "Request: hi") {
		t.Fatal(brief, err)
	}
}

// entryWhere is the first row of a turn's record that has the field.
func entryWhere(turn map[string]any, field string) map[string]any {
	list, _ := turn["entries"].([]any)
	for _, v := range list {
		if m, ok := v.(map[string]any); ok && m[field] != nil {
			return m
		}
	}
	return nil
}
