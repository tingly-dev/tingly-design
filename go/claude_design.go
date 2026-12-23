package design

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// The project in Claude's own format (apps/server/src/archive.ts packClaudeDesign,
// .design/claude-design-format.md): the original type's layout as one .zip.
// The layout is core's toClaudeDesign in Goja; text files cross as text and
// every other file stays in Go, put back by path.

var datasetFile = regexp.MustCompile(`^datasets/([A-Za-z0-9_-]{1,64})\.json$`)

func (h *Handler) registerClaudeDesign(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects/{p}/claude-design", h.claudeDesign)
}

type cdFile struct {
	Text *string `json:"text,omitempty"`
	Bin  bool    `json:"bin,omitempty"`
}

func (h *Handler) claudeDesign(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	h.archiveTemp(w, func(f *os.File) error {
		notes, err := h.packClaudeDesign(r, name, f)
		if err != nil {
			return err
		}
		n, err := f.Seek(0, io.SeekCurrent)
		if err != nil {
			return err
		}
		if n > maxArchive {
			return tooBig
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`-claude-design.zip"`)
		w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
		w.Header().Set("x-dc-notes", encodeURIComponent(string(notes)))
		w.Header().Set("Access-Control-Expose-Headers", "x-dc-notes")
		io.Copy(w, io.NewSectionReader(f, 0, n))
		return nil
	})
}

func (h *Handler) packClaudeDesign(r *http.Request, name string, out io.Writer) (json.RawMessage, error) {
	dir, state, err := h.openProject(name)
	if err != nil {
		return nil, fs.ErrNotExist
	}
	defer h.releaseProject(dir)
	state.mu.Lock()
	defer state.mu.Unlock()
	kind := projectKind(dir)
	files := map[string]cdFile{}
	binary := map[string][]byte{}
	left := maxExpanded
	err = fs.WalkDir(dir.FS(), ".", func(rel string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if r.Context().Err() != nil {
			return r.Context().Err()
		}
		base := path.Base(rel)
		if d.IsDir() {
			if rel != "." && (strings.HasPrefix(base, ".") || base == nodeModulesDir || rel == rendersDir || checkDirs(dir, rel) != nil) {
				return fs.SkipDir
			}
			return nil
		}
		// archiveKeeps(rel, {journal: false}), and never a credential-like file (as Go's project ZIP)
		if strings.HasPrefix(base, ".") || !validEntry(rel) || privateCopyPath(kind, rel) {
			return nil
		}
		b, ok := readEntryBytes(dir, rel)
		if !ok {
			return nil
		}
		if left -= len(b); left < 0 {
			return tooBig
		}
		if utf8.Valid(b) && !strings.ContainsRune(string(b), 0) {
			text := string(b)
			files[rel] = cdFile{Text: &text}
		} else {
			files[rel] = cdFile{Bin: true}
			binary[rel] = b
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	title := name
	if index, ok := readText(dir, indexByKind[kind]).(string); ok {
		var head struct {
			Title any `json:"title"`
		}
		if json.Unmarshal([]byte(index), &head) == nil {
			if t, ok := head.Title.(string); ok && t != "" {
				title = t
			}
		}
	}
	queries := object{}
	if kind == "dashboard" {
		queries = claudeDesignQueries(r, dir, files)
	}
	var pkg struct {
		Error string
		Files map[string]struct {
			Text *string `json:"text"`
			Bin  string  `json:"bin"`
		}
		Notes json.RawMessage
	}
	if err := runCore("claudeDesign", object{"kind": kind, "title": title, "files": files, "queries": queries}, &pkg, 20*time.Second); err != nil {
		return nil, err
	}
	if pkg.Error != "" {
		return nil, errNoClaudeDesign
	}
	paths := make([]string, 0, len(pkg.Files))
	for p := range pkg.Files {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	z := zip.NewWriter(out)
	for _, p := range paths {
		f := pkg.Files[p]
		entry, err := z.Create(p)
		if err != nil {
			return nil, err
		}
		if f.Text != nil {
			_, err = io.WriteString(entry, *f.Text)
		} else {
			_, err = entry.Write(binary[f.Bin])
		}
		if err != nil {
			return nil, err
		}
	}
	if pkg.Notes == nil {
		pkg.Notes = json.RawMessage("[]")
	}
	return pkg.Notes, z.Close()
}

var errNoClaudeDesign = fmt.Errorf("noClaudeDesign: %w", fs.ErrInvalid)

// claudeDesignQueries runs a dashboard's SQLite query datasets, best effort
// (archive.ts queryRows): one that fails goes out as the query it is.
func claudeDesignQueries(r *http.Request, dir *os.Root, files map[string]cdFile) object {
	out := object{}
	if !sqliteReady() {
		return out
	}
	var dash struct {
		Params any `json:"params"`
	}
	if text, ok := readText(dir, "dash.json").(string); ok {
		json.Unmarshal([]byte(text), &dash)
	}
	for rel, f := range files {
		m := datasetFile.FindStringSubmatch(rel)
		if m == nil || f.Text == nil {
			continue
		}
		var ds struct {
			Source struct {
				Kind, Connector, Tool string
				Args                  map[string]any
			}
		}
		if json.Unmarshal([]byte(*f.Text), &ds) != nil || ds.Source.Kind != "query" || ds.Source.Connector != "sqlite" || ds.Source.Tool != "query" {
			continue
		}
		if ds.Source.Args == nil {
			ds.Source.Args = map[string]any{}
		}
		answer, cerr := sqliteQuery(r.Context(), dir, ds.Source.Args, dash.Params)
		if cerr == nil {
			out[m[1]] = answer
		}
	}
	return out
}

// encodeURIComponent is JavaScript's: everything but A-Z a-z 0-9 - _ . ! ~ * ' ( ) is %-escaped as UTF-8.
func encodeURIComponent(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' || '0' <= c && c <= '9' || strings.IndexByte("-_.!~*'()", c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}
