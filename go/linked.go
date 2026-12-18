package design

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

// Linked pages (apps/server/src/routes/linkPage.ts, .design/cross-kind-embedding.md,
// .design/go-linked-pages.md): a page of another project kept in this one as a
// copy plus an `imports` record. Go serves every route in Node's wire format;
// the rules are core's own (core.js). Only drawing a page into a PNG needs a
// browser, and that is the host's: Options.Pages. Without one the routes are
// not registered and health leaves `linkedPages` off.

// PageRenderer draws one page of a project as a PNG, the way that kind's
// Import / Export menu saves it. The host opens its own editor on the project
// (`?p=<Project>`), waits for `window.tinglyDesign`, calls `pick(Pick)` when
// Pick is set, then `run(Item)`, and returns the PNG file it gave back. The
// work stays in the editor's sandboxed frames; nothing here loosens them.
type PageRenderer interface {
	RenderPage(ctx context.Context, job PageRender) ([]byte, error)
}

// PageRender is one page to draw.
type PageRender struct {
	Project string // project name, as the editor's ?p=
	Dir     string // absolute project folder
	Kind    string // the project's kind
	Page    string // the page in it: a board file, a slide id, a tab id, or "index"
	Pick    string // what the editor shows first (tinglyDesign.pick); empty for one-page kinds
	Item    string // the Export menu item to run: png, cover or frame
	Lang    string // en or zh: the editor's language while it draws
}

const (
	linkRenderTimeout = 3 * time.Minute
	linkPNGMax        = 64 << 20
	linkStashMax      = 20
)

var linkedFolder = regexp.MustCompile(`^uploads/linked/([^/]+)/`)

type linkRecord struct {
	Path     string `json:"path"`
	From     string `json:"from"`
	Rel      string `json:"rel,omitempty"`
	Kind     string `json:"kind"`
	Page     string `json:"page"`
	Mode     string `json:"mode"`
	Poster   string `json:"poster,omitempty"`
	At       string `json:"at,omitempty"`
	CopiedAt string `json:"copiedAt"`
}

type linkFile struct {
	rel   string
	bytes []byte // nil: the file was not there
}

type linkStash struct {
	record linkRecord
	files  []linkFile
}

type posterJob struct {
	done   chan struct{}
	poster string
}

type links struct {
	render  chan struct{} // one draw at a time: each starts a browser
	mu      sync.Mutex
	stashes map[string]*linkStash
	order   []string
	posters map[string]*posterJob
}

func newLinks() *links {
	return &links{render: make(chan struct{}, 1), stashes: map[string]*linkStash{}, posters: map[string]*posterJob{}}
}

func (l *links) keep(project string, s *linkStash) {
	key := project + "\x00" + s.record.Path
	l.mu.Lock()
	defer l.mu.Unlock()
	l.drop(key)
	l.stashes[key] = s
	l.order = append(l.order, key)
	for len(l.order) > linkStashMax {
		delete(l.stashes, l.order[0])
		l.order = l.order[1:]
	}
}

func (l *links) take(project, p string) *linkStash {
	key := project + "\x00" + p
	l.mu.Lock()
	defer l.mu.Unlock()
	s := l.stashes[key]
	l.drop(key)
	return s
}

func (l *links) drop(key string) {
	delete(l.stashes, key)
	for i, k := range l.order {
		if k == key {
			l.order = append(l.order[:i], l.order[i+1:]...)
			break
		}
	}
}

func (h *Handler) registerLinks(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects/{p}/link-sources", h.linkSources)
	mux.HandleFunc("POST /api/projects/{p}/link-page", h.linkPage)
	mux.HandleFunc("POST /api/projects/{p}/link-check", h.linkCheck)
	mux.HandleFunc("POST /api/projects/{p}/link-refresh", h.linkRefresh)
	mux.HandleFunc("POST /api/projects/{p}/link-poster", h.linkPoster)
	mux.HandleFunc("POST /api/projects/{p}/link-undo", h.linkUndo)
	mux.HandleFunc("POST /api/projects/{p}/link-unlink", h.linkUnlink)
}

