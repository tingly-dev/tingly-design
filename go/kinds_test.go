package design

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestExistingProjects(t *testing.T) {
	for _, tc := range []struct {
		kind, sample, index, file, other string
		count                            int
	}{
		{"design", "tingly-box-console-canvas", "canvas.json", "Main.dc.html", "deck.json", 5},
		{"slides", "tingly-design-intro-slides", "deck.json", "slides/cover.html", "tabs/cover.md", 8},
		{"docs", "tingly-design-guide-doc", "doc.json", "tabs/overview.md", "slides/cover.html", 5},
		{"motion", "tingly-design-motion", "motion.json", "scenes/cover.html", "files/index.html", 12},
		{"dashboard", "tingly-box-usage-dashboard", "dash.json", "files/index.html", "components/bundle.js", 4},
		{"design-system", "tingly-design-system", "design-system.json", "tokens.json", "datasets/data.json", 4},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			root := t.TempDir()
			dir := filepath.Join(root, "demo")
			if err := os.CopyFS(dir, os.DirFS("../projects/"+tc.sample)); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Dir(filepath.Join(dir, tc.other)), 0700); err != nil {
				t.Fatal(err)
			}
			// Never add a higher-priority index to the fixture.
			if tc.other != "deck.json" {
				if err := os.WriteFile(filepath.Join(dir, tc.other), []byte("private"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			h, err := NewHandler(Options{ProjectsDir: root, APIToken: "secret", BasePath: "/td"})
			if err != nil {
				t.Fatal(err)
			}
			defer h.Close()
			get := func(route string) []byte {
				w := request(h, "GET", route, "", "secret")
				check(t, w, 200, "")
				return w.Body.Bytes()
			}
			check(t, request(h, "GET", prefix+"files", "", ""), 401, "unauthorized")
			check(t, request(h, "GET", "/td/api/resolve/demo", "", "secret"), 200, `"name":"demo"`)
			snapshot := func() map[string]fileState {
				var r struct{ Files map[string]fileState }
				if err := json.Unmarshal(get(prefix+"files"), &r); err != nil {
					t.Fatal(err)
				}
				return r.Files
			}
			files := snapshot()
			if files[tc.index].Content == "" || files[tc.file].Content == "" || files[tc.other].Content != "" {
				t.Fatal("wrong snapshot scope")
			}
			var cards []struct {
				Kind, Title string
				Count       int
				Preview     struct{ Kind string }
			}
			if err := json.Unmarshal(get("/td/api/projects"), &cards); err != nil || len(cards) != 1 || cards[0].Kind != tc.kind || cards[0].Preview.Kind != tc.kind || cards[0].Count != tc.count || cards[0].Title == "" {
				t.Fatalf("cards: %+v %v", cards, err)
			}
			target := prefix + "file?path=" + url.QueryEscape(tc.file)
			check(t, request(h, "PUT", prefix+"file?path="+tc.other, `{"content":"x","baseVersion":null}`, "secret"), 400, "notProjectFile")
			check(t, request(h, "DELETE", prefix+"file?path="+tc.index, "", "secret"), 400, "notProjectFile")
			body := fmt.Sprintf(`{"content":"changed","baseVersion":%q}`, files[tc.file].Version)
			check(t, request(h, "PUT", target, body, "secret"), 200, version([]byte("changed")))
			check(t, request(h, "PUT", target, body, "secret"), 409, `"content":"changed"`)
			if snapshot()[tc.file].Content != "changed" {
				t.Fatal("save lost")
			}

		})
	}
}

func TestKindBoundaries(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{"ordinary", "alias", "mixed", "mixed/slides"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{"ordinary/README.md", "mixed/doc.json", "mixed/deck.json", "mixed/slides/dash.json", "mixed/slides/leak.html", "mixed/.go-journal.jsonl"} {
		if err := os.WriteFile(filepath.Join(root, file), []byte(`{}`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink("../mixed/doc.json", filepath.Join(root, "alias", "doc.json")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	for _, name := range []string{"ordinary", "alias"} {
		check(t, request(h, "GET", "/api/resolve/"+name, "", ""), 404, "notFound")
	}
	w := request(h, "GET", "/api/projects/mixed/files", "", "")
	check(t, w, 200, "deck.json")
	for _, name := range []string{"doc.json", "leak.html", ".go-journal"} {
		if strings.Contains(w.Body.String(), name) {
			t.Fatalf("unexpected %s", name)
		}
	}
	for _, file := range []string{"slides/new.html", "doc.json", ".go-journal.jsonl"} {
		check(t, request(h, "PUT", "/api/projects/mixed/file?path="+file, `{"content":"no","baseVersion":null}`, ""), 400, "notProjectFile")
	}
}

func TestKindVocabulary(t *testing.T) {
	for kind, paths := range map[string][]string{
		"slides":        {"deck.css", "layouts/body.html", "uploads/linked/a1/report.dash.json", "uploads/import/demo.dc.html"},
		"motion":        {"scenes/a-b.html", "uploads/project/board.dc.html"},
		"docs":          {"comments.json", "ds/brand/tokens.json", "ds/brand/README.md"},
		"dashboard":     {"datasets/foo.json", "files/data.js", "files/theme.css"},
		"design-system": {"tokens.css", "components/Button/preview.html", "components/lib/app.js", "assets/Marks/README.md", "content.json"},
		"design":        {"content.json"},
	} {
		for _, file := range paths {
			if !tracked(kind, file) {
				t.Errorf("missing %s %s", kind, file)
			}
		}
	}
	// an adopted work's content.json, and only that name (.design/content-i18n.md §13)
	for _, kind := range indexPriority {
		if !tracked(kind, "content.json") || tracked(kind, "uploads/content.json") || tracked(kind, "content.json.bak") {
			t.Errorf("content.json in %s", kind)
		}
	}
}
