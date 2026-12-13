package design

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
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
			get("/td/api/resolve/demo")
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
			target := prefix + "file?path=" + url.QueryEscape(tc.file)
			check(t, request(h, "PUT", prefix+"file?path="+tc.other, `{"content":"x","baseVersion":null}`, "secret"), 400, "notProjectFile")
			check(t, request(h, "DELETE", prefix+"file?path="+tc.index, "", "secret"), 400, "notProjectFile")
			body := fmt.Sprintf(`{"content":"changed","baseVersion":%q}`, files[tc.file].Version)
			check(t, request(h, "PUT", target, body, "secret"), 200, version([]byte("changed")))
			check(t, request(h, "PUT", target, body, "secret"), 409, `"content":"changed"`)
			if snapshot()[tc.file].Content != "changed" {
				t.Fatal("save lost")
			}
			var cards []struct {
				Kind, Title string
				Count       int
				Preview     struct{ Kind string }
			}
			if err := json.Unmarshal(get("/td/api/projects"), &cards); err != nil || len(cards) != 1 || cards[0].Kind != tc.kind || cards[0].Preview.Kind != tc.kind || cards[0].Count != tc.count || cards[0].Title == "" {
				t.Fatalf("cards: %+v %v", cards, err)
			}
		})
	}
}