// pinned runs fn with project names pinned (lifecycle read lock, taken once:
// never call openProject or trashCards inside).
func (h *Handler) pinned(fn func()) {
	h.lifecycle.RLock()
	defer h.lifecycle.RUnlock()
	fn()
}

func (h *Handler) sessionOf(name string) *session {
	v, _ := h.sessions.LoadOrStore(name, new(session))
	return v.(*session)
}

func linkLang(r *http.Request) string {
	if r.Header.Get("x-dc-lang") == "zh" {
		return "zh"
	}
	return "en"
}

func readBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(v) != nil {
		fail(w, 400, "badRequest")
		return false
	}
	return true
}

// texts is Node's textFiles: the project's tracked text files. Caller holds the session lock.
func texts(dir *os.Root) map[string]string {
	all, err := files(dir)
	out := map[string]string{}
	if err != nil {
		return out
	}
	for k, v := range all {
		out[k] = v.Content
	}
	return out
}

func readTexts(dir *os.Root, s *session) map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return texts(dir)
}

func linkRecords(dir *os.Root, kind string) []linkRecord {
	var out []linkRecord
	runCore("linkRecords", object{"index": readText(dir, indexByKind[kind])}, &out, 2*time.Second)
	return out
}

func findRecord(list []linkRecord, p string) *linkRecord {
	for i := range list {
		if list[i].Path == p {
			return &list[i]
		}
	}
	return nil
}

// takenIDs: the folder ids under uploads/linked/ the records use.
func takenIDs(list []linkRecord) []string {
	out := []string{}
	for _, r := range list {
		for _, x := range []string{r.Path, r.Poster} {
			if m := linkedFolder.FindStringSubmatch(x); m != nil {
				out = append(out, m[1])
			}
		}
	}
	return out
}

type linkNames struct {
	ID       string `json:"id"`
	Stem     string `json:"stem"`
	BoardDir string `json:"boardDir"`
}

func namesFor(taken []string, stem, from, board string) linkNames {
	var n linkNames
	runCore("linkNames", object{"taken": taken, "stem": stem, "from": from, "board": board}, &n, time.Second)
	return n
}

// putIndex writes the index with the record put in (or dropped, when drop is set). Caller holds the session lock.
func (h *Handler) putIndex(dir *os.Root, s *session, name, kind string, rec linkRecord, drop bool, summary string) error {
	index := readText(dir, indexByKind[kind])
	var text *string
	var err error
	if drop {
		err = runCore("linkDrop", object{"index": index, "path": rec.Path}, &text, 2*time.Second)
	} else {
		err = runCore("linkPut", object{"index": index, "record": rec}, &text, 2*time.Second)
	}
	if err != nil {
		return err
	}
	if text == nil {
		return errors.New("invalidJson")
	}
	return h.serverWrite(dir, s, name, indexByKind[kind], *text, summary)
}

// putBytes writes a picture over whatever was there, whole. Caller holds the session lock.
func putBytes(dir *os.Root, s *session, rel string, data []byte) error {
	if !validEntry(rel) || checkPath(dir, rel) != nil {
		return fs.ErrInvalid
	}
	if err := dir.MkdirAll(path.Dir(rel), 0755); err != nil {
		return err
	}
	tmp := path.Dir(rel) + "/.upload-" + rand.Text()
	if err := dir.WriteFile(tmp, data, 0644); err != nil {
		dir.Remove(tmp)
		return err
	}
	if err := dir.Rename(tmp, rel); err != nil {
		dir.Remove(tmp)
		return err
	}
	s.publish(object{"type": "assets", "path": rel})
	return nil
}

func oldBytes(dir *os.Root, rel string) []byte {
	b, ok := readEntryBytes(dir, rel)
	if !ok {
		return nil
	}
	return b
}

func pngSize(b []byte) any {
	if len(b) < 24 || string(b[:8]) != "\x89PNG\r\n\x1a\n" {
		return nil
	}
	return []uint32{binary.BigEndian.Uint32(b[16:20]), binary.BigEndian.Uint32(b[20:24])}
}

