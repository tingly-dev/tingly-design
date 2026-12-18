package design

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func dashboardFixture(t *testing.T) *Handler {
	t.Helper()
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "dash"), os.DirFS("../projects/tingly-box-usage-dashboard")); err != nil {
		t.Fatal(err)
	}
	if err := os.CopyFS(filepath.Join(root, "demo"), os.DirFS("../projects/tingly-box-console-canvas")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h
}

// Every case answers as Node's connector does (testdata/query.json, written
// by go/script/core.mjs from apps/server/src/connectors.ts).
func TestQueryMatchesNode(t *testing.T) {
	if !sqliteReady() {
		t.Skip("SQLite needs cgo")
	}
	h := dashboardFixture(t)
	check(t, request(h, "GET", "/td/api/health", "", ""), 200, `"query":true`)
	text, err := os.ReadFile("testdata/query.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Tool    string         `json:"tool"`
		Args    map[string]any `json:"args"`
		Params  map[string]any `json:"params"`
		OK      bool           `json:"ok"`
		Answer  any            `json:"answer"`
		State   string         `json:"state"`
		Message string         `json:"message"`
	}
	if err := json.Unmarshal(text, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		body, _ := json.Marshal(object{"connector": "sqlite", "tool": c.Tool, "args": c.Args, "params": c.Params})
		w := request(h, "POST", "/td/api/projects/dash/query", string(body), "")
		var got struct {
			OK      bool   `json:"ok"`
			Answer  any    `json:"answer"`
			State   string `json:"state"`
			Message string `json:"message"`
			MS      *int   `json:"ms"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got.MS == nil {
			t.Fatalf("%s: %d %s", c.Args["sql"], w.Code, w.Body)
		}
		if got.OK != c.OK || got.State != c.State || got.Message != c.Message || !reflect.DeepEqual(got.Answer, c.Answer) {
			t.Errorf("%v %v\n got %+v\nwant %+v", c.Tool, c.Args, got, c)
		}
	}
}

func TestQueryRefusals(t *testing.T) {
	h := dashboardFixture(t)
	check(t, request(h, "POST", "/td/api/projects/demo/query", `{"connector":"sqlite","tool":"query","args":{}}`, ""), 400, "notDashboard")
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"sqlite","tool":"query"}`, ""), 400, "argsMissing")
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"sqlite","tool":"query","args":[]}`, ""), 400, "argsMissing")
	check(t, request(h, "POST", "/td/api/projects/none/query", `{}`, ""), 404, "notFound")
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"pg","tool":"query","args":{}}`, ""), 200, `"state":"absent"`)
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"sqlite","tool":"drop","args":{}}`, ""), 200, `sqlite has no tool drop (it has query, schema)`)
	check(t, request(h, "GET", "/td/api/connectors", "", ""), 200, `"tools":["query","schema"]`)
	// a database reached through a link is not read
	if !sqliteReady() {
		return
	}
	dir := h.root.Name()
	if err := os.Symlink(filepath.Join(dir, "dash", "data", "box.db"), filepath.Join(dir, "dash", "data", "alias.db")); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"sqlite","tool":"query","args":{"db":"data/alias.db","sql":"SELECT 1"}}`, ""), 200, `no database data/alias.db`)
	// read only: the file is unchanged after any query
	before, _ := os.ReadFile(filepath.Join(dir, "dash", "data", "box.db"))
	check(t, request(h, "POST", "/td/api/projects/dash/query", `{"connector":"sqlite","tool":"query","args":{"db":"data/box.db","sql":"WITH x AS (SELECT 1) SELECT * FROM x"}}`, ""), 200, `"ok":true`)
	after, _ := os.ReadFile(filepath.Join(dir, "dash", "data", "box.db"))
	if string(before) != string(after) {
		t.Fatal("query changed the database")
	}
}
