package design

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	manifestPath = "tingly-design.json"
	maxArchive   = 128 << 20
	maxExpanded  = 256 << 20
	maxEntries   = 10000
)

var tooBig = errors.New("archiveTooBig")

// Spool before parsing or sending. A slow client never holds a project lock.
func (h *Handler) archiveTemp(w http.ResponseWriter, run func(*os.File) error) {
	select {
	case h.archives <- struct{}{}:
		defer func() { <-h.archives }()
	default:
		fail(w, 503, "archiveBusy")
		return
	}
	f, err := os.CreateTemp("", "td-archive-*")
	if err == nil {
		defer os.Remove(f.Name())
		defer f.Close()
		err = run(f)
	}
	switch {
	case err == nil:
		return
	case errors.Is(err, errNoClaudeDesign):
		fail(w, 400, "noClaudeDesign")
	case errors.Is(err, tooBig):
		fail(w, 413, "archiveTooBig")
	case errors.Is(err, fs.ErrExist):
		fail(w, 409, "projectExists")
	case errors.Is(err, fs.ErrInvalid):
		fail(w, 400, "badArchive")
	case errors.Is(err, fs.ErrNotExist):
		fail(w, 404, "noProject")
	default:
		fail(w, 500, "archiveFailed")
	}
}

func (h *Handler) archive(w http.ResponseWriter, r *http.Request) {
	// the whole project by default: its change log and the design systems it installed (?journal=0&systems=0: files only)
	q := r.URL.Query()
	full := archiveParts{journal: q.Get("journal") != "0", systems: q.Get("systems") != "0"}
	name := r.PathValue("p")
	h.archiveTemp(w, func(f *os.File) error {
		if err := h.pack(r.Context(), name, f, full); err != nil {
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
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.zip"`)
		w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
		io.Copy(w, io.NewSectionReader(f, 0, n))
		return nil
	})
}

func archiveLimit(kind, name string) int {
	if name == indexByKind[kind] {
		return maxIndex
	}
	if tracked(kind, name) || installedText.MatchString(name) {
		return maxText
	}
	if audioPath.MatchString(name) {
		return maxAudioUpload
	}
	return maxUpload
}

func archiveAllowed(kind, name string) bool {
	_, allowed := copyPolicy(kind, name)
	if !allowed || privateCopyPath(kind, name) {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if strings.EqualFold(part, rendersDir) {
			return false
		}
	}
	return true
}

func validContent(kind, name string, b []byte) bool {
	if name == indexByKind[kind] {
		return utf8.Valid(b) && bytes.HasPrefix(bytes.TrimSpace(b), []byte("{")) && json.Valid(b)
	}
	return !tracked(kind, name) && !installedText.MatchString(name) || utf8.Valid(b)
}

type archiveParts struct{ journal, systems bool }

func (h *Handler) pack(ctx context.Context, name string, out io.Writer, parts archiveParts) error {
	dir, state, err := h.openProject(name)
	if err != nil {
		return fs.ErrNotExist
	}
	defer h.releaseProject(dir)
	state.mu.Lock()
	defer state.mu.Unlock()
	links, err := registry(h.root, ".links.json")
	if err != nil {
		return err
	}
	if _, linked := links[name]; linked {
		return fs.ErrNotExist
	}
	kind := projectKind(dir)
	z := zip.NewWriter(out)
	left, count := maxExpanded-maxIndex, 1
	index, err := addArchiveFolder(ctx, z, dir, name, kind, &left, &count)
	if err != nil {
		return err
	}
	if !index {
		return fs.ErrInvalid
	}
	if parts.journal {
		if text := journalLines(dir); text != "" {
			if len(text) > left {
				return tooBig
			}
			left -= len(text)
			entry, err := z.Create(name + "/.journal.jsonl")
			if err != nil {
				return err
			}
			if _, err = io.WriteString(entry, text); err != nil {
				return err
			}
		}
	}
	systems := []string{}
	if parts.systems && (kind == "design" || kind == "slides") {
		for _, sys := range installedSystems(readText(dir, indexByKind[kind])) {
			if sys == name {
				continue
			}
			if _, linked := links[sys]; linked {
				continue
			}
			// lifecycle is held for this request: open the system without taking it again
			sdir, err := project(h.root, sys)
			if err != nil {
				continue
			}
			if projectKind(sdir) == "design-system" {
				if _, err = addArchiveFolder(ctx, z, sdir, sys, "design-system", &left, &count); err == nil {
					systems = append(systems, sys)
				}
			}
			sdir.Close()
			if err != nil {
				return err
			}
		}
	}
	manifest, err := z.Create(manifestPath)
	if err != nil {
		return err
	}
	if err = json.NewEncoder(manifest).Encode(object{"format": 1, "project": name, "kind": kind, "systems": systems, "journal": parts.journal, "exportedAt": time.Now().UTC()}); err != nil {
		return err
	}
	return z.Close()
}

// installedSystems lists the design system projects an index installed (core projectArchive.ts installedSystems).
func installedSystems(index any) []string {
	text, _ := index.(string)
	var raw struct {
		DesignSystems []struct {
			Artifact any `json:"artifact"`
		} `json:"designSystems"`
	}
	if json.Unmarshal([]byte(text), &raw) != nil {
		return nil
	}
	out := []string{}
	for _, r := range raw.DesignSystems {
		a, _ := r.Artifact.(string)
		if m := dsFromProject.FindStringSubmatch(a); m != nil && !contains(out, m[1]) {
			out = append(out, m[1])
		}
	}
	return out
}

// journalLines is the change log as Node's .journal.jsonl: an existing Node log, then Go's entries.
func journalLines(dir *os.Root) string {
	var b strings.Builder
	if checkPath(dir, ".journal.jsonl") == nil {
		if old, err := read(dir, ".journal.jsonl", journalBytes*8); err == nil && utf8.Valid(old) {
			b.Write(old)
			if len(old) > 0 && old[len(old)-1] != '\n' {
				b.WriteByte('\n')
			}
		}
	}
	entries, _ := loadJournal(dir)
	for _, e := range entries {
		line, _ := json.Marshal(e)
		b.Write(line)
		b.WriteByte('\n')
	}
	return b.String()
}

// addArchiveFolder adds one project folder under prefix/, as the files-only archive always did.
func addArchiveFolder(ctx context.Context, z *zip.Writer, dir *os.Root, name, kind string, left, count *int) (bool, error) {
	index := false
	err := fs.WalkDir(dir.FS(), ".", func(rel string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.IsDir() {
			if rel != "." && (!validEntry(rel) || strings.EqualFold(path.Base(rel), rendersDir) || checkDirs(dir, rel) != nil) {
				return fs.SkipDir
			}
			return nil
		}
		if !archiveAllowed(kind, rel) {
			return nil
		}
		f, err := copySource(dir, rel)
		if err != nil {
			return err
		}
		if f == nil {
			if tracked(kind, rel) {
				return fs.ErrInvalid
			}
			return nil
		}
		defer f.Close()
		*count++
		limit := min(*left, archiveLimit(kind, rel))
		if *count > maxEntries {
			return tooBig
		}
		b, err := io.ReadAll(io.LimitReader(f, int64(limit)+1))
		if err != nil {
			return err
		}
		if len(b) > limit {
			return tooBig
		}
		*left -= len(b)
		if !validContent(kind, rel, b) {
			return fs.ErrInvalid
		}
		index = index || rel == indexByKind[kind]
		entry, err := z.Create(name + "/" + rel)
		if err != nil {
			return err
		}
		_, err = entry.Write(b)
		return err
	})
	return index, err
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
