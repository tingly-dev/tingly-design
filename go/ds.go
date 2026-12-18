package design

import (
	"encoding/json"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"time"
)

// Design systems installed into a canvas, deck or doc
// (apps/server/src/routes/designSystems.ts, .design/design-system-unified.md):
// the project keeps its own copy of tokens.json (and the font files it names)
// under ds/<folder>/ and one record in its index's designSystems. What the copy
// and the index say is core's code (core.js dsCopy / dsRecord / dsRemove); Go
// reads the sources, writes the files and tells every editor.

var dsInstallInto = map[string]string{"design": "canvas.json", "slides": "deck.json", "docs": "doc.json"}

var (
	dsNamespace   = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	dsBuiltin     = regexp.MustCompile(`^builtin:([a-z0-9][a-z0-9-]{0,63})$`)
	dsFromProject = regexp.MustCompile(`^projects/([A-Za-z0-9][A-Za-z0-9_-]{0,63})$`)
)

const dsFontMax = 32 << 20

type dsRecord struct {
	Title     string `json:"title"`
	Namespace string `json:"namespace"`
	Artifact  string `json:"artifact"`
	Version   string `json:"version"`
	CopiedAt  string `json:"copiedAt,omitempty"`
}

func (h *Handler) registerDesignSystems(mux *http.ServeMux) {
	for _, route := range []string{
		"POST /api/projects/{p}/design-systems", "DELETE /api/projects/{p}/design-systems",
		"POST /api/projects/{p}/design-systems/check", "GET /api/projects/{p}/design-systems/source",
	} {
		mux.HandleFunc(route, h.serveDesignSystems)
	}
}

func (h *Handler) serveDesignSystems(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, state, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "noProject")
		return
	}
	defer h.releaseProject(dir)
	kind := projectKind(dir)
	index, installable := dsInstallInto[kind]
	state.mu.Lock()
	defer state.mu.Unlock()
	state.detachReplaced(dir)
	switch r.Pattern {
	case "POST /api/projects/{p}/design-systems/check":
		systems := []object{}
		if installable {
			for _, rec := range h.dsRecords(dir, index) {
				src, st := h.dsSource(dir, rec)
				item := object{"namespace": rec.Namespace, "title": rec.Title, "artifact": rec.Artifact, "state": st}
				if src != nil {
					item["version"] = src.version
				}
				systems = append(systems, item)
			}
		}
		reply(w, 200, object{"systems": systems})
	case "GET /api/projects/{p}/design-systems/source":
		namespace := r.URL.Query().Get("namespace")
		if !installable {
			fail(w, 400, "installOnlyInto")
			return
		}
		if !dsNamespace.MatchString(namespace) {
			fail(w, 400, "badNamespace")
			return
		}
		for _, rec := range h.dsRecords(dir, index) {
			if rec.Namespace != namespace {
				continue
			}
			src, st := h.dsSource(dir, rec)
			if src == nil {
				fail(w, 409, "dsSourceUnavailable")
				return
			}
			reply(w, 200, object{"tokens": src.content, "version": src.version, "title": src.title, "artifact": rec.Artifact, "source": src.choice, "state": st})
			return
		}
		fail(w, 404, "noDesignSystem")
	case "DELETE /api/projects/{p}/design-systems":
		folder := r.URL.Query().Get("namespace")
		if !dsNamespace.MatchString(folder) {
			fail(w, 400, "badNamespace")
			return
		}
		if !installable {
			fail(w, 400, "notCanvasOrDeck")
			return
		}
		var next *string
		if runCore("dsRemove", object{"kind": kind, "index": readText(dir, index), "folder": folder}, &next, 2*time.Second) != nil {
			fail(w, 500, "writeFailed")
			return
		}
		if next == nil {
			fail(w, 409, "invalidJson")
			return
		}
		if err := h.serverWrite(dir, state, name, index, *next, "design system "+folder+" removed"); err != nil {
			fail(w, 500, "writeFailed")
			return
		}
		for _, file := range []string{"tokens.json", "README.md"} {
			rel := "ds/" + folder + "/" + file
			if checkPath(dir, rel) != nil {
				continue
			}
			if _, err := dir.Lstat(rel); err == nil && dir.Remove(rel) == nil {
				if state.watch != nil {
					delete(state.watch.versions, rel)
				}
				state.publish(object{"type": "delete", "path": rel, "actor": "human"})
			}
		}
		h.noteWrite(name)
		reply(w, 200, object{"ok": true})
	default:
		h.installDs(w, r, dir, state, name, kind)
	}
}

