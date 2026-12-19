package design

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// A symbolic link directly in the projects folder that points at a project
// folder is a project named by the link, rooted at the target's real path
// (.design/project-folders.md §6), the same as the Node server.
func symlinkFixture(t *testing.T) (*Handler, string, string) {
	t.Helper()
	h := fixture(t, "")
	root := h.root.Name()
	outside := t.TempDir()
	site := filepath.Join(outside, "site")
	if err := os.CopyFS(site, os.DirFS("../projects/tingly-box-console-canvas")); err != nil {
		t.Fatal(err)
	}
	links := map[string]string{
		"ext":    site,
		"broken": filepath.Join(outside, "missing"),
		"file":   filepath.Join(site, "canvas.json"),
		"loop":   filepath.Join(root, "loop"),
		"plain":  outside,
	}
	// resolved once only: a link to another link (two hops) is not a project
	if err := os.Symlink(site, filepath.Join(outside, "hop")); err != nil {
		t.Fatal(err)
	}
	links["chain"] = filepath.Join(outside, "hop")
	links["again"] = filepath.Join(root, "ext")
	for name, target := range links {
		if err := os.Symlink(target, filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}
	return h, root, site
}

func TestSymlinkListedAndOpened(t *testing.T) {
	h, root, site := symlinkFixture(t)
	w := request(h, "GET", "/td/api/projects", "", "")
	check(t, w, 200, "")
	var cards []map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &cards); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, c := range cards {
		names = append(names, c["name"].(string))
		if c["name"] == "ext" {
			if p, _ := c["symlink"].(string); !strings.HasSuffix(p, "site") {
				t.Fatal("symlink path", c["symlink"])
			}
			if _, ok := c["path"]; ok {
				t.Fatal("a symlink is not a registered folder")
			}
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, []string{"demo", "ext"}) {
		t.Fatal(names)
	}
	for _, name := range []string{"broken", "file", "loop", "plain", "chain", "again"} {
		check(t, request(h, "GET", "/td/api/projects/"+name+"/files", "", ""), 404, "")
	}
	// nothing is written through a link that is not followed
	request(h, "PUT", "/td/api/projects/chain/file?path=Chain.dc.html", `{"content":"x","baseVersion":null}`, "")
	if _, err := os.Stat(filepath.Join(site, "Chain.dc.html")); !os.IsNotExist(err) {
		t.Fatal("wrote through a two-hop link", err)
	}
	ext := "/td/api/projects/ext/"
	check(t, request(h, "GET", ext+"files", "", ""), 200, "Main.dc.html")
	check(t, request(h, "PUT", ext+"file?path=New.dc.html", `{"content":"x","baseVersion":null}`, ""), 200, "")
	if b, err := os.ReadFile(filepath.Join(site, "New.dc.html")); err != nil || string(b) != "x" {
		t.Fatal(string(b), err)
	}
	if info, err := os.Lstat(filepath.Join(root, "ext")); err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatal("the link was replaced", err)
	}
}

func TestSymlinkRelative(t *testing.T) {
	h, root, site := symlinkFixture(t)
	rel, err := filepath.Rel(root, site)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(rel, filepath.Join(root, "rel")); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "GET", "/td/api/projects/rel/files", "", ""), 200, "Main.dc.html")
}

func TestSymlinkInsideStaysConfined(t *testing.T) {
	h, _, site := symlinkFixture(t)
	secret := filepath.Join(filepath.Dir(site), "secret.png")
	if err := os.WriteFile(secret, []byte("secret"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(site, "uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, filepath.Join(site, "uploads", "leak.png")); err != nil {
		t.Fatal(err)
	}
	if w := request(h, "GET", "/td/api/projects/ext/raw/uploads/leak.png", "", ""); w.Code == 200 || strings.Contains(w.Body.String(), "secret") {
		t.Fatal("an inner link left the project", w.Code)
	}
}

func TestSymlinkDuplicateCopiesIntoProjects(t *testing.T) {
	h, root, _ := symlinkFixture(t)
	check(t, request(h, "POST", "/td/api/projects/ext/duplicate", `{"name":"ext-own"}`, ""), 200, `"ext-own"`)
	info, err := os.Lstat(filepath.Join(root, "ext-own"))
	if err != nil || !info.IsDir() {
		t.Fatal("the copy is not a folder in the projects folder", err)
	}
	if _, err := os.Stat(filepath.Join(root, "ext-own", "Main.dc.html")); err != nil {
		t.Fatal(err)
	}
}

func TestSymlinkTrashMovesOnlyTheLink(t *testing.T) {
	h, root, site := symlinkFixture(t)
	// a relative link still resolves once it sits in .trash
	rel, _ := filepath.Rel(root, site)
	if err := os.Symlink(rel, filepath.Join(root, "rel")); err != nil {
		t.Fatal(err)
	}
	w := request(h, "DELETE", "/td/api/projects/rel", "", "")
	check(t, w, 200, `"id"`)
	var out struct{ ID string }
	json.Unmarshal(w.Body.Bytes(), &out)
	if _, err := os.Lstat(filepath.Join(root, "rel")); !os.IsNotExist(err) {
		t.Fatal("the link is still there", err)
	}
	if _, err := os.Stat(filepath.Join(site, "canvas.json")); err != nil {
		t.Fatal("the target was touched", err)
	}
	check(t, request(h, "GET", "/td/api/trash", "", ""), 200, out.ID)
	check(t, request(h, "POST", "/td/api/trash/"+out.ID+"/restore", "", ""), 200, `"name":"rel"`)
	if info, err := os.Lstat(filepath.Join(root, "rel")); err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatal("not restored as a link", err)
	}
	check(t, request(h, "GET", "/td/api/projects/rel/files", "", ""), 200, "Main.dc.html")
}