// fingerprint is linkedPage.ts fingerprint: a hash of what one page is made of.
func fingerprint(dir *os.Root, kind, page string, text map[string]string) string {
	var deps struct {
		Files []string `json:"files"`
		Extra string   `json:"extra"`
		Whole bool     `json:"whole"`
	}
	runCore("pageDeps", object{"kind": kind, "page": page, "files": text}, &deps, 3*time.Second)
	paths := deps.Files
	if deps.Whole {
		paths = nil
		fs.WalkDir(dir.FS(), ".", func(rel string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if rel != "." && (rel == "renders" || checkDirs(dir, rel) != nil) {
					return fs.SkipDir
				}
				return nil
			}
			if validEntry(rel) && d.Type().IsRegular() {
				paths = append(paths, rel)
			}
			return nil
		})
	}
	seen := map[string]bool{}
	uniq := []string{}
	for _, p := range paths {
		if !seen[p] {
			seen[p] = true
			uniq = append(uniq, p)
		}
	}
	sort.Strings(uniq)
	hash := sha1.New()
	hash.Write([]byte(deps.Extra))
	for _, rel := range uniq {
		hash.Write([]byte("\x00" + rel + "\x00"))
		if b, ok := readEntryBytes(dir, rel); ok {
			hash.Write(b)
		} else {
			hash.Write([]byte("(none)"))
		}
	}
	return "sha1:" + hex.EncodeToString(hash.Sum(nil))
}

type pageInfo struct {
	Page     string    `json:"page"`
	Title    string    `json:"title"`
	LiveSize []float64 `json:"liveSize"`
	Modes    []string  `json:"modes"`
	Pick     string    `json:"pick"`
	Item     string    `json:"item"`
}

func findPage(kind, into, page string, text map[string]string) *pageInfo {
	var out *pageInfo
	if runCore("linkPage", object{"kind": kind, "into": into, "page": page, "files": text}, &out, 3*time.Second) != nil {
		return nil
	}
	return out
}

// render draws one page through the host's renderer and checks that it is a PNG.
func (h *Handler) render(name, kind string, info *pageInfo, lang string) ([]byte, int, string) {
	ctx, cancel := context.WithTimeout(context.Background(), linkRenderTimeout)
	defer cancel()
	go func() {
		select {
		case <-h.done:
			cancel()
		case <-ctx.Done():
		}
	}()
	select {
	case h.links.render <- struct{}{}:
	case <-ctx.Done():
		return nil, 503, "linkRenderFailed"
	}
	defer func() { <-h.links.render }()
	png, err := h.pages.RenderPage(ctx, PageRender{Project: name, Dir: filepath.Join(h.absRoot, name), Kind: kind, Page: info.Page, Pick: info.Pick, Item: info.Item, Lang: lang})
	if err != nil || len(png) > linkPNGMax || pngSize(png) == nil {
		return nil, 502, "linkRenderFailed"
	}
	return png, 0, ""
}

// source is a record's original, now: the project its `from` names, or why not.
type source struct {
	name, kind string
	dir        *os.Root
}

func (h *Handler) openSource(rec linkRecord) (*source, string) {
	name := strings.TrimPrefix(rec.From, "projects/")
	dir, err := project(h.root, name)
	if err != nil {
		return nil, "missing"
	}
	return &source{name, projectKind(dir), dir}, ""
}

func (h *Handler) trashedNames() map[string]bool {
	out := map[string]bool{}
	cards, _ := h.trashCards()
	for _, c := range cards {
		if n, ok := c["name"].(string); ok {
			out[n] = true
		}
	}
	return out
}

func (h *Handler) linkSources(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var out json.RawMessage
	status := 0
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status = 404
			return
		}
		into := projectKind(target)
		target.Close()
		entries, _ := fs.ReadDir(h.root.FS(), ".")
		list := []object{}
		for _, e := range entries {
			if e.Name() == p {
				continue
			}
			dir, err := project(h.root, e.Name())
			if err != nil {
				continue
			}
			card, err := h.projectCard(dir, e.Name())
			if err == nil {
				title, _ := card["title"].(string)
				list = append(list, object{"name": e.Name(), "title": title, "kind": card["kind"], "files": readTexts(dir, h.sessionOf(e.Name()))})
			}
			dir.Close()
		}
		if runCore("linkSources", object{"targetKind": into, "projects": list}, &out, 20*time.Second) != nil {
			status = 500
		}
	})
	switch status {
	case 404:
		fail(w, 404, "noProject")
	case 500:
		fail(w, 500, "readFailed")
	default:
		reply(w, 200, object{"sources": out})
	}
}

