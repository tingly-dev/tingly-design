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
	q := r.URL.Query()
	if q.Get("journal") != "0" || q.Get("systems") != "0" {
		fail(w, 501, "archiveFullUnsupported")
		return
	}
	name := r.PathValue("p")
	h.archiveTemp(w, func(f *os.File) error {
		if err := h.pack(r.Context(), name, f); err != nil {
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
	return maxUpload
}

func archiveAllowed(kind, name string) bool {
	_, allowed := copyPolicy(kind, name)
	if !allowed || privateCopyPath(kind, name) {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if strings.EqualFold(part, "renders") {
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

func (h *Handler) pack(ctx context.Context, name string, out io.Writer) error {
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
	manifest, err := z.Create(manifestPath)
	if err != nil {
		return err
	}
	if err = json.NewEncoder(manifest).Encode(object{"format": 1, "project": name, "kind": kind, "systems": []string{}, "journal": false, "exportedAt": time.Now().UTC()}); err != nil {
		return err
	}
	left, count, index := maxExpanded-maxIndex, 1, false
	err = fs.WalkDir(dir.FS(), ".", func(rel string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.IsDir() {
			if rel != "." && (!validEntry(rel) || strings.EqualFold(path.Base(rel), "renders") || checkDirs(dir, rel) != nil) {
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
		count++
		limit := min(left, archiveLimit(kind, rel))
		if count > maxEntries {
			return tooBig
		}
		b, err := io.ReadAll(io.LimitReader(f, int64(limit)+1))
		if err != nil {
			return err
		}
		if len(b) > limit {
			return tooBig
		}
		left -= len(b)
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
	if err != nil {
		return err
	}
	if !index {
		return fs.ErrInvalid
	}
	return z.Close()
}
