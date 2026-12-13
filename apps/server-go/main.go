package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"flag"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"
)

type object = map[string]any
type server struct {
	root        *os.Root
	token, base string
	sessions    sync.Map // project name -> *session
}

func main() {
	addr := flag.String("addr", "127.0.0.1:4319", "HTTP listen address")
	flag.Parse()
	root, err := os.OpenRoot(os.Getenv("DC_PROJECTS"))
	if err != nil {
		log.Fatal("DC_PROJECTS must name an existing projects directory")
	}
	defer root.Close()
	base := strings.TrimRight(os.Getenv("DC_BASE_PATH"), "/")
	if base != "" && (!strings.HasPrefix(base, "/") || path.Clean(base) != base) {
		log.Fatal("invalid DC_BASE_PATH")
	}
	s := server{root: root, token: strings.TrimSpace(os.Getenv("DC_API_TOKEN")), base: base}
	h := http.Server{Addr: *addr, Handler: s.handler(), ReadTimeout: 15 * time.Second, IdleTimeout: time.Minute}
	log.Printf("listening on %s%s", *addr, base)
	log.Fatal(h.ListenAndServe())
}

func reply(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}

func fail(w http.ResponseWriter, status int, code string) {
	reply(w, status, object{"error": code, "code": code})
}

const eventRoute = "GET /api/projects/{p}/events"

func (s *server) handler() http.Handler {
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

func (s *server) list(w http.ResponseWriter, r *http.Request) {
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
		b, err := read(dir, "canvas.json", maxIndex)
		dir.Close()
		if err != nil {
			fail(w, 422, "invalidCanvas")
			return
		}
		data, err := card(string(b))
		if err != nil {
			fail(w, 422, "invalidCanvas")
			return
		}
		data["kind"] = "design"
		data["name"] = e.Name()
		data["updatedAt"] = nil
		cards = append(cards, data)
	}
	reply(w, 200, cards)
}

func (s *server) serveProject(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, err := project(s.root, name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer dir.Close()
	value, _ := s.sessions.LoadOrStore(name, new(session))
	state := value.(*session)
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
		entries := append([]object{}, state.journal...)
		state.mu.Unlock()
		reply(w, 200, entries)
	case eventRoute:
		state.stream(w, r)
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