func (h *Handler) linkPage(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		From any `json:"from"`
		Page any `json:"page"`
		Mode any `json:"mode"`
	}
	if !readBody(w, r, &body) {
		return
	}
	from, _ := body.From.(string)
	page := jsString(body.Page)
	asked, _ := body.Mode.(string)
	lang := linkLang(r)
	if !projectName.MatchString(from) {
		fail(w, 400, "badProjectName")
		return
	}
	if from == p {
		fail(w, 400, "linkSelf")
		return
	}
	var into, sourceKind, mode string
	var info *pageInfo
	code, status := "", 0
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		into = projectKind(target)
		target.Close()
		src, err := project(h.root, from)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer src.Close()
		sourceKind = projectKind(src)
		var modes []string
		runCore("linkModes", object{"from": sourceKind, "into": into}, &modes, time.Second)
		mode = asked
		if mode != "live" && mode != "image" && len(modes) > 0 {
			mode = modes[0]
		}
		if !slices.Contains(modes, mode) {
			status, code = 400, "linkNotTaken"
			return
		}
		if info = findPage(sourceKind, into, page, readTexts(src, h.sessionOf(from))); info == nil {
			status, code = 404, "linkNoPage"
		}
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	var png []byte
	if mode == "image" {
		if png, status, code = h.render(from, sourceKind, info, lang); status != 0 {
			fail(w, status, code)
			return
		}
	}
	var out object
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer target.Close()
		src, err := project(h.root, from)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer src.Close()
		srcState, state := h.sessionOf(from), h.sessionOf(p)
		text := readTexts(src, srcState)
		at := fingerprint(src, sourceKind, info.Page, text)
		state.mu.Lock()
		defer state.mu.Unlock()
		records := linkRecords(target, into)
		var same *linkRecord
		for i := range records {
			r := records[i]
			if r.Mode == mode && r.Kind == sourceKind && r.Page == info.Page && r.From == "projects/"+from {
				same = &records[i]
				break
			}
		}
		taken := takenIDs(records)
		summary := info.Title + " linked from " + from
		rec := linkRecord{From: "projects/" + from, Kind: sourceKind, Page: info.Page, Mode: mode, At: at, CopiedAt: nowISO()}
		if mode == "live" {
			rec.Path = ""
			if same != nil {
				rec.Path = same.Path
			} else if sourceKind == "design" {
				rec.Path = namesFor(taken, "", from, info.Page).BoardDir + "/" + info.Page
			} else {
				n := namesFor(taken, orDefault(info.Title, "dashboard"), from, "")
				rec.Path = "uploads/linked/" + n.ID + "/" + n.Stem + ".dash.json"
			}
			replaced, err := h.copyLive(target, state, p, src, from, sourceKind, info.Page, rec.Path, text, summary)
			if err != nil {
				status, code = 500, "writeFailed"
				return
			}
			if same != nil && len(replaced) > 0 {
				h.links.keep(p, &linkStash{record: *same, files: replaced})
			}
			if same != nil && same.Poster != "" {
				rec.Poster = same.Poster
			} else {
				more := taken
				if m := linkedFolder.FindStringSubmatch(rec.Path); m != nil {
					more = append(append([]string{}, taken...), m[1])
				}
				stem := info.Page
				if stem == "index" {
					stem = info.Title
				}
				n := namesFor(more, stem, from, "")
				rec.Poster = "uploads/linked/" + n.ID + "/" + n.Stem + ".png"
			}
			if h.putIndex(target, state, p, into, rec, false, summary) != nil {
				status, code = 500, "writeFailed"
				return
			}
			out = object{"record": rec, "size": info.LiveSize, "title": info.Title}
			return
		}
		if same != nil {
			rec.Path = same.Path
			h.links.keep(p, &linkStash{record: *same, files: []linkFile{{same.Path, oldBytes(target, same.Path)}}})
		} else {
			n := namesFor(taken, info.Page, from, "")
			rec.Path = "uploads/linked/" + n.ID + "/" + n.Stem + ".png"
		}
		if putBytes(target, state, rec.Path, png) != nil || h.putIndex(target, state, p, into, rec, false, summary) != nil {
			status, code = 500, "writeFailed"
			return
		}
		out = object{"record": rec, "size": pngSize(png), "title": info.Title}
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	if mode == "live" {
		// the picture beside it is drawn while the person goes on
		go h.drawPoster(p, out["record"].(linkRecord).Path, lang)
	}
	reply(w, 200, out)
}