func (h *Handler) installDs(w http.ResponseWriter, r *http.Request, dir *os.Root, state *session, name, kind string) {
	var body struct {
		From *string `json:"from"`
		Look any     `json:"look"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body) != nil {
		fail(w, 400, "badRequest")
		return
	}
	if body.Look != nil && body.From != nil {
		fail(w, 400, "badDesignSystemName")
		return
	}
	input := object{"lang": requestLanguage(r)}
	var from *os.Root
	if body.Look != nil {
		input["look"] = jsString(body.Look)
	} else if body.From == nil || !projectName.MatchString(*body.From) {
		fail(w, 400, "badDesignSystemName")
		return
	}
	index, installable := dsInstallInto[kind]
	if !installable {
		fail(w, 400, "installOnlyInto")
		return
	}
	if body.From != nil {
		// lifecycle is already held for this request: open the source without taking it again
		src, err := project(h.root, *body.From)
		if err != nil || projectKind(src) != "design-system" {
			if src != nil {
				src.Close()
			}
			fail(w, 404, "notDesignSystem")
			return
		}
		defer src.Close()
		from = src
		input["fromIndex"] = readText(src, "design-system.json")
		input["fromTokens"] = readText(src, "tokens.json")
	}
	var copy struct {
		Error, Title, Folder, Content, VersionText string
		Readme, Artifact                           *string
		Fonts                                      []string
	}
	if err := runCore("dsCopy", input, &copy, 3*time.Second); err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	switch copy.Error {
	case "badLook":
		fail(w, 400, "badLook")
		return
	case "noTokens":
		fail(w, 409, "noTokens")
		return
	}
	folder := copy.Folder
	if !dsNamespace.MatchString(folder) {
		fail(w, 400, "badNamespace")
		return
	}
	rel := "ds/" + folder + "/tokens.json"
	if h.serverWrite(dir, state, name, rel, copy.Content, "") != nil {
		fail(w, 500, "writeFailed")
		return
	}
	if copy.Readme != nil {
		if h.serverWrite(dir, state, name, "ds/"+folder+"/README.md", *copy.Readme, "") != nil {
			fail(w, 500, "writeFailed")
			return
		}
	}
	copied := []string{}
	for _, file := range copy.Fonts {
		if from == nil || !validEntry(file) || checkPath(from, file) != nil {
			continue
		}
		b, err := read(from, file, dsFontMax)
		target := "ds/" + folder + "/" + file
		if err != nil || !validEntry(target) || checkPath(dir, target) != nil || replace(dir, target, string(b)) != nil {
			continue
		}
		state.publish(object{"type": "assets", "path": target})
		copied = append(copied, file)
	}
	artifact := "projects/" + derefOr(body.From)
	if copy.Artifact != nil {
		artifact = *copy.Artifact
	}
	rec := dsRecord{copy.Title, folder, artifact, version([]byte(copy.VersionText)), time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}
	input = object{"kind": kind, "index": readText(dir, index), "record": rec, "tokens": copy.Content, "copied": copied, "cover": nil}
	if kind == "slides" {
		var cover *string
		runCore("deckCover", object{"index": input["index"]}, &cover, time.Second)
		if cover != nil && checkPath(dir, *cover) == nil {
			input["cover"] = readText(dir, *cover)
		}
	}
	var plan struct {
		Error string
		Index *string
		Cover *struct{ Path, Content string }
	}
	if err := runCore("dsRecord", input, &plan, 3*time.Second); err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	if plan.Error != "" || plan.Index == nil {
		fail(w, 409, "invalidJson")
		return
	}
	if h.serverWrite(dir, state, name, index, *plan.Index, "design system "+copy.Title+" installed") != nil {
		fail(w, 500, "writeFailed")
		return
	}
	if plan.Cover != nil && tracked(kind, plan.Cover.Path) && checkPath(dir, plan.Cover.Path) == nil {
		if h.serverWrite(dir, state, name, plan.Cover.Path, plan.Cover.Content, "starter cover painted from "+copy.Title) != nil {
			fail(w, 500, "writeFailed")
			return
		}
	}
	h.noteWrite(name)
	reply(w, 200, object{"record": rec, "fonts": copied})
}

func derefOr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// readText is a tracked text file's content, or nil when it is not there.
func readText(dir *os.Root, rel string) any {
	if checkPath(dir, rel) != nil {
		return nil
	}
	cur, err := current(dir, rel)
	if err != nil || cur == nil {
		return nil
	}
	return cur.Content
}

func (h *Handler) dsRecords(dir *os.Root, index string) []dsRecord {
	var records []dsRecord
	runCore("dsRecords", object{"index": readText(dir, index)}, &records, 2*time.Second)
	return records
}

type dsSourceFound struct {
	title, content, version string
	choice                  object
}

// dsSource reads where an installed copy came from without writing anything
// (dsSourceOf): current or changed against the copy, or missing / unreadable.
func (h *Handler) dsSource(dir *os.Root, rec dsRecord) (*dsSourceFound, string) {
	copy, _ := current(dir, "ds/"+rec.Namespace+"/tokens.json")
	copyVersion := ""
	if copy != nil {
		copyVersion = copy.Version
	}
	state := func(v string) string {
		if copyVersion == v {
			return "current"
		}
		return "changed"
	}
	if m := dsBuiltin.FindStringSubmatch(rec.Artifact); m != nil {
		var look *struct{ Content, ID string }
		if runCore("lookSource", object{"id": m[1], "title": rec.Title}, &look, 2*time.Second) != nil || look == nil {
			return nil, "unreadable"
		}
		v := version([]byte(look.Content))
		return &dsSourceFound{rec.Title, look.Content, v, object{"look": look.ID}}, state(v)
	}
	m := dsFromProject.FindStringSubmatch(rec.Artifact)
	if m == nil {
		return nil, "unreadable"
	}
	src, err := project(h.root, m[1])
	if err != nil {
		return nil, "missing"
	}
	defer src.Close()
	if projectKind(src) != "design-system" {
		return nil, "missing"
	}
	tokens, err := current(src, "tokens.json")
	if err != nil {
		return nil, "unreadable"
	}
	if tokens == nil {
		return nil, "missing"
	}
	var title string
	runCore("dsTitle", object{"index": readText(src, "design-system.json")}, &title, time.Second)
	if strings.TrimSpace(title) == "" {
		title = rec.Title
	}
	return &dsSourceFound{title, tokens.Content, tokens.Version, object{"from": m[1]}}, state(tokens.Version)
}

// serverWrite writes one project text file as the server's own change (a
// human's, like Node's writeAtomic + publish): every editor hears it, the
// watcher does not take it for an outside edit, and with a summary the change
// log records it. The caller holds the session lock.
func (h *Handler) serverWrite(dir *os.Root, s *session, name, rel, content, summary string) error {
	if !validEntry(rel) || checkPath(dir, rel) != nil || path.IsAbs(rel) {
		return os.ErrInvalid
	}
	cur, _ := current(dir, rel)
	if cur != nil && cur.Content == content {
		return nil
	}
	if cur != nil {
		tabSnapshot(dir, rel, cur.Content, content)
	}
	if err := replace(dir, rel, content); err != nil {
		return err
	}
	v := version([]byte(content))
	if s.watch != nil {
		s.watch.versions[rel] = v
	}
	s.publish(object{"type": "file", "path": rel, "content": content, "version": v, "actor": "human"})
	if summary != "" {
		entry := newEntry("human", rel, summary, v)
		if saveJournal(dir, []journalEntry{entry}) == nil {
			s.publish(object{"type": "journal", "entry": entry})
		}
	}
	return nil
}
