package design

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Earlier versions of a doc's tabs (apps/server/src/history.ts,
// .design/docs-history.md), in Node's layout: before a write replaces
// `tabs/<id>.md` the text it replaces is kept under `.history/tabs__<id>.md/`,
// at most one per minute and the newest 40; a delete marker `.deleted.json`
// beside them lets the tabs panel list and restore a deleted tab.

const (
	tabKeep  = 40
	tabEvery = time.Minute
)

var (
	tabWatched  = regexp.MustCompile(`^tabs/[^/]+\.md$`)
	tabIDOK     = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	tabSnapID   = regexp.MustCompile(`^[0-9TZ-]+$`)
	tabStampEnd = regexp.MustCompile(`-(\d{2})-(\d{2})-(\d{3})Z$`)
)

func tabDir(rel string) string { return strings.ReplaceAll(rel, "/", "__") }

func tabStamp(name string) string {
	return tabStampEnd.ReplaceAllString(strings.TrimSuffix(name, ".md"), ":$1:$2.$3Z")
}

// tabSnapshot keeps `before` when the last copy is not fresh (always with
// force). History is a convenience: it never fails a write.
func tabSnapshot(dir *os.Root, rel string, before any, next string) {
	text, ok := before.(string)
	if !ok || text == next {
		return
	}
	keepTab(dir, rel, text, false)
}

func keepTab(dir *os.Root, rel, before string, force bool) {
	if strings.TrimSpace(before) == "" || !tabWatched.MatchString(rel) {
		return
	}
	history, err := historyRoot(dir, true)
	if err != nil {
		return
	}
	defer history.Close()
	sub := tabDir(rel)
	if err := history.Mkdir(sub, 0700); err != nil && !os.IsExist(err) {
		return
	}
	names := tabSnapshots(history, sub)
	if len(names) > 0 {
		last := names[len(names)-1]
		if at, err := time.Parse(time.RFC3339Nano, tabStamp(last)); !force && err == nil && time.Since(at) < tabEvery {
			return
		}
		if b, err := read(history, sub+"/"+last, maxText); err == nil && string(b) == before {
			return
		}
	}
	name := time.Now().UTC().Format("2006-01-02T15-04-05-000Z") + ".md"
	for _, n := range names {
		if n == name {
			return
		}
	}
	if replace(history, sub+"/"+name, before) != nil {
		return
	}
	for _, old := range names[:max(0, len(names)+1-tabKeep)] {
		history.Remove(sub + "/" + old)
	}
}

// tabSnapshots lists a tab's kept texts, oldest first.
func tabSnapshots(history *os.Root, sub string) []string {
	entries, err := fs.ReadDir(history.FS(), sub)
	if err != nil {
		return nil
	}
	names := []string{}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".md") && e.Type().IsRegular() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	return names
}

type tabEntry struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Parent string `json:"parent,omitempty"`
}

type deletedTab struct {
	ID    string     `json:"id"`
	Title string     `json:"title"`
	At    string     `json:"at"`
	Index int        `json:"index"`
	Tabs  []tabEntry `json:"tabs"`
}

func plainTabs(raw any) []tabEntry {
	list, _ := raw.([]any)
	out := []tabEntry{}
	for _, item := range list {
		t, _ := item.(map[string]any)
		id, ok1 := t["id"].(string)
		title, ok2 := t["title"].(string)
		if !ok1 || !ok2 {
			continue
		}
		parent, _ := t["parent"].(string)
		out = append(out, tabEntry{id, title, parent})
	}
	return out
}

