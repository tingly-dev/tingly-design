package design

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

// A host's own agent (.design/agent-host-integration.md §6.3): it asks for the
// brief a built-in run would get and holds the project with a lease while it
// works. Neither needs Options.Agent. The rules are core's (agentBrief.ts,
// agentLease.ts), run in Goja; this keeps the state and the timers.

// AgentBrief is what a host's agent starts with: the built-in run's prompt,
// system prompt and tools, the project folder and the skills folder to add.
// A host's agent must keep the boundary the brief gives (.design/agent-scope.md):
// start it with exactly SettingSources, PermissionMode, Tools, AllowedTools,
// DisallowedTools and AddDirs, and refuse, before asking anyone, every tool request Scope does not cover.
type AgentBrief struct {
	Dir          string `json:"dir"`
	Prompt       string `json:"prompt"`
	SystemPrompt string `json:"systemPrompt"`
	// SettingSources is --setting-sources: always "", and always passed, so no
	// settings file adds a permission rule or a hook (see AgentRun).
	SettingSources  string     `json:"settingSources"`
	PermissionMode  string     `json:"permissionMode"`
	Tools           []string   `json:"tools"`
	AllowedTools    []string   `json:"allowedTools"`
	DisallowedTools []string   `json:"disallowedTools"`
	AddDirs         []string   `json:"addDirs"`
	Scope           AgentScope `json:"scope"`
}

// AgentHolder names who holds a lease.
type AgentHolder struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

// ErrAgentHeld means someone else works on the project: the built-in agent, or a lease.
var ErrAgentHeld = errors.New("agentHeld")

// Brief is the brief for a request on the project, as POST P/agent/brief gives it
// (the agent answers in English unless the request is in another language).
func (h *Handler) Brief(project string, ask AgentAsk) (AgentBrief, error) {
	return h.brief(project, ask, "en")
}

func (h *Handler) brief(project string, ask AgentAsk, lang string) (AgentBrief, error) {
	if strings.TrimSpace(ask.Prompt) == "" {
		return AgentBrief{}, errors.New("promptMissing")
	}
	dir, _, err := h.openProject(project)
	if err != nil {
		return AgentBrief{}, err
	}
	kind := projectKind(dir)
	h.releaseProject(dir)
	skills, err := h.agentSkills()
	if err != nil {
		return AgentBrief{}, err
	}
	abs := h.projectPath(h.agents.absRoot, project)
	refs := h.refDirs(project)
	brief := AgentBrief{Dir: abs, AddDirs: addDirs(skills, refs)}
	err = runCore("agentBrief", h.briefInput(kind, project, abs, lang, ask, skills, refs), &brief, coreBudget)
	return brief, err
}

// briefInput is what core's agentBrief (go/script/core-entry.ts) is given for a run on the project.
func (h *Handler) briefInput(kind, project, abs, lang string, ask AgentAsk, skills string, refs []object) object {
	return object{"kind": kind, "project": project, "dir": abs, "lang": lang, "ask": ask, "refs": refs,
		"skillFile": filepath.Join(skills, ".claude", "skills", "@@SKILL@@", "SKILL.md"), "real": realDirs(abs, filepath.Join(skills, ".claude", "skills"))}
}

// addDirs are the folders a run reads besides its own: the format references, then each reference.
func addDirs(skills string, refs []object) []string {
	dirs := []string{filepath.Join(skills, ".claude", "skills")}
	for _, r := range refs {
		dirs = append(dirs, r["abs"].(string))
	}
	return dirs
}

// Lease holds the project for a host's agent in this process until release is
// called (no expiry). ErrAgentHeld while anyone else works on it.
func (h *Handler) Lease(project string, holder AgentHolder) (release func(), err error) {
	dir, _, err := h.openProject(project)
	if err != nil {
		return nil, err
	}
	h.releaseProject(dir)
	lease, err := h.takeLease(project, holder, 0)
	if err != nil {
		return nil, err
	}
	return func() { h.giveBackLease(project, lease.ID) }, nil
}

