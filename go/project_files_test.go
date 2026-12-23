package design

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

type projectFilesFixture struct {
	Files  []string `json:"files"`
	Expect struct {
		Versions  []string `json:"versions"`
		FilesPane struct {
			Go []string `json:"go"`
		} `json:"filesPane"`
	} `json:"expect"`
}

// The same tree and listings as apps/server/test/projectFiles.test.ts: the names both walks
// skip come from one list (project_rules.json), and this test goes red when a Go walk drifts.
func TestProjectFilesListing(t *testing.T) {
	b, err := os.ReadFile("testdata/project-files.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx projectFilesFixture
	if err := json.Unmarshal(b, &fx); err != nil {
		t.Fatal(err)
	}
	abs := t.TempDir()
	for _, f := range fx.Files {
		p := filepath.Join(abs, filepath.FromSlash(f))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(abs)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()

	same := func(site string, got, want []string) {
		sort.Strings(got)
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		if string(g) != string(w) {
			t.Errorf("%s:\n got %s\nwant %s", site, g, w)
		}
	}
	same("versions scanPaths", scanPaths(root), fx.Expect.Versions)
	var pane []string
	for _, it := range resourceList(root, false) {
		pane = append(pane, it["path"].(string))
	}
	same("files pane resourceList", pane, fx.Expect.FilesPane.Go)
}
