package design

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// a 2×1 PNG header is all the handler reads
var testPNG = append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x02\x00\x00\x00\x01"), make([]byte, 16)...)

type fakePages struct {
	mu   sync.Mutex
	jobs []PageRender
	fail bool
	png  []byte
}

func (f *fakePages) RenderPage(_ context.Context, job PageRender) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.jobs = append(f.jobs, job)
	if f.fail {
		return nil, errors.New("no browser")
	}
	if f.png != nil {
		return f.png, nil
	}
	return testPNG, nil
}

func linkedFixture(t *testing.T, pages PageRenderer) (*Handler, string) {
	root := t.TempDir()
	for from, to := range map[string]string{"tingly-box-console-canvas": "canvas", "tingly-design-guide-doc": "doc", "tingly-box-usage-dashboard": "tingly-box-usage-dashboard", "tingly-design-intro-slides": "linkdeck"} {
		if err := os.CopyFS(filepath.Join(root, to), os.DirFS("../projects/"+from)); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root, Pages: pages})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h, root
}

var (
	linkedISO  = regexp.MustCompile(`"\d{4}-\d{2}-\d{2}T[0-9:.]+Z"`)
	linkedID   = regexp.MustCompile(`uploads/linked/[a-z0-9]+/`)
	linkedTime = regexp.MustCompile(`"(at|frozenAt)":\s*\d+`)
)

func linkedNorm(s string) string {
	s = linkedISO.ReplaceAllString(s, `"*"`)
	s = linkedID.ReplaceAllString(s, "uploads/linked/*/")
	return linkedTime.ReplaceAllString(s, `"$1":0`)
}

func linkedCall(h *Handler, method, path string, body any) (int, map[string]any) {
	var b []byte
	if body != nil {
		b, _ = json.Marshal(body)
	}
	req := httptest.NewRequest(method, path, strings.NewReader(string(b)))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	var got map[string]any
	json.Unmarshal(w.Body.Bytes(), &got)
	return w.Code, got
}

// Live copies, records, checks and refusals are what Node writes
// (testdata/linked.json; a picture needs a browser, so Node and this test
// both run with one that cannot draw).
func TestLinkedPagesMatchNode(t *testing.T) {
	h, root := linkedFixture(t, &fakePages{fail: true})
	text, err := os.ReadFile("testdata/linked.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Label  string
		Method string
		Path   string
		Body   any
		Status int
		Answer map[string]any
		Files  map[string]*string
		Bundle any
	}
	if err := json.Unmarshal(text, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		status, got := linkedCall(h, c.Method, c.Path, c.Body)
		if code, ok := got["code"]; ok {
			got = map[string]any{"code": code}
		}
		raw, _ := json.Marshal(got)
		json.Unmarshal([]byte(linkedNorm(string(raw))), &got)
		if status != c.Status || !reflect.DeepEqual(got, c.Answer) {
			t.Fatalf("%s: got %d %.1200v\nwant %d %.1200v", c.Label, status, got, c.Status, c.Answer)
		}
		for rel, want := range c.Files {
			data, err := os.ReadFile(filepath.Join(root, "linkdeck", rel))
			var have *string
			if err == nil {
				s := string(data)
				if !strings.HasSuffix(rel, ".dc.html") {
					s = linkedNorm(s)
				}
				have = &s
			}
			if !reflect.DeepEqual(have, want) {
				t.Errorf("%s: %s differs\n got %v\nwant %v", c.Label, rel, deref(have), deref(want))
			}
		}
		if c.Bundle != nil {
			p := got["record"].(map[string]any)["path"].(string)
			matches, _ := filepath.Glob(filepath.Join(root, "linkdeck", strings.ReplaceAll(p, "*", "*")))
			if len(matches) != 1 {
				t.Fatalf("%s: bundle %s: %v", c.Label, p, matches)
			}
			data, _ := os.ReadFile(matches[0])
			var b struct {
				Title    string         `json:"title"`
				Files    map[string]any `json:"files"`
				Datasets map[string]struct {
					State struct {
						Status string `json:"status"`
						Rows   []any  `json:"rows"`
					} `json:"state"`
					Raw any `json:"raw"`
				} `json:"datasets"`
			}
			json.Unmarshal(data, &b)
			names := []any{}
			for k := range b.Files {
				names = append(names, k)
			}
			sort.Slice(names, func(i, j int) bool { return names[i].(string) < names[j].(string) })
			sets := map[string]any{}
			for k, d := range b.Datasets {
				sets[k] = []any{d.State.Status, float64(len(d.State.Rows)), d.Raw != nil}
			}
			have := map[string]any{"title": b.Title, "files": names, "datasets": sets}
			if !reflect.DeepEqual(have, c.Bundle) {
				t.Errorf("%s: bundle\n got %v\nwant %v", c.Label, have, c.Bundle)
			}
		}
	}
}

