package design

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func docFixture(t *testing.T) (*Handler, string) {
	t.Helper()
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "doc"), os.DirFS("../projects/tingly-design-guide-doc")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h, filepath.Join(root, "doc")
}

func decode[T any](t *testing.T, body []byte) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(body, &v); err != nil {
		t.Fatalf("%v: %s", err, body)
	}
	return v
}

func putFile(t *testing.T, h *Handler, project, path, content string) {
	t.Helper()
	files := decode[struct {
		Files map[string]struct{ Version string }
	}](t, request(h, "GET", "/td/api/projects/"+project+"/files", "", "").Body.Bytes())
	base, _ := json.Marshal(files.Files[path].Version)
	if files.Files[path].Version == "" {
		base = []byte("null")
	}
	body, _ := json.Marshal(map[string]any{"content": content, "baseVersion": json.RawMessage(base)})
	check(t, request(h, "PUT", "/td/api/projects/"+project+"/file?path="+path, string(body), ""), 200, `"version"`)
}

type versionList struct {
	Versions []struct {
		ID, Trigger, Note string
		Files             int
		Pages             *int
	}
	Usage  struct{ Bytes, Objects int }
	Limits struct{ Keep, Days, EveryMs int }
}

func TestVersionsSaveDiffRestore(t *testing.T) {
	h, dir := docFixture(t)
	check(t, request(h, "GET", "/td/api/health", "", ""), 200, `"history":true`)
	check(t, request(h, "GET", "/td/api/projects/doc/versions", "", ""), 200, `"versions":[]`)
	made := decode[struct{ Version *struct{ ID string } }](t, request(h, "POST", "/td/api/projects/doc/versions", `{"note":"  first  "}`, "").Body.Bytes())
	if made.Version == nil || !versionID.MatchString(made.Version.ID) {
		t.Fatalf("manual version: %+v", made)
	}
	first := made.Version.ID
	list := decode[versionList](t, request(h, "GET", "/td/api/projects/doc/versions", "", "").Body.Bytes())
	if len(list.Versions) != 1 || list.Versions[0].Note != "first" || list.Versions[0].Trigger != "manual" || list.Versions[0].Pages == nil || *list.Versions[0].Pages == 0 || list.Limits.Keep != 30 || list.Limits.EveryMs != 300000 {
		t.Fatalf("list: %+v", list)
	}
	// on disk in Node's layout
	if _, err := os.Stat(filepath.Join(dir, ".history/versions", first+".json")); err != nil {
		t.Fatal(err)
	}
	// change a tab, add a picture, then look at what restoring would do
	tab := "tabs/overview.md"
	before, err := os.ReadFile(filepath.Join(dir, tab))
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, h, "doc", tab, "# Changed\n")
	os.MkdirAll(filepath.Join(dir, "uploads"), 0755)
	os.WriteFile(filepath.Join(dir, "uploads/new.png"), []byte("png"), 0644)
	detail := decode[struct {
		Changes []struct{ Path, Status string }
		Totals  map[string]int
	}](t, request(h, "GET", "/td/api/projects/doc/versions/"+first, "", "").Body.Bytes())
	if detail.Totals["changed"] != 1 || detail.Totals["removed"] != 1 {
		t.Fatalf("detail: %+v", detail)
	}
	check(t, request(h, "GET", "/td/api/projects/doc/versions/2026-01-01T00-00-00-000Z", "", ""), 404, "versionMissing")
	check(t, request(h, "GET", "/td/api/projects/doc/versions/..%2Fx", "", ""), 404, "versionMissing")
	// the tab's earlier text was kept before the write replaced it
	snaps := decode[[]struct{ ID, At string }](t, request(h, "GET", "/td/api/projects/doc/history?path="+tab, "", "").Body.Bytes())
	if len(snaps) != 1 {
		t.Fatalf("tab history: %+v", snaps)
	}
	item := decode[struct{ Content string }](t, request(h, "GET", "/td/api/projects/doc/history/item?path="+tab+"&id="+snaps[0].ID, "", "").Body.Bytes())
	if item.Content != string(before) {
		t.Fatal("tab snapshot differs")
	}

	restored := decode[struct {
		Restored, Backup, Version string
		Files                     []struct {
			Path   string
			Before *string
			After  *string
		}
		Binary int
		Same   bool
	}](t, request(h, "POST", "/td/api/projects/doc/versions/"+first+"/restore", "", "").Body.Bytes())
	if restored.Restored != first || restored.Backup == "" || restored.Version == "" || restored.Binary != 1 || len(restored.Files) != 1 || *restored.Files[0].Before != "# Changed\n" || *restored.Files[0].After != string(before) {
		t.Fatalf("restore: %+v", restored)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, tab)); string(b) != string(before) {
		t.Fatal("tab not restored")
	}
	if _, err := os.Stat(filepath.Join(dir, "uploads/new.png")); !os.IsNotExist(err) {
		t.Fatal("added picture kept")
	}
	// restoring the backup takes the project back to before the restore
	check(t, request(h, "POST", "/td/api/projects/doc/versions/"+restored.Backup+"/restore", "", ""), 200, `"same":false`)
	if b, _ := os.ReadFile(filepath.Join(dir, "uploads/new.png")); string(b) != "png" {
		t.Fatal("backup restore lost the picture")
	}
	check(t, request(h, "POST", "/td/api/projects/doc/versions/"+restored.Backup+"/restore", "", ""), 200, `"same":true`)
	check(t, request(h, "GET", "/td/api/projects/doc/journal", "", ""), 200, "restored version "+first)
	list = decode[versionList](t, request(h, "GET", "/td/api/projects/doc/versions", "", "").Body.Bytes())
	triggers := []string{}
	for _, v := range list.Versions {
		triggers = append(triggers, v.Trigger)
	}
	if strings.Join(triggers, ",") != "restore,restore,before,manual" {
		t.Fatalf("timeline: %v", triggers)
	}
}