func orDefault(s, d string) string {
	if s == "" {
		return d
	}
	return s
}

func nowISO() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

// copyLive writes the live copy at `to`: an artboard with what it mounts and
// shows, or a frozen dashboard. Returns what it replaced. Caller holds the
// target's session lock.
func (h *Handler) copyLive(target *os.Root, state *session, name string, src *os.Root, from, kind, page, to string, text map[string]string, summary string) ([]linkFile, error) {
	replaced := []linkFile{}
	write := func(rel, content string) error {
		cur, _ := current(target, rel)
		if cur != nil && cur.Content == content {
			return nil
		}
		var old []byte
		if cur != nil {
			old = []byte(cur.Content)
		}
		replaced = append(replaced, linkFile{rel, old})
		return h.serverWrite(target, state, name, rel, content, summary)
	}
	if kind == "design" {
		folder := path.Dir(to)
		boards := map[string]string{}
		order := []string{}
		assets := map[string]bool{}
		todo := []string{page}
		for len(todo) > 0 {
			f := todo[len(todo)-1]
			todo = todo[:len(todo)-1]
			if _, ok := boards[f]; ok {
				continue
			}
			content, ok := text[f]
			if !ok {
				continue
			}
			boards[f] = content
			order = append(order, f)
			var deps struct {
				Boards []string `json:"boards"`
				Files  []string `json:"files"`
			}
			runCore("boardDeps", object{"source": content, "file": f}, &deps, 2*time.Second)
			todo = append(todo, deps.Boards...)
			for _, a := range deps.Files {
				assets[a] = true
			}
		}
		for _, f := range order {
			if err := write(folder+"/"+f, boards[f]); err != nil {
				return replaced, err
			}
		}
		// what it shows keeps its path, so the artboard's own references still hold
		names := make([]string, 0, len(assets))
		for a := range assets {
			names = append(names, a)
		}
		sort.Strings(names)
		for _, a := range names {
			b, ok := readEntryBytes(src, a)
			if !ok || checkPath(target, a) != nil {
				continue
			}
			if _, there := readEntryBytes(target, a); there {
				continue
			}
			if created, _ := createResource(target, a, b); created {
				state.publish(object{"type": "assets", "path": a})
			}
		}
		return replaced, nil
	}
	bundle, err := freezeDashboard(src, text)
	if err != nil {
		return replaced, err
	}
	return replaced, write(to, bundle)
}

// freezeDashboard is linkedCopy.ts freezeDashboard: the dashboard with each
// dataset read once (a file from data/, a query through Go's connectors).
func freezeDashboard(src *os.Root, text map[string]string) (string, error) {
	var plan struct {
		Needs map[string]struct {
			File      string         `json:"file"`
			Format    string         `json:"format"`
			Connector string         `json:"connector"`
			Tool      string         `json:"tool"`
			Args      map[string]any `json:"args"`
			Error     *string        `json:"error"`
		} `json:"needs"`
		Params any `json:"params"`
	}
	if err := runCore("freezeNeeds", object{"files": text}, &plan, 5*time.Second); err != nil {
		return "", err
	}
	got := object{}
	for id, n := range plan.Needs {
		switch {
		case n.Error != nil:
			got[id] = object{"error": *n.Error}
		case n.File != "":
			b, ok := readEntryBytes(src, n.File)
			if !ok {
				got[id] = object{"error": n.File + " is not in the project", "status": "missing"}
			} else {
				got[id] = object{"text": string(b), "format": n.Format}
			}
		default:
			c, ok := connectors[n.Connector]
			if !ok {
				got[id] = object{"error": n.Connector + " is not a connector of this server", "status": "connect"}
				continue
			}
			fn, ok := c.tools[n.Tool]
			if !ok {
				got[id] = object{"error": n.Connector + " has no tool " + n.Tool, "status": "connect"}
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), queryTimeout)
			answer, cerr := fn(ctx, src, n.Args, plan.Params)
			cancel()
			if cerr != nil {
				status := "error"
				if cerr.state == "absent" {
					status = "connect"
				}
				got[id] = object{"error": cerr.message, "status": status}
			} else {
				got[id] = object{"answer": answer, "args": n.Args}
			}
		}
	}
	var out struct {
		Text string `json:"text"`
	}
	if err := runCore("freezeBundle", object{"files": text, "got": got, "now": time.Now().UnixMilli()}, &out, 20*time.Second); err != nil {
		return "", err
	}
	return out.Text, nil
}

