package design

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// A deck converted into a new motion piece writes exactly the files Node
// writes (testdata/convert.json, by hash) and answers the same.
func TestConvertMotionMatchesNode(t *testing.T) {
	root := t.TempDir()
	for from, to := range map[string]string{"tingly-design-intro-slides": "deck2", "tingly-design-guide-doc": "doc"} {
		if err := os.CopyFS(filepath.Join(root, to), os.DirFS("../projects/"+from)); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	text, err := os.ReadFile("testdata/convert.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Lang   string
		Path   string
		Body   any
		Status int
		Answer map[string]any
		Files  map[string]string
	}
	if err := json.Unmarshal(text, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		path := c.Path
		if path == "" {
			path = "/api/projects/deck2/convert-motion"
		}
		b, _ := json.Marshal(c.Body)
		req := httptest.NewRequest("POST", "/td"+path, strings.NewReader(string(b)))
		req.Header.Set("x-dc-lang", c.Lang)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		var got map[string]any
		json.Unmarshal(w.Body.Bytes(), &got)
		if code, ok := got["code"]; ok {
			got = map[string]any{"code": code}
		}
		if w.Code != c.Status || !reflect.DeepEqual(got, c.Answer) {
			t.Fatalf("%s %v: got %d %.400v\nwant %d %.400v", path, c.Body, w.Code, got, c.Status, c.Answer)
		}
		name, _ := got["name"].(string)
		if name == "" {
			continue
		}
		files := map[string]string{}
		fs.WalkDir(os.DirFS(filepath.Join(root, name)), ".", func(rel string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				data, _ := os.ReadFile(filepath.Join(root, name, rel))
				sum := sha256.Sum256(data)
				files[rel] = hex.EncodeToString(sum[:])
			}
			return nil
		})
		if !reflect.DeepEqual(files, c.Files) {
			t.Errorf("%s: files differ\n got %v\nwant %v", name, files, c.Files)
		}
	}
}
