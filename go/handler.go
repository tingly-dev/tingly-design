// Package design serves existing design projects over HTTP without a Node server.
package design

import (
	"errors"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
)

// Options configures one independent mount. No environment variables are read.
type Options struct {
	ProjectsDir string // Existing directory containing project folders.
	BasePath    string // Full URL path prefix, empty or / for the root.
	APIToken    string // Optional shared Bearer credential, including for raw assets.
	// Agent, when set, serves the editor's built-in agent: Claude Code turns
	// run by the host in the project folder (agent.go). Nil leaves it off.
	Agent AgentRunner
	// Pages, when set, draws a page of a project as a PNG (linked.go): it turns
	// on linked pages ("A page from another project…"). Nil leaves them off.
	Pages PageRenderer
	// Git, when set, runs git for a project's commit, stages and jump back
	// (git.go): it turns on the git capability. Only the project's own
	// repository (its folder) is used, never one around it. Nil leaves Git off.
	Git GitRunner
	// ScoreBank, when set, serves the soundtrack score's sound bank (score_bank.go) from files the
	// host keeps; the module never carries them. Nil leaves the route out.
	ScoreBank *ScoreBank
	// Versions tunes version history (Node's `versions` config); zero fields keep the defaults.
	Versions VersionOptions
}

// Handler owns its project root and sessions. Construct with NewHandler; do not copy.
type Handler struct {
	root        *os.Root
	token, base string
	lifecycle   sync.RWMutex // acquire before session.mu; never held across an SSE stream
	sessions    sync.Map     // project name -> *session
	slots       chan struct{}
	archives    chan struct{}
	routes      http.Handler
	done        chan struct{}
	closeRoot   func() error
	agent       AgentRunner
	agents      *agents
	pages       PageRenderer
	links       *links
	absRoot     string
	versions    *versions
	gitRun      GitRunner
	gitRoot     string // the projects folder's real path, when Git is on
	pending     pendingUploads
	scoreBank   *ScoreBank
}

// NewHandler opens the projects directory. Mount without stripping BasePath.
func NewHandler(opts Options) (*Handler, error) {
	base := strings.TrimRight(opts.BasePath, "/")
	if base != "" && (!strings.HasPrefix(base, "/") || path.Clean(base) != base || strings.ContainsAny(base, "?#")) {
		return nil, errors.New("invalid base path")
	}
	root, err := os.OpenRoot(opts.ProjectsDir)
	if err != nil {
		return nil, err
	}
	h := &Handler{root: root, base: base, token: strings.TrimSpace(opts.APIToken), slots: make(chan struct{}, 2), archives: make(chan struct{}, 2), done: make(chan struct{})}
	// a host's own agent may brief and lease without a runner here, so the agent state is always there
	if h.agents, err = newAgents(opts.ProjectsDir, opts.Agent != nil); err != nil {
		root.Close()
		return nil, err
	}
	h.agent = opts.Agent
	if opts.Pages != nil {
		abs, err := filepath.Abs(opts.ProjectsDir)
		if err != nil {
			root.Close()
			return nil, err
		}
		if real, err := filepath.EvalSymlinks(abs); err == nil {
			abs = real
		}
		h.pages, h.links, h.absRoot = opts.Pages, newLinks(), abs
	}
	if opts.Git != nil {
		abs, err := filepath.Abs(opts.ProjectsDir)
		if err != nil {
			root.Close()
			return nil, err
		}
		h.gitRun, h.gitRoot = opts.Git, realPath(abs)
	}
	if opts.ScoreBank != nil && opts.ScoreBank.Bank != "" {
		sb := *opts.ScoreBank
		h.scoreBank = &sb
	}
	h.versions = newVersions(opts.Versions)
	h.routes = h.handler()
	h.closeRoot = sync.OnceValue(func() error {
		close(h.done)
		h.versions.stop()
		if h.agents != nil {
			h.agents.close()
		}
		return root.Close()
	})
	return h, nil
}

// ServeHTTP accepts the original request path, including the mount prefix.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	select {
	case <-h.done:
		fail(w, http.StatusServiceUnavailable, "closed")
	default:
		h.routes.ServeHTTP(w, r)
	}
}

// Close signals event streams to stop and closes the project root. It is
// idempotent; the host remains responsible for draining its HTTP server.
func (h *Handler) Close() error { return h.closeRoot() }

// dropSession detaches the old project before its name can be reused.
// The caller holds lifecycle for writing.
func (h *Handler) dropSession(name string) {
	if value, ok := h.sessions.LoadAndDelete(name); ok {
		state := value.(*session)
		state.mu.Lock()
		defer state.mu.Unlock()
		for ch := range state.listeners {
			delete(state.listeners, ch)
			close(ch)
		}
	}
}
