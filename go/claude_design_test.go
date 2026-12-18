package design

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// Each kind's Claude Design package holds exactly Node's entries, byte for
// byte, with the same notes (testdata/claude-design.json); a dashboard's SQLite
// queries go out as their rows.
func TestClaudeDesignMatchesNode(t *testing.T) {
	root := t.TempDir()
	for from, to := range map[string]string{"tingly-box-console-canvas": "canvas", "tingly-design-intro-slides": "deck2", "tingly-design-system": "system", "tingly-box-usage-dashboard": "tingly-box-usage-dashboard", "tingly-design-guide-doc": "doc"} {
		if err := os.CopyFS(filepath.Join(root, to), os.DirFS("../projects/"+from)); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	text, err := os.ReadFile("testdata/claude-design.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Project string
		Status  int
		Code    string
		Notes   any
		Files   map[string]string
	}
	if err := json.Unmarshal(text, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		w := request(h, "GET", "/td/api/projects/"+c.Project+"/claude-design", "", "")
		if w.Code != c.Status {
			t.Fatalf("%s: %d %s", c.Project, w.Code, w.Body)
		}
		if c.Status != 200 {
			check(t, w, c.Status, c.Code)
			continue
		}
		if c.Project == "tingly-box-usage-dashboard" && !sqliteReady() {
			continue
		}
		z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
		if err != nil {
			t.Fatal(err)
		}
		files := map[string]string{}
		for _, f := range z.File {
			r, _ := f.Open()
			b, _ := io.ReadAll(r)
			r.Close()
			sum := sha256.Sum256(b)
			files[f.Name] = hex.EncodeToString(sum[:])
		}
		if !reflect.DeepEqual(files, c.Files) {
			for k, v := range c.Files {
				if files[k] != v {
					t.Errorf("%s: %s differs (%v)", c.Project, k, files[k] != "")
				}
			}
			for k := range files {
				if _, ok := c.Files[k]; !ok {
					t.Errorf("%s: extra %s", c.Project, k)
				}
			}
		}
		raw, _ := url.PathUnescape(w.Header().Get("x-dc-notes"))
		var notes any
		json.Unmarshal([]byte(raw), &notes)
		if !reflect.DeepEqual(notes, c.Notes) {
			t.Errorf("%s: notes %v, want %v", c.Project, notes, c.Notes)
		}
	}
}
