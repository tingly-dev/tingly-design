package design

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDuplicateProjects(t *testing.T) {
	root := t.TempDir()
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", APIToken: "secret"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	check(t, request(h, "GET", "/td/api/health", "", "secret"), 200, `"duplicateProject":true`)
	for kind, sample := range map[string]string{"design": "tingly-box-console-canvas", "slides": "tingly-design-intro-slides", "docs": "tingly-design-guide-doc", "motion": "tingly-design-motion", "design-system": "tingly-design-system", "dashboard": "tingly-box-usage-dashboard"} {
		t.Run(kind, func(t *testing.T) {
			src := filepath.Join(root, kind)
			if err := os.CopyFS(src, os.DirFS("../projects/"+sample)); err != nil {
				t.Fatal(err)
			}
			keep := []string{"uploads/test.png", "fonts/copy.woff2", "assets/logo.jpg"}
			if kind == "docs" {
				keep = append(keep, "ds/test/tokens.json", "ds/test/README.md", "ds/test/assets/a.png", "ds/test/fonts/f.ttf")
			}
			if kind == "dashboard" {
				keep = append(keep, "data/report.csv")
			}
			skip := []string{".git/config", ".claude-session.json", ".transcript.jsonl", ".history/go-journal.json", ".env", ".references.json", "uploads/.secrets.json", "uploads/credentials.json", "uploads/nested/doc.json", "uploads/nested/photo.png", "renders/a.dc.html", "node_modules/a.dc.html"}
			for _, f := range append(keep, skip...) {
				path := filepath.Join(src, f)
				if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(f), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.Symlink("test.png", filepath.Join(src, "uploads/link.png")); err != nil {
				t.Fatal(err)
			}
			base := "/td/api/projects/" + kind
			check(t, request(h, "POST", base+"/duplicate", "", ""), 401, "unauthorized")
			check(t, request(h, "POST", base+"/duplicate", "", "secret"), 200, `"name":"`+kind+`-copy"`)
			dst := src + "-copy"
			for _, f := range keep {
				if b, e := os.ReadFile(filepath.Join(dst, f)); e != nil || string(b) != f {
					t.Fatal(f, e)
				}
			}
			for _, f := range append(skip, "uploads/link.png") {
				if _, e := os.Lstat(filepath.Join(dst, f)); !os.IsNotExist(e) {
					t.Fatal("leaked", f, e)
				}
			}
			check(t, request(h, "GET", base+"-copy/journal", "", "secret"), 200, "[]")
			snapshot := func(p string) map[string]fileState {
				w := request(h, "GET", p+"/files", "", "secret")
				check(t, w, 200, "")
				var data struct{ Files map[string]fileState }
				if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil {
					t.Fatal(err)
				}
				return data.Files
			}
			orig, copy := snapshot(base), snapshot(base+"-copy")
			index := indexByKind[kind]
			if !strings.Contains(copy[index].Content, " (copy)") {
				t.Fatal("wrong title")
			}
			for path, f := range orig {
				// a system's generated files name its title, which the copy changed: opening rebuilds them
				rebuilt := kind == "design-system" && (path == "tokens.css" || path == "manifest.json")
				if path != index && path != "renders/a.dc.html" && !rebuilt && copy[path] != f {
					t.Fatal("missing", path)
				}
			}
			check(t, request(h, "PATCH", base+"-copy", `{"title":"Changed"}`, "secret"), 200, "ok")
			if snapshot(base)[index] != orig[index] || !strings.Contains(snapshot(base + "-copy")[index].Content, "Changed") {
				t.Fatal("not independent")
			}
		})
	}
}

func TestDuplicateConflicts(t *testing.T) {
	h := fixture(t, "")
	const route = prefix + "duplicate"
	for _, body := range []string{`null`, `[]`, `{"name":null}`, `{"name":"../escape"}`, `{"path":"host"}`, `{"name":""}`} {
		check(t, request(h, "POST", route, body, ""), 400, "")
	}
	if err := h.root.WriteFile(".links.json", []byte(`{"demo-copy":"elsewhere"}`), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", route, `{"name":"demo-copy"}`, ""), 409, "projectExists")
	check(t, request(h, "POST", route, `{"name":"demo"}`, ""), 409, "projectExists")
	done := make(chan *httptest.ResponseRecorder, 4)
	for range 4 {
		go func() { done <- request(h, "POST", route, "{}", "") }()
	}
	for range 4 {
		check(t, <-done, 200, "demo-copy-")
	}
	for i := 2; i <= 5; i++ {
		if _, err := h.root.Stat(fmt.Sprintf("demo-copy-%d/canvas.json", i)); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.root.WriteFile("demo/canvas.json", []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", route, `{"name":"broken"}`, ""), 400, "badIndex")
	entries, err := fs.ReadDir(h.root.FS(), ".")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if e.Name() == "broken" || strings.HasPrefix(e.Name(), ".duplicate-") {
			t.Fatal(e.Name())
		}
	}
}

func TestDuplicatePrivateFiles(t *testing.T) {
	h := fixture(t, "")
	for _, file := range []string{"demo/uploads/author.png", "demo/uploads/api-key.txt", "demo/uploads/tokens.json", "demo/uploads/private-secret.json", "demo/.image.json"} {
		if err := h.root.WriteFile(file, []byte(file), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.root.Link("demo/.image.json", "demo/uploads/hard.json"); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", prefix+"duplicate", "", ""), 200, "demo-copy")
	for _, f := range []string{"api-key.txt", "tokens.json", "private-secret.json", "hard.json"} {
		if _, err := h.root.Lstat("demo-copy/uploads/" + f); !os.IsNotExist(err) {
			t.Errorf("leaked %s", f)
		}
	}
	if _, err := h.root.Stat("demo-copy/uploads/author.png"); err != nil {
		t.Fatal(err)
	}
	if err := h.root.Link("demo/.image.json", "demo/private.dc.html"); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", prefix+"duplicate", "", ""), 500, "writeFailed")
	if _, err := h.root.Stat("demo-copy-2"); !os.IsNotExist(err) {
		t.Fatal("partial copy")
	}
	if err := h.root.Link("demo/canvas.json", "index.json"); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", prefix+"duplicate", "", ""), 404, "noProject")
}

func TestDuplicateScopeAndRollback(t *testing.T) {
	h := fixture(t, "")
	if err := h.root.Mkdir("demo/secret", 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.root.WriteFile("demo/secret/Board.dc.html", []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", prefix+"duplicate", "", ""), 500, "writeFailed")
	entries, err := fs.ReadDir(h.root.FS(), ".")
	if err != nil || len(entries) != 1 || entries[0].Name() != "demo" {
		t.Fatal(entries, err)
	}
	if b, e := h.root.ReadFile("demo/secret/Board.dc.html"); e != nil || string(b) != "original" {
		t.Fatal(e)
	}
	if err := h.root.Symlink("demo", "alias"); err != nil {
		t.Fatal(err)
	}
	// a symbolic link in the projects folder is the project it points at, with the same refusal
	check(t, request(h, "POST", "/td/api/projects/alias/duplicate", "", ""), 500, "writeFailed")
	if err := h.root.WriteFile(".links.json", []byte(`{"demo":"elsewhere"}`), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", prefix+"duplicate", "", ""), 404, "noProject")
}

func TestDuplicateNaming(t *testing.T) {
	h := fixture(t, "")
	name := strings.Repeat("x", 64)
	if err := h.root.Rename("demo", name); err != nil {
		t.Fatal(err)
	}
	first := name[:59] + "-copy"
	if err := h.root.Mkdir(first, 0700); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/td/api/projects/"+name+"/duplicate", nil)
	req.Header.Set("x-dc-lang", "zh-CN")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	second := name[:57] + "-copy-2"
	check(t, w, 200, second)
	data, e := h.root.ReadFile(second + "/canvas.json")
	var idx struct{ Title string }
	var titles map[string]string
	if e != nil || json.Unmarshal(data, &idx) != nil || json.Unmarshal(copyTitles, &titles) != nil || idx.Title != strings.ReplaceAll(titles["zh"], "{{title}}", "Tingly Box Console Canvas") {
		t.Fatal(idx, e)
	}
}