// A picture is drawn by the host's renderer with the page's export job, kept
// under uploads/linked/, updated, taken back; a live copy gets its poster.
func TestLinkedPagesRender(t *testing.T) {
	pages := &fakePages{}
	h, root := linkedFixture(t, pages)
	status, got := linkedCall(h, "POST", "/api/projects/doc/link-page", map[string]any{"from": "linkdeck", "page": "cover"})
	if status != 200 {
		t.Fatal(status, got)
	}
	rec := got["record"].(map[string]any)
	p := rec["path"].(string)
	if rec["mode"] != "image" || !regexp.MustCompile(`^uploads/linked/[a-z0-9]{5}/cover\.png$`).MatchString(p) || !reflect.DeepEqual(got["size"], []any{2.0, 1.0}) {
		t.Fatal(got)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "doc", p)); string(b) != string(testPNG) {
		t.Fatal("picture not written")
	}
	if j := pages.jobs[0]; j.Project != "linkdeck" || j.Kind != "slides" || j.Pick != "cover" || j.Item != "png" || j.Lang != "en" || !filepath.IsAbs(j.Dir) {
		t.Fatalf("%+v", j)
	}
	if idx, _ := os.ReadFile(filepath.Join(root, "doc", "doc.json")); !strings.Contains(string(idx), `"path": "`+p+`"`) {
		t.Fatal(string(idx))
	}
	// update: drawn again; Undo puts the old bytes back
	pages.png = append(append([]byte{}, testPNG...), 'x')
	if status, got = linkedCall(h, "POST", "/api/projects/doc/link-refresh", map[string]any{"path": p}); status != 200 || got["changed"] != true {
		t.Fatal(status, got)
	}
	if status, _ = linkedCall(h, "POST", "/api/projects/doc/link-undo", map[string]any{"path": p}); status != 200 {
		t.Fatal(status)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "doc", p)); string(b) != string(testPNG) {
		t.Fatal("undo did not restore the picture")
	}
	// a motion source draws its frame; a renderer answering something else is refused
	pages.png = []byte("<html>")
	if status, got = linkedCall(h, "POST", "/api/projects/doc/link-page", map[string]any{"from": "canvas", "page": "Glow.dc.html"}); status != 502 || got["code"] != "linkRenderFailed" {
		t.Fatal(status, got)
	}
	pages.png = nil
	// live artboard in a deck: the poster is drawn beside it, and link-poster answers it
	status, got = linkedCall(h, "POST", "/api/projects/linkdeck/link-page", map[string]any{"from": "canvas", "page": "Glow.dc.html"})
	if status != 200 {
		t.Fatal(status, got)
	}
	live := got["record"].(map[string]any)
	status, got = linkedCall(h, "POST", "/api/projects/linkdeck/link-poster", map[string]any{"path": live["path"]})
	if status != 200 || got["poster"] != live["poster"] || !reflect.DeepEqual(got["size"], []any{2.0, 1.0}) {
		t.Fatal(status, got, live)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, got = linkedCall(h, "POST", "/api/projects/linkdeck/link-check", nil)
		if got["links"].([]any)[0].(map[string]any)["state"] == "current" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal(got)
		}
		time.Sleep(50 * time.Millisecond)
	}
	// the original changes: the check says so
	board := filepath.Join(root, "canvas", "Glow.dc.html")
	b, _ := os.ReadFile(board)
	os.WriteFile(board, append(b, '\n'), 0644)
	if _, got = linkedCall(h, "POST", "/api/projects/linkdeck/link-check", nil); got["links"].([]any)[0].(map[string]any)["state"] != "changed" {
		t.Fatal(got)
	}
	// the source in the trash reads as deleted
	if status, _ = linkedCall(h, "DELETE", "/api/projects/canvas", nil); status != 200 {
		t.Fatal(status)
	}
	if _, got = linkedCall(h, "POST", "/api/projects/linkdeck/link-check", nil); got["links"].([]any)[0].(map[string]any)["state"] != "deleted" {
		t.Fatal(got)
	}
}

// Without a renderer nothing changes: health says so and the routes are absent.
func TestLinkedPagesOff(t *testing.T) {
	h, _ := linkedFixture(t, nil)
	_, got := linkedCall(h, "GET", "/api/health", nil)
	if got["backendCapabilities"].(map[string]any)["linkedPages"] != false {
		t.Fatal(got)
	}
	if status, _ := linkedCall(h, "GET", "/api/projects/linkdeck/link-sources", nil); status != 404 {
		t.Fatal(status)
	}
	h2, _ := linkedFixture(t, &fakePages{})
	if _, got = linkedCall(h2, "GET", "/api/health", nil); got["backendCapabilities"].(map[string]any)["linkedPages"] != true {
		t.Fatal(got)
	}
}
