// Package agentfake is a scripted design.AgentRunner for tests: no model, no
// process. It speaks Claude Code's stream-json the way `claude -p
// --output-format stream-json --input-format stream-json
// --replay-user-messages --include-partial-messages` does, so the handler's
// events, session file and transcript can be checked end to end.
//
// What a turn does is read from its prompt's request line ("Request: …"):
//
//	FAIL         ends with an error ("fake failure")
//	HANG         works until stopped, echoing each message sent into it
//	WAIT         works until one message is sent into it, then answers
//	SLOW         works for 300 ms, then answers
//	EDIT <file>  appends a line to <file> in the project folder (Write step)
//	ASK <tool>   asks to run <tool> (a neutral request line) and waits for the
//	             answer; its final words say "Allowed <tool>" or "Refused: <why>"
//	NOAUTO       starts an "auto" run in "default", as Claude Code does for a
//	             model without auto mode (its init message says so)
//
// Anything else answers at once. A turn whose Resume names a session in Lost
// fails as Claude Code does when it no longer has that conversation.
package agentfake

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	design "github.com/tingly-dev/tingly-design/go"
)

// Answer is the fake's final words.
const Answer = "Fake answer"

// Runner records the runs it was given.
type Runner struct {
	mu   sync.Mutex
	runs []design.AgentRun
	n    int
	// Lost sessions fail to resume.
	Lost  map[string]bool
	modes []string
}

// Modes returns the permission modes turns were moved to (SetPermissionMode), in order.
func (r *Runner) Modes() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.modes...)
}

// Runs returns the runs started so far.
func (r *Runner) Runs() []design.AgentRun {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]design.AgentRun(nil), r.runs...)
}

// Start implements design.AgentRunner.
func (r *Runner) Start(ctx context.Context, run design.AgentRun) (design.AgentTurn, error) {
	r.mu.Lock()
	r.runs = append(r.runs, run)
	r.n++
	session := run.Resume
	if session == "" {
		session = fmt.Sprintf("00000000-0000-4000-8000-%012d", r.n)
	}
	lost := r.Lost[run.Resume]
	r.mu.Unlock()
	t := &turn{runner: r, out: make(chan json.RawMessage, 64), in: make(chan string, 8), answers: make(chan design.AgentDecision, 1), stop: make(chan struct{}), done: make(chan struct{})}
	go t.play(ctx, run, session, lost)
	return t, nil
}

type turn struct {
	runner   *Runner
	out      chan json.RawMessage
	in       chan string
	answers  chan design.AgentDecision
	asked    string
	stop     chan struct{}
	stopOnce sync.Once
	done     chan struct{}
	err      error
	mu       sync.Mutex
	ended    bool
}

func (t *turn) Messages() <-chan json.RawMessage { return t.out }
func (t *turn) Stop()                            { t.stopOnce.Do(func() { close(t.stop) }) }
func (t *turn) Wait() error                      { <-t.done; return t.err }

func (t *turn) Send(text string) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.ended {
		return errors.New("turn ended")
	}
	select {
	case t.in <- text:
		return nil
	default:
		return errors.New("input full")
	}
}

// SetPermissionMode implements design.AgentTurnModes.
func (t *turn) SetPermissionMode(mode string) error {
	t.runner.mu.Lock()
	defer t.runner.mu.Unlock()
	t.runner.modes = append(t.runner.modes, mode)
	return nil
}

// Respond implements design.AgentTurnRequests.
func (t *turn) Respond(id string, d design.AgentDecision) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.ended || id != t.asked {
		return errors.New("not asked")
	}
	t.asked = ""
	t.answers <- d
	return nil
}

func (t *turn) emit(v any) {
	b, _ := json.Marshal(v)
	t.out <- b
}

type obj = map[string]any

