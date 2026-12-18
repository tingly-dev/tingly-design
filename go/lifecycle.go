package design

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"strings"
	"time"
)

func (h *Handler) registerLifecycle(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects", h.createBlank)
	mux.HandleFunc("POST /api/projects/{p}/duplicate", h.duplicateProject)
	mux.HandleFunc("PATCH /api/projects/{p}", h.renameProject)
	mux.HandleFunc("DELETE /api/projects/{p}", h.moveToTrash)
	mux.HandleFunc("GET /api/trash", h.listTrash)
	mux.HandleFunc("POST /api/trash/{id}/restore", h.restoreProject)
}

func (h *Handler) createBlank(w http.ResponseWriter, r *http.Request) {
	req, code := parseBlank(r.Body)
	if code != "" {
		fail(w, 400, code)
		return
	}
	lang := requestLanguage(r)
	files := blankFiles(req.Kind, req.Name, req.Title, lang, req.Sides)
	if req.Template != "" {
		var made struct {
			Error string
			Files map[string]string
		}
		if err := runCore("templateFiles", object{"id": req.Template, "kind": req.Kind, "title": req.Title, "lang": lang}, &made, 3*time.Second); err != nil {
			fail(w, 500, "writeFailed")
			return
		}
		if made.Error != "" {
			fail(w, 400, made.Error)
			return
		}
		for rel := range made.Files {
			if !tracked(req.Kind, rel) {
				fail(w, 500, "writeFailed")
				return
			}
		}
		files = made.Files
	}
	h.lifecycle.Lock()
	err := publishBlank(h.root, req.Name, files)
	if err == nil {
		h.dropSession(req.Name)
	}
	h.lifecycle.Unlock()
	if errors.Is(err, fs.ErrExist) {
		fail(w, 409, "projectExists")
		return
	}
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	reply(w, 200, object{"ok": true, "name": req.Name})
}

func (h *Handler) renameProject(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Title string `json:"title"`
	}
	if !decodeLifecycle(r.Body, &req) {
		fail(w, 400, "badRequest")
		return
	}
	title := strings.Join(strings.Fields(req.Title), " ")
	if title == "" {
		fail(w, 400, "emptyTitle")
		return
	}
	status, result := h.retitle(r.PathValue("p"), title)
	reply(w, status, result)
}

func (h *Handler) retitle(name, title string) (int, object) {
	h.lifecycle.Lock()
	defer h.lifecycle.Unlock()
	dir, err := project(h.root, name)
	if err != nil {
		return 404, object{"error": "noProject", "code": "noProject"}
	}
	defer dir.Close()
	groups, err := registry(h.root, ".groups.json")
	if err != nil {
		return 500, object{"error": "readFailed"}
	}
	file := indexByKind[projectKind(dir)]
	b, err := read(dir, file, maxIndex)
	var index map[string]json.RawMessage
	if err != nil || json.Unmarshal(b, &index) != nil || index == nil {
		return 400, object{"error": "badIndex", "code": "badIndex"}
	}
	index["title"], _ = json.Marshal(title)
	next, err := json.MarshalIndent(index, "", "  ")
	if err != nil || len(next)+1 > maxIndex {
		return 400, object{"error": "badIndex", "code": "badIndex"}
	}
	text := string(next) + "\n"
	value, _ := h.sessions.LoadOrStore(name, new(session))
	status, result := value.(*session).commit(dir, file, version(b), false, update{Content: &text, Actor: "human"}, "")
	if status != 200 {
		return status, result
	}
	return 200, object{"ok": true, "groups": groups}
}

func requestLanguage(r *http.Request) string {
	lang := r.Header.Get("x-dc-lang")
	if lang == "" {
		lang = r.Header.Get("Accept-Language")
	}
	if strings.HasPrefix(strings.ToLower(lang), "zh") {
		lang = "zh"
	}
	return lang
}
