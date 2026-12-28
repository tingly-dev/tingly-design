package design

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// The other work a project may consult (.design/folder-groups.md): projects a
// delegated run may read and never change. They live in the project's own
// .references.json, Node's file and format ({"paths": [absolute folders]}),
// so the standalone app and a host sharing the projects folder read the same
// list. Go keeps its folder to itself: a reference is named by the project's
// name (the request takes a name, or an absolute path into the projects
// folder), and an entry Go cannot open (a folder of projects or a project
// elsewhere, which only Node lists) is kept as it is and not shown.

const refsFile = ".references.json"
const maxRefs = 64 << 10

// refsMu serialises a project's read-modify-write of its references.
var refsMu sync.Mutex

// failParams is fail with the values the editor's wording of the code needs.
func failParams(w http.ResponseWriter, status int, code string, params object) {
	reply(w, status, object{"error": code, "code": code, "params": params})
}

// storedRefs reads the file's entries as written (nothing when there is none
// or it cannot be read, as Node reads it).
func storedRefs(h *Handler, name string) []string {
	dir, err := project(h.root, name)
	if err != nil {
		return nil
	}
	defer dir.Close()
	b, err := read(dir, refsFile, maxRefs)
	if err != nil {
		return nil
	}
	var file struct {
		Paths []any `json:"paths"`
	}
	if json.Unmarshal(b, &file) != nil {
		return nil
	}
	var out []string
	for _, p := range file.Paths {
		if s, ok := p.(string); ok && filepath.IsAbs(s) {
			out = append(out, filepath.Clean(s))
		}
	}
	return out
}

// refName is the project an absolute folder names in the projects folder
// (its parent, links resolved, is the folder), or "" when it is elsewhere.
func (h *Handler) refName(abs string) string {
	parent := filepath.Dir(abs)
	if real, err := filepath.EvalSymlinks(parent); err == nil {
		parent = real
	}
	base := filepath.Base(abs)
	if parent != h.agents.absRoot || !projectName.MatchString(base) {
		return ""
	}
	return base
}

// projectRef describes a project in the projects folder as the editor lists it.
func (h *Handler) projectRef(name string) object {
	dir, err := project(h.root, name)
	if err != nil {
		return object{"path": name, "state": "missing"}
	}
	defer dir.Close()
	return object{"path": name, "name": name, "state": "project", "kind": projectKind(dir)}
}

// listRefs is the project's references Go can name, in the file's order.
func (h *Handler) listRefs(own string) []object {
	out := []object{}
	seen := map[string]bool{own: true}
	for _, abs := range storedRefs(h, own) {
		name := h.refName(abs)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, h.projectRef(name))
	}
	return out
}

// refDirs is what a run is given of the project's references: each project
// that is still there, by its absolute folder (core's BriefReference).
func (h *Handler) refDirs(own string) []object {
	out := []object{}
	for _, r := range h.listRefs(own) {
		if r["state"] == "project" {
			out = append(out, object{"abs": h.projectPath(h.agents.absRoot, r["name"].(string)), "kind": r["kind"]})
		}
	}
	return out
}

func (h *Handler) getReferences(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, _, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	h.releaseProject(dir)
	reply(w, 200, object{"references": h.listRefs(name)})
}

func (h *Handler) putReferences(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	var req struct {
		Paths []string `json:"paths"`
	}
	if !decodeLifecycle(r.Body, &req) {
		fail(w, 400, "badRequest")
		return
	}
	dir, _, err := h.openProject(name)
	if err != nil {
		failParams(w, 404, "noProject", object{"name": name})
		return
	}
	h.releaseProject(dir)
	var names []string
	for _, p := range req.Paths {
		v := strings.TrimSpace(p)
		ref := v
		if filepath.IsAbs(v) {
			ref = h.refName(filepath.Clean(v))
		} else if !projectName.MatchString(v) {
			ref = ""
		}
		if ref == "" {
			if filepath.IsAbs(v) {
				failParams(w, 404, "noProjectInFolder", object{"path": v})
			} else {
				fail(w, 400, "badProjectName")
			}
			return
		}
		if ref == name {
			fail(w, 400, "refSelf")
			return
		}
		if h.projectRef(ref)["state"] != "project" {
			failParams(w, 404, "noProject", object{"name": ref})
			return
		}
		if !slices.Contains(names, ref) {
			names = append(names, ref)
		}
	}
	refsMu.Lock()
	err = h.writeRefs(name, names)
	refsMu.Unlock()
	if errors.Is(err, fs.ErrNotExist) {
		failParams(w, 404, "noProject", object{"name": name})
		return
	}
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	reply(w, 200, object{"references": h.listRefs(name)})
}

// writeRefs replaces the references Go names with names, keeping the entries
// it cannot open where they were.
func (h *Handler) writeRefs(own string, names []string) error {
	h.lifecycle.RLock()
	defer h.lifecycle.RUnlock()
	dir, err := project(h.root, own)
	if err != nil {
		return fs.ErrNotExist
	}
	defer dir.Close()
	paths := []string{}
	for _, abs := range storedRefs(h, own) {
		if h.refName(abs) == "" && !slices.Contains(paths, abs) {
			paths = append(paths, abs)
		}
	}
	for _, n := range names {
		paths = append(paths, filepath.Join(h.agents.absRoot, n))
	}
	b, err := json.MarshalIndent(object{"paths": paths}, "", "  ")
	if err != nil {
		return err
	}
	return replace(dir, refsFile, string(b)+"\n")
}