func (t *turn) play(ctx context.Context, run design.AgentRun, session string, lost bool) {
	defer close(t.done)
	defer close(t.out)
	end := func(err error) {
		t.mu.Lock()
		t.ended = true
		t.mu.Unlock()
		t.err = err
	}
	if lost {
		end(errors.New("No conversation found with session ID: " + run.Resume))
		return
	}
	request := run.Prompt[strings.LastIndex(run.Prompt, "Request: ")+len("Request: "):]
	mode := run.PermissionMode
	if strings.Contains(request, "NOAUTO") && mode == "auto" {
		mode = "default"
	}
	t.emit(obj{"type": "system", "subtype": "init", "session_id": session, "permissionMode": mode})
	t.emit(obj{"type": "user", "isReplay": true, "session_id": session, "message": obj{"role": "user", "content": run.Prompt}})
	echo := func(text string) {
		t.emit(obj{"type": "user", "isReplay": true, "session_id": session, "message": obj{"role": "user", "content": text}})
	}
	switch {
	case strings.Contains(request, "FAIL"):
		t.emit(obj{"type": "result", "is_error": true, "result": "fake failure", "session_id": session})
		end(errors.New("fake failure"))
		return
	case strings.Contains(request, "HANG"):
		for {
			select {
			case text := <-t.in:
				echo(text)
			case <-t.stop:
				end(errors.New("stopped"))
				return
			case <-ctx.Done():
				end(ctx.Err())
				return
			}
		}
	case strings.Contains(request, "SLOW"):
		select {
		case <-time.After(300 * time.Millisecond):
		case <-t.stop:
			end(errors.New("stopped"))
			return
		}
	case strings.Contains(request, "WAIT"):
		select {
		case text := <-t.in:
			echo(text)
		case <-t.stop:
			end(errors.New("stopped"))
			return
		case <-ctx.Done():
			end(ctx.Err())
			return
		}
	}
	if fields := strings.Fields(request); len(fields) > 1 && fields[0] == "ASK" {
		tool := fields[1]
		t.mu.Lock()
		t.asked = "ask-1"
		t.mu.Unlock()
		t.emit(obj{"td": 1, "type": "request", "request": obj{"id": "ask-1", "kind": "approval", "tool": tool, "input": obj{"command": "echo hi"}, "reason": "needs " + tool}})
		var words string
		select {
		case d := <-t.answers:
			words = "Allowed " + tool
			if !d.Allow {
				words = "Refused: " + d.Message
			}
		case <-t.stop:
			end(errors.New("stopped"))
			return
		case <-ctx.Done():
			end(ctx.Err())
			return
		}
		t.emit(obj{"type": "assistant", "session_id": session, "message": obj{"content": []obj{{"type": "text", "text": words}}}})
		t.emit(obj{"type": "result", "subtype": "success", "result": words, "session_id": session})
		end(nil)
		return
	}
	if rel, ok := strings.CutPrefix(strings.Fields(request + " _")[0], "EDIT"); ok && rel == "" {
		file := strings.Fields(request)[1]
		path := filepath.Join(run.Dir, filepath.FromSlash(file))
		t.emit(obj{"type": "assistant", "session_id": session, "message": obj{"content": []obj{{"type": "tool_use", "id": "toolu_1", "name": "Write", "input": obj{"file_path": path}}}}})
		f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0)
		if err == nil {
			_, err = f.WriteString("\nWritten by the fake agent.\n")
			f.Close()
		}
		result := obj{"type": "tool_result", "tool_use_id": "toolu_1", "content": "ok"}
		if err != nil {
			result = obj{"type": "tool_result", "tool_use_id": "toolu_1", "content": err.Error(), "is_error": true}
		}
		t.emit(obj{"type": "user", "session_id": session, "message": obj{"content": []obj{result}}})
	}
	// the answer streams in parts, then arrives whole
	t.emit(obj{"type": "stream_event", "session_id": session, "event": obj{"type": "content_block_start", "content_block": obj{"type": "text", "text": ""}}})
	for _, part := range []string{"Fake ", "answer"} {
		t.emit(obj{"type": "stream_event", "session_id": session, "event": obj{"type": "content_block_delta", "delta": obj{"type": "text_delta", "text": part}}})
		time.Sleep(120 * time.Millisecond) // the handler shows partial words every 90 ms
	}
	t.emit(obj{"type": "assistant", "session_id": session, "message": obj{"content": []obj{{"type": "text", "text": Answer}}}})
	t.emit(obj{"type": "result", "subtype": "success", "result": Answer, "session_id": session})
	end(nil)
}
