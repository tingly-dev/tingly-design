package design

import (
	"encoding/json"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Every starter template, in both languages, writes the files Node's New
// dialog writes (testdata/templates.json, from go/script/core.mjs).
func TestTemplatesMatchNode(t *testing.T) {
	root := t.TempDir()
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	text, err := os.ReadFile("testdata/templates.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		ID, Kind, Lang string
		Files          map[string]string
	}
	if err := json.Unmarshal(text, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		name := "t-" + c.ID + "-" + c.Lang
		body, _ := json.Marshal(object{"name": name, "title": "Starter", "kind": c.Kind, "template": c.ID})
		req := httptest.NewRequest("POST", "/td/api/projects", strings.NewReader(string(body)))
		req.Header.Set("x-dc-lang", c.Lang)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", name, w.Code, w.Body)
		}
		got := map[string]string{}
		fs.WalkDir(os.DirFS(filepath.Join(root, name)), ".", func(rel string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && !strings.HasPrefix(rel, ".") {
				b, _ := os.ReadFile(filepath.Join(root, name, rel))
				got[rel] = isoTime.ReplaceAllString(string(b), `"*"`)
			}
			return nil
		})
		if len(got) != len(c.Files) {
			t.Errorf("%s: files %d, want %d", name, len(got), len(c.Files))
		}
		for rel, want := range c.Files {
			if got[rel] != want {
				t.Errorf("%s: %s differs\n got %.300s\nwant %.300s", name, rel, got[rel], want)
			}
		}
	}
	check(t, request(h, "POST", "/td/api/projects", `{"name":"x","kind":"docs","template":"flowchart"}`, ""), 400, "templateKind")
	check(t, request(h, "POST", "/td/api/projects", `{"name":"x","kind":"docs","template":"nope"}`, ""), 400, "badTemplate")
}
