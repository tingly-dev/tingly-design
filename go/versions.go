package design

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Project-level versions (apps/server/src/versions.ts, .design/version-history.md),
// on disk exactly as Node keeps them so a project moved between the two keeps
// its history: `.history/versions/<id>.json` manifests of the project's files
// by content hash, and each file's bytes once under `.history/objects/<sha256>`.
// The list logic (diff, sameness, retention, page count) is core's, run in Goja.

const (
	versionFormat   = 1
	versionKeep     = 30
	versionDays     = 30
	versionEvery    = 5 * time.Minute
	versionDebounce = 1500 * time.Millisecond
	versionObjectAt = "objects"
	versionListAt   = "versions"
	versionFileMax  = 64 << 20
)

var objectHash = regexp.MustCompile(`^[0-9a-f]{64}$`)
var versionID = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[a-z0-9]{4})?$`)

type versionFile struct {
	H string `json:"h"`
	S int64  `json:"s"`
}

type versionFiles map[string]versionFile

type manifest struct {
	Format  int          `json:"format"`
	ID      string       `json:"id"`
	At      string       `json:"at"`
	Trigger string       `json:"trigger"`
	Note    string       `json:"note,omitempty"`
	Files   versionFiles `json:"files"`
	Pages   *int         `json:"pages,omitempty"`
	Added   *int64       `json:"added,omitempty"`
}

type versionMeta struct {
	ID      string `json:"id"`
	At      string `json:"at"`
	Trigger string `json:"trigger"`
	Note    string `json:"note,omitempty"`
	Files   int    `json:"files"`
	Bytes   int64  `json:"bytes"`
	Added   *int64 `json:"added,omitempty"`
	Pages   *int   `json:"pages,omitempty"`
}

func (m *manifest) meta() versionMeta {
	var bytes int64
	for _, f := range m.Files {
		bytes += f.S
	}
	return versionMeta{m.ID, m.At, m.Trigger, m.Note, len(m.Files), bytes, m.Added, m.Pages}
}

var errVersionMissing = errors.New("versionMissing")
var errVersionFormat = errors.New("versionFormat")

// versions keeps the automatic-snapshot timers (one per project, reset by each write).
type versions struct {
	mu     sync.Mutex
	timers map[string]*time.Timer
	every  time.Duration
	wait   time.Duration
	keep   int
	days   int
}

// VersionOptions tunes version history like Node's `versions` config section
// (keep, days, everyMs, debounceMs). A zero field keeps its default: 30 versions,
// 30 days, 5 minutes between automatic snapshots, 1.5 s after the last write.
type VersionOptions struct {
	Keep     int           // automatic versions kept
	Days     int           // days an automatic version is kept
	Every    time.Duration // least time between automatic snapshots
	Debounce time.Duration // quiet time after a write before a snapshot
}

func newVersions(o VersionOptions) *versions {
	v := &versions{timers: map[string]*time.Timer{}, every: versionEvery, wait: versionDebounce, keep: versionKeep, days: versionDays}
	if o.Keep > 0 {
		v.keep = o.Keep
	}
	if o.Days > 0 {
		v.days = o.Days
	}
	if o.Every > 0 {
		v.every = o.Every
	}
	if o.Debounce > 0 {
		v.wait = o.Debounce
	}
	return v
}

func (h *Handler) registerVersions(mux *http.ServeMux) {
	for _, route := range []string{
		"GET /api/projects/{p}/versions", "POST /api/projects/{p}/versions",
		"GET /api/projects/{p}/versions/{id}", "POST /api/projects/{p}/versions/{id}/restore",
		"GET /api/projects/{p}/history", "POST /api/projects/{p}/history", "GET /api/projects/{p}/history/item",
		"GET /api/projects/{p}/history/deleted", "POST /api/projects/{p}/history/deleted", "DELETE /api/projects/{p}/history/deleted",
	} {
		mux.HandleFunc(route, h.serveVersions)
	}
}

func (h *Handler) serveVersions(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, state, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "noProject")
		return
	}
	defer h.releaseProject(dir)
	id := r.PathValue("id")
	switch r.Pattern {
	case "GET /api/projects/{p}/versions":
		state.mu.Lock()
		list := listVersions(dir, h.versions)
		state.mu.Unlock()
		reply(w, 200, list)
	case "POST /api/projects/{p}/versions":
		var body struct {
			Note any `json:"note"`
		}
		json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body)
		note, _ := body.Note.(string)
		state.mu.Lock()
		made, err := h.snapshot(dir, "manual", note, true)
		state.mu.Unlock()
		if err != nil {
			fail(w, 500, "writeFailed")
			return
		}
		reply(w, 200, object{"version": made})
	case "GET /api/projects/{p}/versions/{id}":
		state.mu.Lock()
		detail, err := versionDetail(dir, id)
		state.mu.Unlock()
		versionReply(w, detail, err)
	case "POST /api/projects/{p}/versions/{id}/restore":
		if !versionID.MatchString(id) {
			fail(w, 404, "versionMissing")
			return
		}
		if h.agentBusy(name) {
			fail(w, 409, "delegateRunning")
			return
		}
		state.mu.Lock()
		result, err := h.restore(dir, state, id)
		state.mu.Unlock()
		versionReply(w, result, err)
	default:
		h.serveTabHistory(w, r, dir, state)
	}
}

func versionReply(w http.ResponseWriter, data any, err error) {
	switch {
	case errors.Is(err, errVersionMissing):
		fail(w, 404, "versionMissing")
	case errors.Is(err, errVersionFormat):
		fail(w, 400, "versionFormat")
	case err != nil:
		fail(w, 500, "writeFailed")
	default:
		reply(w, 200, data)
	}
}

// noteWrite is told after a write or delete settles: snapshot once the burst is quiet.
func (h *Handler) noteWrite(name string) {
	v := h.versions
	v.mu.Lock()
	defer v.mu.Unlock()
	if t := v.timers[name]; t != nil {
		t.Stop()
	}
	v.timers[name] = time.AfterFunc(v.wait, func() {
		v.mu.Lock()
		delete(v.timers, name)
		v.mu.Unlock()
		h.withProject(name, func(dir *os.Root) {
			value, _ := h.sessions.LoadOrStore(name, new(session))
			state := value.(*session)
			state.mu.Lock()
			defer state.mu.Unlock()
			h.snapshot(dir, "auto", "", false)
		})
	})
}

func (v *versions) stop() {
	v.mu.Lock()
	defer v.mu.Unlock()
	for name, t := range v.timers {
		t.Stop()
		delete(v.timers, name)
	}
}

// ------------------------------------------------------------------ the store

// scanPaths lists every file a version holds: not dot files, node_modules,
// renders/ or a nested sub-project (versions.ts scanPaths).
func scanPaths(dir *os.Root) []string {
	out := []string{}
	fs.WalkDir(dir.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || name == "." {
			return nil
		}
		base := path.Base(name)
		if strings.HasPrefix(base, ".") || base == nodeModulesDir || base == rendersDir {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if !subReserved[base] {
				for _, index := range indexByKind {
					if info, err := dir.Lstat(name + "/" + index); err == nil && info.Mode().IsRegular() {
						return fs.SkipDir
					}
				}
			}
			return nil
		}
		if d.Type().IsRegular() {
			out = append(out, name)
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func hashFile(dir *os.Root, rel string) ([]byte, versionFile, error) {
	b, err := read(dir, rel, versionFileMax)
	if err != nil {
		return nil, versionFile{}, err
	}
	sum := sha256.Sum256(b)
	return b, versionFile{hex.EncodeToString(sum[:]), int64(len(b))}, nil
}

func hashProject(dir *os.Root) versionFiles {
	files := versionFiles{}
	for _, rel := range scanPaths(dir) {
		f, err := dir.Open(rel)
		if err != nil {
			continue
		}
		hash := sha256.New()
		n, err := io.Copy(hash, f)
		f.Close()
		if err == nil {
			files[rel] = versionFile{hex.EncodeToString(hash.Sum(nil)), n}
		}
	}
	return files
}

func openStore(dir *os.Root, create bool) (*os.Root, error) {
	history, err := historyRoot(dir, create)
	if err != nil {
		return nil, err
	}
	for _, sub := range []string{versionListAt, versionObjectAt} {
		if create {
			if err := history.Mkdir(sub, 0700); err != nil && !os.IsExist(err) {
				history.Close()
				return nil, err
			}
		}
	}
	return history, nil
}

// readManifests lists the versions newest first; a torn manifest is not a version.
func readManifests(dir *os.Root) []*manifest {
	history, err := historyRoot(dir, false)
	if err != nil {
		return nil
	}
	defer history.Close()
	entries, err := fs.ReadDir(history.FS(), versionListAt)
	if err != nil {
		return nil
	}
	names := []string{}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".json") && e.Type().IsRegular() {
			names = append(names, e.Name())
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	out := []*manifest{}
	for _, n := range names {
		if m := readManifestFile(history, versionListAt+"/"+n); m != nil {
			out = append(out, m)
		}
	}
	return out
}

func readManifestFile(history *os.Root, rel string) *manifest {
	b, err := read(history, rel, versionFileMax)
	if err != nil {
		return nil
	}
	var m manifest
	if json.Unmarshal(b, &m) != nil || m.ID == "" || m.Files == nil {
		return nil
	}
	return &m
}

func readManifest(dir *os.Root, id string) *manifest {
	if !versionID.MatchString(id) {
		return nil
	}
	history, err := historyRoot(dir, false)
	if err != nil {
		return nil
	}
	defer history.Close()
	return readManifestFile(history, versionListAt+"/"+id+".json")
}

func coreBool(fn string, input any) bool {
	var ok bool
	return runCore(fn, input, &ok, 2*time.Second) == nil && ok
}

// snapshot takes one version; identical to the newest (or inside the automatic
// throttle) means none. The caller holds the project's session lock.
func (h *Handler) snapshot(dir *os.Root, trigger, note string, force bool) (*versionMeta, error) {
	kind := projectKind(dir)
	if kind == "" {
		return nil, nil
	}
	manifests := readManifests(dir)
	var latest *manifest
	if len(manifests) > 0 {
		latest = manifests[0]
	}
	if trigger == "auto" && !force && latest != nil {
		if at, err := time.Parse(time.RFC3339Nano, latest.At); err == nil && time.Since(at) < h.versions.every {
			return nil, nil
		}
	}
	store, err := openStore(dir, true)
	if err != nil {
		return nil, err
	}
	defer store.Close()
	files := versionFiles{}
	texts := map[string]string{}
	var added int64
	for _, rel := range scanPaths(dir) {
		b, ent, err := hashFile(dir, rel)
		if err != nil {
			continue
		}
		files[rel] = ent
		if tracked(kind, rel) {
			texts[rel] = string(b)
		}
		object := versionObjectAt + "/" + ent.H
		if _, err := store.Lstat(object); os.IsNotExist(err) {
			if err := replace(store, object, string(b)); err != nil {
				return nil, err
			}
			added += ent.S
		}
	}
	if latest != nil && trigger != "manual" && coreBool("sameFiles", object{"a": latest.Files, "b": files}) {
		return nil, nil
	}
	var pages *int
	if err := runCore("pages", object{"kind": kind, "texts": texts}, &pages, 3*time.Second); err != nil {
		pages = nil
	}
	now := time.Now().UTC()
	at := now.Format("2006-01-02T15:04:05.000Z")
	id := strings.NewReplacer(":", "-", ".", "-").Replace(at) + "-" + strings.ToLower(rand.Text()[:4])
	runes := []rune(strings.TrimSpace(note))
	m := &manifest{Format: versionFormat, ID: id, At: at, Trigger: trigger, Note: strings.TrimSpace(string(runes[:min(200, len(runes))])), Files: files, Pages: pages, Added: &added}
	b, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	if err := replace(store, versionListAt+"/"+id+".json", string(b)); err != nil {
		return nil, err
	}
	pruneVersions(dir, store, h.versions.keep, h.versions.days)
	meta := m.meta()
	return &meta, nil
}

// pruneVersions drops the automatic versions the retention rule names, then unused objects.
func pruneVersions(dir *os.Root, store *os.Root, keep, days int) {
	manifests := readManifests(dir)
	metas := make([]versionMeta, len(manifests))
	for i, m := range manifests {
		metas[i] = m.meta()
	}
	var doomed []string
	if runCore("pruneVersions", object{"versions": metas, "now": time.Now().UnixMilli(), "keep": keep, "days": days}, &doomed, 2*time.Second) != nil || len(doomed) == 0 {
		return
	}
	for _, id := range doomed {
		if versionID.MatchString(id) {
			store.Remove(versionListAt + "/" + id + ".json")
		}
	}
	used := map[string]bool{}
	for _, m := range readManifests(dir) {
		for _, f := range m.Files {
			used[f.H] = true
		}
	}
	entries, _ := fs.ReadDir(store.FS(), versionObjectAt)
	for _, e := range entries {
		if !used[e.Name()] {
			store.Remove(versionObjectAt + "/" + e.Name())
		}
	}
}

func listVersions(dir *os.Root, cfg *versions) object {
	manifests := readManifests(dir)
	seen := map[string]bool{}
	var bytes int64
	metas := make([]versionMeta, 0, len(manifests))
	for _, m := range manifests {
		for _, f := range m.Files {
			if !seen[f.H] {
				seen[f.H] = true
				bytes += f.S
			}
		}
		metas = append(metas, m.meta())
	}
	return object{
		"versions": metas,
		"usage":    object{"bytes": bytes, "objects": len(seen)},
		"limits":   object{"keep": cfg.keep, "days": cfg.days, "everyMs": cfg.every.Milliseconds()},
	}
}

func versionDetail(dir *os.Root, id string) (object, error) {
	m := readManifest(dir, id)
	if m == nil {
		return nil, errVersionMissing
	}
	if m.Format != versionFormat {
		return nil, errVersionFormat
	}
	var changes []object
	if err := runCore("versionDiff", object{"target": m.Files, "current": hashProject(dir)}, &changes, 3*time.Second); err != nil {
		return nil, err
	}
	totals := object{"changed": 0, "added": 0, "removed": 0, "same": 0}
	for _, c := range changes {
		status, _ := c["status"].(string)
		totals[status] = totals[status].(int) + 1
	}
	if changes == nil {
		changes = []object{}
	}
	return object{"version": m.meta(), "changes": changes, "totals": totals}, nil
}

// restore writes a version forward as one change (versions.ts restoreLocked):
// the current state becomes a `before` version, files added since are removed,
// the restored state becomes a `restore` version, and the change log says so.
func (h *Handler) restore(dir *os.Root, s *session, id string) (object, error) {
	m := readManifest(dir, id)
	if m == nil {
		return nil, errVersionMissing
	}
	if m.Format != versionFormat {
		return nil, errVersionFormat
	}
	s.detachReplaced(dir)
	present := hashProject(dir)
	if coreBool("sameFiles", object{"a": m.Files, "b": present}) {
		return object{"restored": id, "backup": nil, "version": nil, "files": []object{}, "binary": 0, "same": true}, nil
	}
	if _, err := h.snapshot(dir, "before", "Before restoring "+id, true); err != nil {
		return nil, err
	}
	var backup any
	for _, old := range readManifests(dir) {
		if coreBool("sameFiles", object{"a": old.Files, "b": present}) {
			backup = old.ID
			break
		}
	}
	store, err := openStore(dir, false)
	if err != nil {
		return nil, errVersionMissing
	}
	defer store.Close()
	kind := projectKind(dir)
	type write struct {
		rel  string
		data []byte
	}
	var writes []write
	paths := make([]string, 0, len(m.Files))
	for rel := range m.Files {
		paths = append(paths, rel)
	}
	sort.Strings(paths)
	// read every object first, so a damaged store cannot half-restore
	for _, rel := range paths {
		ent := m.Files[rel]
		if present[rel].H == ent.H {
			continue
		}
		if !validEntry(rel) || checkPath(dir, rel) != nil || !objectHash.MatchString(ent.H) {
			return nil, errVersionFormat
		}
		b, err := read(store, versionObjectAt+"/"+ent.H, versionFileMax)
		if err != nil {
			return nil, errVersionMissing
		}
		writes = append(writes, write{rel, b})
	}
	files := []object{}
	binary := 0
	for _, wr := range writes {
		if tracked(kind, wr.rel) {
			var before any
			if cur, err := current(dir, wr.rel); err == nil && cur != nil {
				before = cur.Content
			}
			text := string(wr.data)
			tabSnapshot(dir, wr.rel, before, text)
			if err := replace(dir, wr.rel, text); err != nil {
				return nil, err
			}
			v := version(wr.data)
			if s.watch != nil {
				s.watch.versions[wr.rel] = v
			}
			s.publish(object{"type": "file", "path": wr.rel, "content": text, "version": v, "actor": "human"})
			files = append(files, object{"path": wr.rel, "before": before, "after": text})
		} else {
			if err := replace(dir, wr.rel, string(wr.data)); err != nil {
				return nil, err
			}
			s.publish(object{"type": "assets", "path": wr.rel})
			binary++
		}
	}
	gone := []string{}
	for rel := range present {
		if _, ok := m.Files[rel]; !ok {
			gone = append(gone, rel)
		}
	}
	sort.Strings(gone)
	for _, rel := range gone {
		if tracked(kind, rel) {
			if rel == indexByKind[kind] {
				continue
			}
			var before any
			if cur, err := current(dir, rel); err == nil && cur != nil {
				before = cur.Content
			}
			if err := dir.Remove(rel); err != nil {
				return nil, err
			}
			if s.watch != nil {
				delete(s.watch.versions, rel)
			}
			s.publish(object{"type": "delete", "path": rel, "actor": "human"})
			files = append(files, object{"path": rel, "before": before, "after": nil})
		} else {
			dir.Remove(rel)
			s.publish(object{"type": "assets", "path": rel})
			binary++
		}
	}
	s.publish(object{"type": "entries"})
	made, _ := h.snapshot(dir, "restore", "", true)
	if len(files) > 0 || binary > 0 {
		entry := newEntry("human", id, "restored version "+id, "")
		if saveJournal(dir, []journalEntry{entry}) == nil {
			s.publish(object{"type": "journal", "entry": entry})
		}
	}
	var madeID any
	if made != nil {
		madeID = made.ID
	}
	return object{"restored": id, "backup": backup, "version": madeID, "files": files, "binary": binary, "same": false}, nil
}
