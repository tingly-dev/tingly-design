package design

import (
	"encoding/json"
	"strings"
	"testing"
)

// The samples in agent.json are Node's own words for these requests (go/script/agent.mjs).
func TestAgentPromptMatchesNode(t *testing.T) {
	var data struct {
		Samples []struct {
			Kind, Project, Dir, Lang, Prompt string
			Request                          delegateRequest
		}
	}
	if err := json.Unmarshal(agentJSON, &data); err != nil || len(data.Samples) != 6 {
		t.Fatal(err, len(data.Samples))
	}
	for _, s := range data.Samples {
		if got := agentPrompt(s.Request, s.Kind, s.Dir, s.Project, s.Lang); got != s.Prompt {
			t.Errorf("%s: got\n%s\nwant\n%s", s.Kind, got, s.Prompt)
		}
	}
	for kind := range agentFolder {
		system := agentSystem(kind, "/x")
		if !strings.Contains(system, "/x/.claude/skills/") || strings.Contains(system, "@@") {
			t.Errorf("%s system %.200s", kind, system)
		}
		if _, err := agentSkills.Open("skills/" + agentText.Kinds[kind].Skill + "/SKILL.md"); err != nil {
			t.Error(err)
		}
	}
	if got := agentInterject("hi"); !strings.HasSuffix(got, "\n\nhi") {
		t.Error(got)
	}
}

func TestDescribeTool(t *testing.T) {
	p := "/p/demo"
	for _, c := range []struct {
		tool, input string
		want        object
	}{
		{"Read", `{"file_path":"/tmp/a/.claude/skills/slides/SKILL.md"}`, object{"kind": "read", "op": "readSkill"}},
		{"Read", `{"file_path":"slides/a.html"}`, object{"kind": "read", "op": "read", "target": "slides/a.html"}},
		{"Read", `{"file_path":"/elsewhere/b.md"}`, object{"kind": "read", "op": "read", "target": "b.md"}},
		{"Edit", `{"file_path":"/p/demo/deck.json"}`, object{"kind": "edit", "op": "edit", "target": "deck.json", "changed": "deck.json"}},
		{"Write", `{"file_path":"/other/x.html"}`, object{"kind": "edit", "op": "write", "target": "x.html"}},
		{"Grep", `{"pattern":"t","path":"/p/demo/slides"}`, object{"kind": "search", "op": "grepIn", "target": "t", "within": "slides"}},
		{"Grep", `{"pattern":"t"}`, object{"kind": "search", "op": "grep", "target": "t"}},
		{"Glob", `{"pattern":"*.html"}`, object{"kind": "search", "op": "glob", "target": "*.html"}},
		{"Bash", `{"command":"node scripts/dash-query.mjs x"}`, object{"kind": "run", "op": "query"}},
		{"TodoWrite", `{}`, object{"kind": "plan", "op": "plan"}},
		{"WebFetch", `{}`, object{"kind": "other", "op": "tool", "target": "WebFetch"}},
	} {
		got, _ := json.Marshal(describeTool(c.tool, json.RawMessage(c.input), p))
		want, _ := json.Marshal(c.want)
		if string(got) != string(want) {
			t.Errorf("%s %s: %s, want %s", c.tool, c.input, got, want)
		}
	}
}
