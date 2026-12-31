package design

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"
)

// testdata/agent.json is what core says for a Go run when Node runs it (go/script/agent.mjs);
// the Goja copy must say exactly the same.
func TestAgentBriefMatchesNode(t *testing.T) {
	b, err := os.ReadFile("testdata/agent.json")
	if err != nil {
		t.Fatal(err)
	}
	var data struct {
		Samples []struct {
			Kind, Project, Dir, Lang, SkillFile, Skill string
			Ask                                        delegateRequest
			Brief                                      json.RawMessage
		}
		Interrupted map[string]string
	}
	if err := json.Unmarshal(b, &data); err != nil || len(data.Samples) != 6 {
		t.Fatal(err, len(data.Samples))
	}
	for _, s := range data.Samples {
		var got, want any
		if err := runCore("agentBrief", object{"kind": s.Kind, "project": s.Project, "dir": s.Dir, "lang": s.Lang, "ask": s.Ask, "skillFile": s.SkillFile}, &got, coreBudget); err != nil {
			t.Fatal(err)
		}
		json.Unmarshal(s.Brief, &want)
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		if string(g) != string(w) {
			t.Errorf("%s: got\n%s\nwant\n%s", s.Kind, g, w)
		}
		if _, err := agentSkills.Open("skills/" + s.Skill + "/SKILL.md"); err != nil {
			t.Error(err)
		}
	}
	for lang, want := range data.Interrupted {
		var got string
		if runCore("agentInterrupted", object{"lang": lang}, &got, coreBudget); got != want {
			t.Errorf("%s: %q, want %q", lang, got, want)
		}
	}
}

// newSession opens a core session in its own VM, as a run does, without a handler around it.
func newSession(t testing.TB, dir string) *agentRun {
	r := &agentRun{core: corePool.Get().(*coreVM)}
	if err := r.open(object{"id": "r1", "prompt": "p", "source": "editor", "resume": "", "startedAt": 1, "root": dir, "dir": dir, "driver": "runner"}); err != nil {
		t.Fatal(err)
	}
	return r
}

func (r *agentRun) effects(t testing.TB, input object) []agentEffect {
	v, err := r.call(r.session, "step", input)
	if err != nil {
		t.Fatal(err)
	}
	var out []agentEffect
	if err := json.Unmarshal([]byte(v.String()), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// A tool call becomes the step core's describeTool makes of it, with the run folder as root and project.
func TestAgentSessionSteps(t *testing.T) {
	p := "/p/demo"
	r := newSession(t, p)
	r.effects(t, object{"type": "start", "now": 1})
	r.effects(t, object{"type": "launched", "now": 2})
	for i, c := range []struct {
		tool, input string
		want        object
	}{
		{"Read", `{"file_path":"/tmp/a/.claude/skills/slides/SKILL.md"}`, object{"kind": "read", "op": "readSkill"}},
		{"Read", `{"file_path":"slides/a.html"}`, object{"kind": "read", "op": "read", "target": "slides/a.html", "read": "slides/a.html"}},
		{"Read", `{"file_path":"/elsewhere/b.md"}`, object{"kind": "read", "op": "read", "target": "b.md"}},
		{"Edit", `{"file_path":"/p/demo/deck.json"}`, object{"kind": "edit", "op": "edit", "target": "deck.json", "changed": "deck.json"}},
		{"Write", `{"file_path":"/other/x.html"}`, object{"kind": "edit", "op": "write", "target": "x.html"}},
		{"Grep", `{"pattern":"t","path":"/p/demo/slides"}`, object{"kind": "search", "op": "grepIn", "target": "t", "within": "slides", "read": "slides"}},
		{"Grep", `{"pattern":"t"}`, object{"kind": "search", "op": "grep", "target": "t"}},
		{"Glob", `{"pattern":"*.html"}`, object{"kind": "search", "op": "glob", "target": "*.html"}},
		{"Bash", `{"command":"node scripts/dash-query.mjs x"}`, object{"kind": "run", "op": "query"}},
		{"TodoWrite", `{}`, object{"kind": "plan", "op": "plan"}},
		{"WebFetch", `{}`, object{"kind": "other", "op": "tool", "target": "WebFetch"}},
	} {
		line := fmt.Sprintf(`{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t%d","name":%q,"input":%s}]}}`, i, c.tool, c.input)
		var step any
		for _, e := range r.effects(t, object{"type": "line", "line": line, "now": 3}) {
			var event object
			if e.Type == "publish" && json.Unmarshal(e.Event, &event) == nil {
				if entry, ok := event["entry"].(map[string]any); ok && entry["step"] != nil {
					step = entry["step"]
				}
			}
		}
		got, _ := json.Marshal(step)
		want, _ := json.Marshal(c.want)
		if string(got) != string(want) {
			t.Errorf("%s %s: %s, want %s", c.tool, c.input, got, want)
		}
	}
}

// What one streamed turn costs when Goja runs core's session: an init line, many answer chunks,
// tool calls with their results, the result and the end, each line a step.
func streamedTurn() []object {
	in := []object{{"type": "start"}, {"type": "launched"}, {"type": "line", "line": `{"type":"system","subtype":"init","session_id":"11111111-1111-4111-8111-111111111111"}`}}
	for i := 0; i < 40; i++ {
		in = append(in, object{"type": "line", "line": `{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text","text":""}}}`})
		for j := 0; j < 20; j++ {
			in = append(in, object{"type": "line", "line": `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"some words of the answer "}}}`})
		}
		in = append(in, object{"type": "line", "line": fmt.Sprintf(`{"type":"assistant","message":{"content":[{"type":"text","text":"Step %d done."},{"type":"tool_use","id":"t%d","name":"Edit","input":{"file_path":"/p/demo/slides/s%d.html","old_string":"a","new_string":"b"}}]}}`, i, i, i)})
		in = append(in, object{"type": "line", "line": fmt.Sprintf(`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t%d","content":"ok"}]}}`, i)})
		in = append(in, object{"type": "timer", "name": "stream"})
	}
	in = append(in, object{"type": "line", "line": `{"type":"result","result":"All done."}`}, object{"type": "exit", "ok": true, "stderr": "", "runs": nil})
	return in
}

func BenchmarkAgentSessionTurn(b *testing.B) {
	turn := streamedTurn()
	for i := 0; i < b.N; i++ {
		r := newSession(b, "/p/demo")
		for k, in := range turn {
			in["now"] = k + 1
			r.effects(b, in)
		}
		corePool.Put(r.core)
	}
}

// The cost stays far below the agent's own pace (lines arrive tens of milliseconds apart).
func TestAgentSessionCost(t *testing.T) {
	turn := streamedTurn()
	r := newSession(t, "/p/demo")
	start := time.Now()
	var worst time.Duration
	for k, in := range turn {
		in["now"] = k + 1
		s := time.Now()
		r.effects(t, in)
		if d := time.Since(s); d > worst {
			worst = d
		}
	}
	total := time.Since(start)
	t.Logf("%d steps in %v (%v a step, slowest %v)", len(turn), total, total/time.Duration(len(turn)), worst)
	if per := total / time.Duration(len(turn)); per > 5*time.Millisecond {
		t.Errorf("a step takes %v", per)
	}
}