type agentLease struct {
	ID          string      `json:"id"`
	Participant AgentHolder `json:"participant"`
	ExpiresAt   int64       `json:"expiresAt"`
}

// leaseHeld says whether a host's agent holds the project now.
func (h *Handler) leaseHeld(project string) bool {
	h.agents.mu.Lock()
	defer h.agents.mu.Unlock()
	return h.liveLeases(project) > 0
}

// liveLeases sets the project's state to its live leases and its timer to the next expiry; a lease
// that ran out frees the project. Called with agents.mu held. Returns how many are held.
func (h *Handler) liveLeases(project string) int {
	a := h.agents
	var live struct {
		State struct {
			Leases []agentLease `json:"leases"`
		} `json:"state"`
		Next *int64 `json:"next"`
	}
	if runCore("leaseLive", object{"state": a.leases[project], "now": now()}, &live, coreBudget) != nil {
		return 0
	}
	h.keepLeases(project, live.State.Leases, live.Next)
	return len(live.State.Leases)
}

// keepLeases stores the project's leases, counts any that ended out of the busy set and arms the expiry timer.
func (h *Handler) keepLeases(project string, leases []agentLease, next *int64) {
	a := h.agents
	var before struct {
		Leases []agentLease `json:"leases"`
	}
	json.Unmarshal(a.leases[project], &before)
	state, _ := json.Marshal(object{"leases": leases})
	a.leases[project] = state
	if len(leases) == 0 {
		delete(a.leases, project)
	}
	for i := len(leases); i < len(before.Leases); i++ {
		// kept counted a moment, as a finished run is, so the watcher credits its last writes
		time.AfterFunc(1500*time.Millisecond, func() {
			a.mu.Lock()
			if a.active[project]--; a.active[project] <= 0 {
				delete(a.active, project)
			}
			a.mu.Unlock()
		})
	}
	if t := a.leaseAt[project]; t != nil {
		t.Stop()
		delete(a.leaseAt, project)
	}
	if next != nil {
		a.leaseAt[project] = time.AfterFunc(time.Duration(*next-now()+5)*time.Millisecond, func() {
			a.mu.Lock()
			defer a.mu.Unlock()
			h.liveLeases(project)
		})
	}
}

// takeLease takes the project for holder; ttl 0 is a lease held in this process (no expiry), else ms.
func (h *Handler) takeLease(project string, holder AgentHolder, ttl any) (agentLease, error) {
	a := h.agents
	a.mu.Lock()
	defer a.mu.Unlock()
	busy := false
	for _, r := range a.runs {
		busy = busy || r.project == project
	}
	var answer struct {
		State struct {
			Leases []agentLease `json:"leases"`
		} `json:"state"`
		Lease   *agentLease `json:"lease"`
		Refused string      `json:"refused"`
	}
	if err := runCore("leaseAcquire", object{"state": a.leases[project], "id": randomID(), "participant": holder, "ttlMs": ttl, "now": now(), "busy": busy}, &answer, coreBudget); err != nil {
		return agentLease{}, err
	}
	if answer.Lease == nil {
		h.keepLeases(project, answer.State.Leases, nil)
		h.liveLeases(project)
		return agentLease{}, ErrAgentHeld
	}
	a.active[project]++
	h.keepLeases(project, answer.State.Leases, nil)
	h.liveLeases(project)
	return *answer.Lease, nil
}

func (h *Handler) renewLease(project, id string, ttl any) (agentLease, bool) {
	a := h.agents
	a.mu.Lock()
	defer a.mu.Unlock()
	var answer struct {
		State struct {
			Leases []agentLease `json:"leases"`
		} `json:"state"`
		Lease *agentLease `json:"lease"`
	}
	if runCore("leaseRenew", object{"state": a.leases[project], "id": id, "ttlMs": ttl, "now": now()}, &answer, coreBudget) != nil {
		return agentLease{}, false
	}
	h.keepLeases(project, answer.State.Leases, nil)
	h.liveLeases(project)
	if answer.Lease == nil {
		return agentLease{}, false
	}
	return *answer.Lease, true
}