// drawPoster draws the picture kept beside a live copy and puts it in the
// record. "" when there is no picture (the live copy works without it). One
// draw per copy at a time: a second caller waits for the one under way.
func (h *Handler) drawPoster(p, rel, lang string) string {
	key := p + "\x00" + rel
	h.links.mu.Lock()
	if job, ok := h.links.posters[key]; ok {
		h.links.mu.Unlock()
		<-job.done
		return job.poster
	}
	job := &posterJob{done: make(chan struct{})}
	h.links.posters[key] = job
	h.links.mu.Unlock()
	defer func() {
		h.links.mu.Lock()
		delete(h.links.posters, key)
		h.links.mu.Unlock()
		close(job.done)
	}()
	job.poster = h.posterOf(p, rel, lang)
	return job.poster
}

func (h *Handler) posterOf(p, rel, lang string) string {
	var rec *linkRecord
	var info *pageInfo
	var into, srcName string
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			return
		}
		defer target.Close()
		into = projectKind(target)
		rec = findRecord(linkRecords(target, into), rel)
		if rec == nil || rec.Mode != "live" {
			return
		}
		src, _ := h.openSource(*rec)
		if src == nil {
			return
		}
		defer src.dir.Close()
		srcName = src.name
		info = findPage(rec.Kind, into, rec.Page, readTexts(src.dir, h.sessionOf(src.name)))
	})
	if rec == nil {
		return ""
	}
	if rec.Mode != "live" || info == nil {
		return rec.Poster
	}
	png, status, _ := h.render(srcName, rec.Kind, info, lang)
	if status != 0 {
		return ""
	}
	poster := ""
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			return
		}
		defer target.Close()
		state := h.sessionOf(p)
		state.mu.Lock()
		defer state.mu.Unlock()
		records := linkRecords(target, into)
		again := findRecord(records, rel)
		if again == nil {
			return
		}
		next := *again
		if next.Poster == "" {
			stem := next.Page
			if stem == "index" {
				stem = path.Base(path.Dir(next.Path))
			}
			taken := []string{}
			for _, r := range records {
				x := r.Poster
				if x == "" {
					x = r.Path
				}
				if m := linkedFolder.FindStringSubmatch(x); m != nil {
					taken = append(taken, m[1])
				}
			}
			n := namesFor(taken, stem, "", "")
			next.Poster = "uploads/linked/" + n.ID + "/" + n.Stem + ".png"
		}
		if putBytes(target, state, next.Poster, png) != nil {
			return
		}
		if next.At == "" {
			if src, _ := h.openSource(next); src != nil {
				next.At = fingerprint(src.dir, next.Kind, next.Page, readTexts(src.dir, h.sessionOf(src.name)))
				src.dir.Close()
			}
		}
		if h.putIndex(target, state, p, into, next, false, next.Page+" picture drawn") == nil {
			poster = next.Poster
		}
	})
	return poster
}

