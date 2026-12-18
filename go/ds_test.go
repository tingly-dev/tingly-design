package design

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

var isoTime = regexp.MustCompile(`"\d{4}-\d{2}-\d{2}T[0-9:.]+Z"`)

// Every step installs, checks, reads or removes a design system as Node does
// (testdata/ds.json, written by go/script/core.mjs from the Node routes):
// the same answer and the same files byte for byte, times aside.
func TestDesignSystemsMatchNode(t *testing.T) {
	root := t.TempDir()
	for from, to := range map[string]string{"tingly-design-guide-doc": "doc", "tingly-design-intro-slides": "deck", "tingly-design-system": "system"} {
		if err := os.CopyFS(filepath.Join(root, to), os.DirFS("../projects/"+from)); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	check(t, request(h, "POST", "/td/api/projects", `{"name":"blank","title":"Deck","kind":"slides"}`, ""), 200, `"name":"blank"`)
	check(t, request(h, "GET", "/td/api/health", "", ""), 200, `"designSystems":true`)
	text, err := os.ReadFile("testdata/ds.json")
	if err != nil {
		t.Fatal(err)
	}
	var steps []struct {
		Label, Method, Path, Lang string
		Body                      any
		Status                    int
		Answer                    map[string]any
		Files                     map[string]*string
	}
	if err := json.Unmarshal(text, &steps); err != nil {
		t.Fatal(err)
	}
	for _, st := range steps {
		body := ""
		if st.Body != nil {
			b, _ := json.Marshal(st.Body)
			body = string(b)
		}
		req := httptest.NewRequest(st.Method, "/td"+st.Path, strings.NewReader(body))
		req.Header.Set("x-dc-lang", st.Lang)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		var got map[string]any
		json.Unmarshal(w.Body.Bytes(), &got)
		if rec, ok := got["record"].(map[string]any); ok {
			rec["copiedAt"] = "*"
		}
		if code, ok := got["code"]; ok {
			got = map[string]any{"code": code}
		}
		if w.Code != st.Status || !reflect.DeepEqual(got, st.Answer) {
			t.Errorf("%s: got %d %v\nwant %d %v", st.Label, w.Code, got, st.Status, st.Answer)
		}
		project := strings.Split(st.Path, "/")[3]
		for rel, want := range st.Files {
			b, err := os.ReadFile(filepath.Join(root, project, rel))
			var have *string
			if err == nil {
				s := isoTime.ReplaceAllString(string(b), `"*"`)
				have = &s
			}
			if (have == nil) != (want == nil) || have != nil && *have != *want {
				t.Errorf("%s: %s differs\n got %v\nwant %v", st.Label, rel, short(deref(have)), short(deref(want)))
			}
		}
	}
	check(t, request(h, "GET", "/td/api/projects/doc/journal", "", ""), 200, "design system WeChat installed")
}

func deref(s *string) string {
	if s == nil {
		return "<none>"
	}
	return *s
}

func TestDesignSystemRefusals(t *testing.T) {
	h := fixture(t, "")
	check(t, request(h, "POST", "/td/api/projects/demo/design-systems", `{"from":"../x"}`, ""), 400, "badDesignSystemName")
	check(t, request(h, "POST", "/td/api/projects/demo/design-systems", `{"from":"demo","look":"wechat"}`, ""), 400, "badDesignSystemName")
	check(t, request(h, "POST", "/td/api/projects/demo/design-systems", `{"from":"demo"}`, ""), 404, "notDesignSystem")
	check(t, request(h, "DELETE", "/td/api/projects/demo/design-systems?namespace=..", "", ""), 400, "badNamespace")
	check(t, request(h, "GET", "/td/api/projects/demo/design-systems/source?namespace=none", "", ""), 404, "noDesignSystem")
	check(t, request(h, "POST", "/td/api/projects/demo/design-systems/check", "", ""), 200, `"systems":[]`)
}