func (h *Handler) serveTabHistory(w http.ResponseWriter, r *http.Request, dir *os.Root, state *session) {
	rel := r.URL.Query().Get("path")
	state.mu.Lock()
	defer state.mu.Unlock()
	switch r.Pattern {
	case "GET /api/projects/{p}/history":
		out := []object{}
		if tabWatched.MatchString(rel) {
			if history, err := historyRoot(dir, false); err == nil {
				names := tabSnapshots(history, tabDir(rel))
				history.Close()
				for i := len(names) - 1; i >= 0; i-- {
					id := strings.TrimSuffix(names[i], ".md")
					out = append(out, object{"id": id, "at": tabStamp(names[i])})
				}
			}
		}
		reply(w, 200, out)
	case "POST /api/projects/{p}/history":
		// keep the tab as it is now (a restore is about to replace it)
		if tabWatched.MatchString(rel) && checkPath(dir, rel) == nil {
			if cur, err := current(dir, rel); err == nil && cur != nil {
				keepTab(dir, rel, cur.Content, true)
			}
		}
		reply(w, 200, object{"ok": true})
	case "GET /api/projects/{p}/history/item":
		id := r.URL.Query().Get("id")
		if tabWatched.MatchString(rel) && tabSnapID.MatchString(id) {
			if history, err := historyRoot(dir, false); err == nil {
				b, err := read(history, tabDir(rel)+"/"+id+".md", maxText)
				history.Close()
				if err == nil {
					reply(w, 200, object{"content": string(b)})
					return
				}
			}
		}
		fail(w, 404, "versionMissing")
	case "GET /api/projects/{p}/history/deleted":
		reply(w, 200, listDeleted(dir))
	case "POST /api/projects/{p}/history/deleted":
		var body struct {
			Index any `json:"index"`
			Tabs  any `json:"tabs"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body) != nil {
			fail(w, 400, "badRequest")
			return
		}
		id := strings.TrimSuffix(strings.TrimPrefix(rel, "tabs/"), ".md")
		tabs := plainTabs(body.Tabs)
		index, _ := body.Index.(float64)
		if tabWatched.MatchString(rel) && tabIDOK.MatchString(id) && len(tabs) > 0 {
			if history, err := historyRoot(dir, true); err == nil {
				sub := tabDir(rel)
				if err := history.Mkdir(sub, 0700); err == nil || os.IsExist(err) {
					b, _ := json.Marshal(object{"at": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), "index": int(index), "tabs": tabs})
					replace(history, sub+"/.deleted.json", string(b))
				}
				history.Close()
			}
		}
		reply(w, 200, object{"ok": true})
	case "DELETE /api/projects/{p}/history/deleted":
		if tabWatched.MatchString(rel) {
			if history, err := historyRoot(dir, false); err == nil {
				history.Remove(tabDir(rel) + "/.deleted.json")
				history.Close()
			}
		}
		reply(w, 200, object{"ok": true})
	}
}

// listDeleted lists tabs whose files are gone but whose history still holds a delete marker, newest first.
func listDeleted(dir *os.Root) []deletedTab {
	out := []deletedTab{}
	history, err := historyRoot(dir, false)
	if err != nil {
		return out
	}
	defer history.Close()
	entries, _ := fs.ReadDir(history.FS(), ".")
	for _, e := range entries {
		name := e.Name()
		if !e.IsDir() || !strings.HasPrefix(name, "tabs__") || !strings.HasSuffix(name, ".md") {
			continue
		}
		id := strings.TrimSuffix(strings.TrimPrefix(name, "tabs__"), ".md")
		if !tabIDOK.MatchString(id) {
			continue
		}
		if _, err := dir.Lstat("tabs/" + id + ".md"); err == nil {
			continue
		}
		b, err := read(history, name+"/.deleted.json", 1<<20)
		if err != nil {
			continue
		}
		var meta map[string]any
		if json.Unmarshal(b, &meta) != nil {
			continue
		}
		tabs := plainTabs(meta["tabs"])
		if len(tabs) == 0 {
			continue
		}
		title := tabs[0].Title
		if title == "" {
			title = id
		}
		at, _ := meta["at"].(string)
		index, _ := meta["index"].(float64)
		out = append(out, deletedTab{id, title, at, int(index), tabs})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out
}