func (h *Handler) linkCheck(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	trashed := h.trashedNames()
	out := []object{}
	found := true
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			found = false
			return
		}
		defer target.Close()
		into := projectKind(target)
		records := linkRecords(target, into)
		cache := map[string]map[string]string{}
		for _, rec := range records {
			src, _ := h.openSource(rec)
			if src == nil {
				state := "missing"
				if trashed[strings.TrimPrefix(rec.From, "projects/")] {
					state = "deleted"
				}
				out = append(out, object{"path": rec.Path, "state": state})
				continue
			}
			text, ok := cache[src.name]
			if !ok {
				text = readTexts(src.dir, h.sessionOf(src.name))
				cache[src.name] = text
			}
			title := src.name
			if card, err := h.projectCard(src.dir, src.name); err == nil {
				if t, _ := card["title"].(string); t != "" {
					title = t
				}
			}
			entry := object{"path": rec.Path, "project": src.name, "title": title}
			info := findPage(src.kind, into, rec.Page, text)
			if info == nil || src.kind != rec.Kind {
				entry["state"] = "missing"
			} else {
				entry["page"] = info.Title
				switch {
				case rec.At != "":
					entry["state"] = map[bool]string{true: "current", false: "changed"}[rec.At == fingerprint(src.dir, rec.Kind, rec.Page, text)]
				case rec.Mode == "live":
					cur, _ := current(target, rec.Path)
					entry["state"] = map[bool]string{true: "current", false: "changed"}[cur != nil && cur.Content == text[rec.Page]]
				default:
					entry["state"] = "changed"
				}
			}
			src.dir.Close()
			out = append(out, entry)
		}
	})
	if !found {
		fail(w, 404, "noProject")
		return
	}
	reply(w, 200, object{"links": out})
}

func (h *Handler) linkRefresh(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		Path any `json:"path"`
	}
	if !readBody(w, r, &body) {
		return
	}
	rel, _ := body.Path.(string)
	lang := linkLang(r)
	var rec *linkRecord
	var info *pageInfo
	var into, srcName string
	status, code := 0, ""
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		into = projectKind(target)
		rec = findRecord(linkRecords(target, into), rel)
		target.Close()
		if rec == nil {
			status, code = 404, "linkNoRecord"
			return
		}
		src, _ := h.openSource(*rec)
		if src == nil {
			status, code = 404, "linkGone"
			return
		}
		defer src.dir.Close()
		srcName = src.name
		info = findPage(src.kind, into, rec.Page, readTexts(src.dir, h.sessionOf(src.name)))
		if info == nil {
			status, code = 404, "linkNoPage"
		}
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	var png []byte
	if rec.Mode == "image" {
		if png, status, code = h.render(srcName, rec.Kind, info, lang); status != 0 {
			fail(w, status, code)
			return
		}
	}
	var next linkRecord
	var stash *linkStash
	changed := false
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer target.Close()
		src, err := project(h.root, srcName)
		if err != nil {
			status, code = 404, "linkGone"
			return
		}
		defer src.Close()
		text := readTexts(src, h.sessionOf(srcName))
		at := fingerprint(src, rec.Kind, rec.Page, text)
		state := h.sessionOf(p)
		state.mu.Lock()
		defer state.mu.Unlock()
		summary := rec.Page + " updated from " + srcName
		var replaced []linkFile
		if png != nil {
			replaced = []linkFile{{rec.Path, oldBytes(target, rec.Path)}}
			if putBytes(target, state, rec.Path, png) != nil {
				status, code = 500, "writeFailed"
				return
			}
		} else if replaced, err = h.copyLive(target, state, p, src, srcName, rec.Kind, rec.Page, rec.Path, text, summary); err != nil {
			status, code = 500, "writeFailed"
			return
		}
		next = *rec
		next.At, next.CopiedAt = at, nowISO()
		stash = &linkStash{record: *rec, files: replaced}
		h.links.keep(p, stash)
		if h.putIndex(target, state, p, into, next, false, summary) != nil {
			status, code = 500, "writeFailed"
			return
		}
		changed = len(replaced) > 0 || png != nil
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	if rec.Mode == "live" {
		// the picture beside the live copy is drawn again with it; what it replaced goes back with an Undo
		var old []byte
		if rec.Poster != "" {
			h.pinned(func() {
				if target, err := project(h.root, p); err == nil {
					old = oldBytes(target, rec.Poster)
					target.Close()
				}
			})
		}
		if poster := h.drawPoster(p, rec.Path, lang); poster != "" {
			if old != nil {
				h.links.mu.Lock()
				stash.files = append(stash.files, linkFile{poster, old})
				h.links.mu.Unlock()
			}
			next.Poster = poster
			changed = true
		}
	}
	out := object{"record": next, "changed": changed, "size": nil}
	if png != nil {
		out["size"] = pngSize(png)
	}
	reply(w, 200, out)
}