func TestVersionsAutomaticAfterWrites(t *testing.T) {
	h, _ := docFixture(t)
	h.versions.wait = 20 * time.Millisecond
	putFile(t, h, "doc", "tabs/overview.md", "# One\n")
	putFile(t, h, "doc", "tabs/overview.md", "# Two\n")
	deadline := time.Now().Add(5 * time.Second)
	for {
		list := decode[versionList](t, request(h, "GET", "/td/api/projects/doc/versions", "", "").Body.Bytes())
		if len(list.Versions) == 1 && list.Versions[0].Trigger == "auto" {
			break
		}
		if time.Now().After(deadline) || len(list.Versions) > 1 {
			t.Fatalf("auto snapshots: %+v", list)
		}
		time.Sleep(20 * time.Millisecond)
	}
	// inside the throttle a further write takes no new automatic version
	putFile(t, h, "doc", "tabs/overview.md", "# Three\n")
	time.Sleep(200 * time.Millisecond)
	if list := decode[versionList](t, request(h, "GET", "/td/api/projects/doc/versions", "", "").Body.Bytes()); len(list.Versions) != 1 {
		t.Fatalf("throttle: %+v", list)
	}
}

func TestDeletedTabs(t *testing.T) {
	h, dir := docFixture(t)
	tab := "tabs/overview.md"
	check(t, request(h, "POST", "/td/api/projects/doc/history?path="+tab, "", ""), 200, `"ok":true`)
	os.Remove(filepath.Join(dir, tab))
	check(t, request(h, "POST", "/td/api/projects/doc/history/deleted?path="+tab, `{"index":2,"tabs":[{"id":"overview","title":"Overview","x":1},{"id":"sub","title":"Sub","parent":"overview"}]}`, ""), 200, `"ok":true`)
	check(t, request(h, "GET", "/td/api/projects/doc/history/deleted", "", ""), 200, `"id":"overview","title":"Overview"`)
	check(t, request(h, "GET", "/td/api/projects/doc/history/deleted", "", ""), 200, `{"id":"sub","title":"Sub","parent":"overview"}`)
	check(t, request(h, "GET", "/td/api/projects/doc/history?path="+tab, "", ""), 200, `"id":`)
	check(t, request(h, "DELETE", "/td/api/projects/doc/history/deleted?path="+tab, "", ""), 200, `"ok":true`)
	check(t, request(h, "GET", "/td/api/projects/doc/history/deleted", "", ""), 200, `[]`)
	// only tab paths have history
	check(t, request(h, "GET", "/td/api/projects/doc/history?path=doc.json", "", ""), 200, `[]`)
	check(t, request(h, "GET", "/td/api/projects/doc/history/item?path=../x.md&id=1", "", ""), 404, "versionMissing")
}

func TestVersionOptionsReachLimits(t *testing.T) {
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "doc"), os.DirFS("../projects/tingly-design-guide-doc")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", Versions: VersionOptions{Keep: 2, Days: 7, Every: time.Minute, Debounce: time.Second}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	if h.versions.wait != time.Second {
		t.Fatalf("debounce: %v", h.versions.wait)
	}
	list := decode[versionList](t, request(h, "GET", "/td/api/projects/doc/versions", "", "").Body.Bytes())
	if list.Limits.Keep != 2 || list.Limits.EveryMs != 60000 {
		t.Fatalf("limits: %+v", list.Limits)
	}
	if d := newVersions(VersionOptions{}); d.keep != 30 || d.days != 30 || d.every != 5*time.Minute || d.wait != 1500*time.Millisecond {
		t.Fatalf("defaults: %+v", d)
	}
}

// A restore leaves the project's index file alone even when the version has none:
// the index is the project's identity, and without it the restore could not be undone.
func TestRestoreKeepsIndexFile(t *testing.T) {
	h, dir := docFixture(t)
	made := decode[struct{ Version *struct{ ID string } }](t, request(h, "POST", "/td/api/projects/doc/versions", `{}`, "").Body.Bytes())
	id := made.Version.ID
	mf := filepath.Join(dir, ".history/versions", id+".json")
	var m map[string]any
	b, _ := os.ReadFile(mf)
	json.Unmarshal(b, &m)
	delete(m["files"].(map[string]any), "doc.json")
	b, _ = json.Marshal(m)
	os.WriteFile(mf, b, 0644)
	check(t, request(h, "POST", "/td/api/projects/doc/versions/"+id+"/restore", "", ""), 200, `"same":false`)
	if _, err := os.Stat(filepath.Join(dir, "doc.json")); err != nil {
		t.Fatal("restore removed the index file")
	}
}
