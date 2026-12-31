package design

import (
	"embed"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// The format references the system prompts name (.claude/skills, copied by
// go/script/agent.mjs). The prompts themselves are core's agentBrief, run in Goja.
//
//go:embed skills
var agentSkills embed.FS

// AgentAsk is a request's own words and what the person was looking at: what a
// brief is made from (core's AgentAsk).
type AgentAsk struct {
	Prompt      string            `json:"prompt"`
	File        string            `json:"file,omitempty"`
	Pointed     *AgentPointed     `json:"pointed,omitempty"`
	Journal     []string          `json:"journal,omitempty"`
	Context     string            `json:"context,omitempty"`
	Attachments []AgentAttachment `json:"attachments,omitempty"`
	// PermissionMode is the mode the person chose for the request ("default",
	// "auto", "bypassPermissions", …); empty or unknown means "auto".
	PermissionMode string `json:"permissionMode,omitempty"`
}

// AgentPointed is the element the person pointed at.
type AgentPointed struct {
	Handle  string `json:"handle"`
	Tag     string `json:"tag"`
	Label   string `json:"label"`
	Snippet string `json:"snippet,omitempty"`
}

// AgentAttachment is a file attached to the request, kept in the project's uploads/.
type AgentAttachment struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// delegateRequest is what the editor posts to start a turn; checked here, read by core.
type delegateRequest struct {
	AgentAsk
	Resume string `json:"resume,omitempty"`
	Fresh  bool   `json:"fresh,omitempty"`
	Source string `json:"source,omitempty"`
}

// writeSkills puts the format references in a folder of their own, read by
// the agent through AddDirs. The .claude/skills layout keeps readSkill steps.
func writeSkills() (string, error) {
	dir, err := os.MkdirTemp("", "td-agent-")
	if err != nil {
		return "", err
	}
	err = fs.WalkDir(agentSkills, "skills", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := agentSkills.ReadFile(p)
		if err != nil {
			return err
		}
		to := filepath.Join(dir, ".claude", filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
			return err
		}
		return os.WriteFile(to, b, 0o644)
	})
	if err != nil {
		os.RemoveAll(dir)
		return "", err
	}
	return dir, nil
}

// The project's local agent files (core conversation.ts and transcript.ts say what is in them).
const conversationFile = ".claude-session.json"
const transcriptFile = ".transcript.jsonl"
const transcriptTurns = 200

// coreBudget bounds one call into core for the agent (a brief, a session step).
const coreBudget = 2 * time.Second

func now() int64 { return time.Now().UnixMilli() }
