package design

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

type object = map[string]any

func reply(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}

func fail(w http.ResponseWriter, status int, code string) {
	reply(w, status, object{"error": code, "code": code})
}

const eventRoute = "GET /api/projects/{p}/events"

func (s *Handler) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, object{
			"ok": true, "protocol": 2, "basePath": s.base, "version": "go-dev",
			"projectsDir": "", "links": false, "imageGen": false, "claudeCli": false,
			"backendCapabilities": object{
				"write": true, "events": true, "assets": s.token == "",
				"agent": false, "git": false, "export": false, "history": false,
			},
		})
	})
	mux.HandleFunc("GET /api/projects", s.list)
	s.registerLifecycle(mux)
	for _, route := range []string{
		"GET /api/resolve/{p}", "GET /api/projects/{p}/files",
		"GET /api/projects/{p}/journal", eventRoute,
		"PUT /api/projects/{p}/file", "DELETE /api/projects/{p}/file",
		"GET /api/projects/{p}/raw/{rel...}",
	} {
		mux.HandleFunc(route, s.serveProject)
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fail(w, 404, "notFound") })
	return http.StripPrefix(s.base, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if s.token != "" {
			auth := r.Header.Get("Authorization")
			scheme, given, _ := strings.Cut(auth, " ")
			if !strings.EqualFold(scheme, "Bearer") {
				given = ""
			}
			if auth == "" {
				if _, pattern := mux.Handler(r); pattern == eventRoute {
					given = r.URL.Query().Get("token")
				}
			}
			if subtle.ConstantTimeCompare([]byte(given), []byte(s.token)) != 1 {
				fail(w, 401, "unauthorized")
				return
			}
		}
		mux.ServeHTTP(w, r)
	}))
}

func (s *Handler) list(w http.ResponseWriter, r *http.Request) {
	s.lifecycle.RLock()
	defer s.lifecycle.RUnlock()
	entries, err := fs.ReadDir(s.root.FS(), ".")
	if err != nil {
		fail(w, 500, "readFailed")
		return
	}
	cards := []object{}
	for _, e := range entries {
		dir, err := project(s.root, e.Name())
		if err != nil {
			continue
		}
		data, err := s.projectCard(dir, e.Name())
		dir.Close()
		if err != nil {
			continue
		}
		cards = append(cards, data)
	}
	reply(w, 200, cards)
}

// openProject pins the name until releaseProject. Never reacquire lifecycle
// from within a project operation (including while holding session.mu).
func (s *Handler) openProject(name string) (*os.Root, *session, error) {
	s.lifecycle.RLock()
	dir, err := project(s.root, name)
	if err != nil {
		s.lifecycle.RUnlock()
		return nil, nil, err
	}
	value, _ := s.sessions.LoadOrStore(name, new(session))
	return dir, value.(*session), nil
}

func (s *Handler) releaseProject(dir *os.Root) {
	dir.Close()
	s.lifecycle.RUnlock()
}

func (s *Handler) serveProject(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, state, err := s.openProject(name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	if r.Pattern == eventRoute {
		ch, err := state.subscribe(s, name, dir)
		s.releaseProject(dir)
		if err != nil {
			fail(w, 500, "readFailed")
			return
		}
		state.stream(w, r, s.done, ch)
		return
	}
	defer s.releaseProject(dir)
	switch r.Pattern {
	case "GET /api/resolve/{p}":
		reply(w, 200, object{"name": name})
	case "GET /api/projects/{p}/files":
		state.mu.Lock()
		data, err := files(dir)
		state.mu.Unlock()
		if err != nil {
			fail(w, 500, "readFailed")
			return
		}
		reply(w, 200, object{"files": data})
	case "GET /api/projects/{p}/journal":
		state.mu.Lock()
		entries, err := loadJournal(dir)
		state.mu.Unlock()
		if err != nil {
			fail(w, 500, "readFailed")
			return
		}
		reply(w, 200, entries)
	case "GET /api/projects/{p}/raw/{rel...}":
		raw(w, r, dir)
	default:
		state.write(w, r, dir)
	}
}

func raw(w http.ResponseWriter, r *http.Request, dir *os.Root) {
	name := r.PathValue("rel")
	if !mediaName.MatchString(name) || checkPath(dir, name) != nil {
		fail(w, 404, "notFound")
		return
	}
	data, err := read(dir, name, 32<<20)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
	w.Header().Set("ETag", `"`+version(data)+`"`)
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
}