func (h *Handler) linkPoster(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		Path any `json:"path"`
	}
	if !readBody(w, r, &body) {
		return
	}
	rel, _ := body.Path.(string)
	lang := linkLang(r)
	var rec *linkRecord
	found := true
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			found = false
			return
		}
		rec = findRecord(linkRecords(target, projectKind(target)), rel)
		target.Close()
	})
	if !found {
		fail(w, 404, "noProject")
		return
	}
	if rec == nil {
		fail(w, 404, "linkNoRecord")
		return
	}
	poster := rec.Poster
	if rec.Mode == "image" {
		poster = rec.Path
	} else if poster == "" || !h.hasEntry(p, poster) {
		// named before it was drawn: wait for the draw under way, or draw it now
		poster = h.drawPoster(p, rec.Path, lang)
	}
	if poster == "" {
		fail(w, 503, "linkNoPoster")
		return
	}
	var size any
	h.pinned(func() {
		if target, err := project(h.root, p); err == nil {
			if b := oldBytes(target, poster); b != nil {
				size = pngSize(b)
			}
			target.Close()
		}
	})
	reply(w, 200, object{"poster": poster, "size": size})
}

func (h *Handler) linkUndo(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		Path any `json:"path"`
	}
	if !readBody(w, r, &body) {
		return
	}
	rel, _ := body.Path.(string)
	status, code := 0, ""
	var stash *linkStash
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer target.Close()
		if stash = h.links.take(p, rel); stash == nil {
			status, code = 409, "linkNothingToUndo"
			return
		}
		state := h.sessionOf(p)
		state.mu.Lock()
		defer state.mu.Unlock()
		h.links.mu.Lock()
		files := append([]linkFile{}, stash.files...)
		h.links.mu.Unlock()
		for _, f := range files {
			if f.bytes == nil {
				continue
			}
			if strings.HasSuffix(f.rel, ".dc.html") || strings.HasSuffix(f.rel, ".dash.json") {
				h.serverWrite(target, state, p, f.rel, string(f.bytes), "update taken back")
			} else {
				putBytes(target, state, f.rel, f.bytes)
			}
		}
		state.publish(object{"type": "assets"})
		if h.putIndex(target, state, p, projectKind(target), stash.record, false, stash.record.Page+" update taken back") != nil {
			status, code = 500, "writeFailed"
		}
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	reply(w, 200, object{"record": stash.record})
}

func (h *Handler) linkUnlink(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		Path any `json:"path"`
	}
	if !readBody(w, r, &body) {
		return
	}
	rel, _ := body.Path.(string)
	status, code := 0, ""
	var rec *linkRecord
	h.pinned(func() {
		target, err := project(h.root, p)
		if err != nil {
			status, code = 404, "noProject"
			return
		}
		defer target.Close()
		kind := projectKind(target)
		state := h.sessionOf(p)
		state.mu.Lock()
		defer state.mu.Unlock()
		if rec = findRecord(linkRecords(target, kind), rel); rec == nil {
			status, code = 404, "linkNoRecord"
			return
		}
		h.links.keep(p, &linkStash{record: *rec})
		if h.putIndex(target, state, p, kind, *rec, true, rec.Page+" unlinked from "+rec.From) != nil {
			status, code = 500, "writeFailed"
		}
	})
	if status != 0 {
		fail(w, status, code)
		return
	}
	reply(w, 200, object{"record": rec})
}

func (h *Handler) hasEntry(p, rel string) bool {
	there := false
	h.pinned(func() {
		if target, err := project(h.root, p); err == nil {
			_, there = readEntryBytes(target, rel)
			target.Close()
		}
	})
	return there
}
