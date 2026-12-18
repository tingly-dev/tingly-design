package design

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

type regenEvent struct{ Type, Path, Actor string }

// projectHashes is every file of a project folder (dot files aside) by sha256, as go/script/core.mjs records it.
func projectHashes(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		rel = filepath.ToSlash(rel)
		if rel != "." && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type().IsRegular() {
			b, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			out[rel] = fmt.Sprintf("%x", sha256.Sum256(b))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// A design system's generated files (tokens.css, manifest.json, the api/ cards, the README
// appendix) are rebuilt after each kind of source change exactly as Node's regenDs does
// (testdata/regen.json, written by go/script/core.mjs from the Node routes): the same files
// byte for byte and the same file events, in the same order.
func TestDesignSystemRegenMatchesNode(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "regen")
	if err := os.CopyFS(dir, os.DirFS("../projects/tingly-design-system")); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"tokens.css", "manifest.json", "api"} {
		os.RemoveAll(filepath.Join(dir, f))
	}
	os.MkdirAll(filepath.Join(dir, "api/components"), 0755)
	os.WriteFile(filepath.Join(dir, "api/components/Gone.md"), []byte("# Gone\n"), 0644)
	h, err := NewHandler(Options{ProjectsDir: root})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	pd, state, err := h.openProject("regen")
	if err != nil {
		t.Fatal(err)
	}
	ch, err := state.subscribe(h, "regen", pd)
	h.releaseProject(pd)
	if err != nil {
		t.Fatal(err)
	}
	defer state.unsubscribe(ch)

	text, err := os.ReadFile("testdata/regen.json")
	if err != nil {
		t.Fatal(err)
	}
	var steps []struct {
		Label, Method, Path string
		Body                any
		Raw                 *string
		Status              int
		Events              []regenEvent
		Files               map[string]string
	}
	if err := json.Unmarshal(text, &steps); err != nil {
		t.Fatal(err)
	}
	for _, st := range steps {
		body := ""
		if st.Raw != nil {
			body = *st.Raw
		} else if st.Body != nil {
			b, _ := json.Marshal(st.Body)
			body = string(b)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(st.Method, st.Path, strings.NewReader(body)))
		if w.Code != st.Status {
			t.Fatalf("%s: status %d %s, want %d", st.Label, w.Code, w.Body, st.Status)
		}
		events := []regenEvent{}
	drain:
		for {
			select {
			case b, ok := <-ch:
				if !ok {
					t.Fatalf("%s: the event stream was dropped", st.Label)
				}
				var e regenEvent
				json.Unmarshal(b, &e)
				if e.Type == "file" || e.Type == "delete" {
					events = append(events, e)
				}
			case <-time.After(50 * time.Millisecond):
				break drain
			}
		}
		if st.Events == nil {
			st.Events = []regenEvent{}
		}
		if !reflect.DeepEqual(events, st.Events) {
			t.Errorf("%s: events\n got %v\nwant %v", st.Label, events, st.Events)
		}
		got := projectHashes(t, dir)
		for rel, want := range st.Files {
			if got[rel] != want {
				b, _ := os.ReadFile(filepath.Join(dir, rel))
				t.Errorf("%s: %s differs (%q)", st.Label, rel, short(string(b)))
			}
		}
		for rel := range got {
			if _, ok := st.Files[rel]; !ok {
				t.Errorf("%s: %s should not be there", st.Label, rel)
			}
		}
	}
}

// An outside edit of a source (a terminal, Claude Code) is rebuilt from when the watcher sees it.
func TestDesignSystemRegenOnOutsideChange(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "sys")
	if err := os.CopyFS(dir, os.DirFS("../projects/tingly-design-system")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	check(t, request(h, "GET", "/api/projects/sys/files", "", ""), 200, `"tokens.css"`)
	pd, state, err := h.openProject("sys")
	if err != nil {
		t.Fatal(err)
	}
	ch, err := state.subscribe(h, "sys", pd)
	h.releaseProject(pd)
	if err != nil {
		t.Fatal(err)
	}
	defer state.unsubscribe(ch)
	tokens, _ := os.ReadFile(filepath.Join(dir, "tokens.json"))
	css, _ := os.ReadFile(filepath.Join(dir, "tokens.css"))
	hex := regexp.MustCompile(`#[0-9a-fA-F]{6}\b`).Find(tokens)
	if hex == nil || !strings.Contains(strings.ToLower(string(css)), strings.ToLower(string(hex))) {
		t.Fatalf("sample tokens.css should hold %s", hex)
	}
	os.WriteFile(filepath.Join(dir, "tokens.json"), []byte(strings.Replace(string(tokens), string(hex), "#123456", 1)), 0644)
	if !h.poll("sys", state, ch) {
		t.Fatal("poll stopped")
	}
	css, _ = os.ReadFile(filepath.Join(dir, "tokens.css"))
	if !strings.Contains(string(css), "#123456") {
		t.Fatal("tokens.css was not rebuilt")
	}
	var seen []regenEvent
	for len(ch) > 0 {
		var e regenEvent
		json.Unmarshal(<-ch, &e)
		if e.Type == "file" {
			seen = append(seen, e)
		}
	}
	want := []regenEvent{{"file", "tokens.json", "external"}, {"file", "tokens.css", "external"}, {"file", "api/tokens.md", "external"}}
	if !reflect.DeepEqual(seen, want) {
		t.Fatalf("events %v, want %v", seen, want)
	}
	// the rebuilt files are the server's own: the next look finds nothing new
	h.poll("sys", state, ch)
	if len(ch) != 0 {
		t.Fatalf("%d more events after the rebuild", len(ch))
	}
}