func (h *Handler) giveBackLease(project, id string) bool {
	a := h.agents
	a.mu.Lock()
	defer a.mu.Unlock()
	var answer struct {
		State struct {
			Leases []agentLease `json:"leases"`
		} `json:"state"`
		Released bool `json:"released"`
	}
	if runCore("leaseRelease", object{"state": a.leases[project], "id": id, "now": now()}, &answer, coreBudget) != nil {
		return false
	}
	h.keepLeases(project, answer.State.Leases, nil)
	h.liveLeases(project)
	return answer.Released
}

func (h *Handler) registerAgentHost(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects/{p}/agent/brief", func(w http.ResponseWriter, r *http.Request) {
		var ask AgentAsk
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&ask) != nil {
			fail(w, 400, "badRequest")
			return
		}
		if strings.TrimSpace(ask.Prompt) == "" {
			fail(w, 400, "promptMissing")
			return
		}
		for _, a := range ask.Attachments {
			if a.Name == "" || !attachedName.MatchString(a.Path) || strings.Contains(a.Path, "..") {
				fail(w, 400, "badRequest")
				return
			}
		}
		h.pending.sent(r.PathValue("p"), attachmentPaths(ask.Attachments))
		project := r.PathValue("p")
		dir, _, err := h.openProject(project)
		if err != nil {
			fail(w, 404, "notFound")
			return
		}
		h.releaseProject(dir)
		brief, err := h.brief(project, ask, agentLanguage(r))
		if err != nil {
			fail(w, 500, "writeFailed")
			return
		}
		reply(w, 200, brief)
	})
	mux.HandleFunc("POST /api/projects/{p}/agent/lease", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Participant AgentHolder `json:"participant"`
			TTL         *float64    `json:"ttlMs"`
		}
		json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body)
		project := r.PathValue("p")
		dir, _, err := h.openProject(project)
		if err != nil {
			fail(w, 404, "notFound")
			return
		}
		h.releaseProject(dir)
		var ttl any // an HTTP lease always runs out: null asks for the default
		if body.TTL != nil && *body.TTL != 0 {
			ttl = *body.TTL
		}
		lease, err := h.takeLease(project, body.Participant, ttl)
		if errors.Is(err, ErrAgentHeld) {
			fail(w, 409, "agentHeld")
			return
		}
		if err != nil {
			fail(w, 500, "writeFailed")
			return
		}
		reply(w, 200, lease)
	})
	mux.HandleFunc("POST /api/projects/{p}/agent/lease/{id}", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			TTL *float64 `json:"ttlMs"`
		}
		json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body)
		var ttl any
		if body.TTL != nil {
			ttl = *body.TTL
		}
		lease, ok := h.renewLease(r.PathValue("p"), r.PathValue("id"), ttl)
		if !ok {
			fail(w, 404, "leaseGone")
			return
		}
		reply(w, 200, lease)
	})
	mux.HandleFunc("DELETE /api/projects/{p}/agent/lease/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !h.giveBackLease(r.PathValue("p"), r.PathValue("id")) {
			fail(w, 404, "leaseGone")
			return
		}
		reply(w, 200, object{"ok": true})
	})
}

// realDirs is each folder with links resolved (as given when it cannot be):
// Claude Code matches its rules against resolved paths, so the brief names
// both forms (.design/agent-scope.md).
func realDirs(dirs ...string) []string {
	out := make([]string, len(dirs))
	for i, d := range dirs {
		out[i] = d
		if r, err := filepath.EvalSymlinks(d); err == nil {
			out[i] = r
		}
	}
	return out
}
