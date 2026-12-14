package design

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
)

// Bound central-directory scanning before archive/zip returns the entry list.
// After validation the same ReaderAt serves the sequential extraction.
type directoryReader struct {
	io.ReaderAt
	remaining int
}

func (d *directoryReader) ReadAt(b []byte, off int64) (int, error) {
	if d.remaining >= 0 {
		if len(b) > d.remaining {
			return 0, tooBig
		}
		d.remaining -= len(b)
	}
	return d.ReaderAt.ReadAt(b, off)
}

func (h *Handler) importArchive(w http.ResponseWriter, r *http.Request) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	dest := q.Get("projectName")
	if err != nil || q.Has("projectName") && (len(q["projectName"]) != 1 || !projectName.MatchString(dest)) {
		fail(w, 400, "badProjectName")
		return
	}
	if r.ContentLength > maxArchive {
		fail(w, 413, "archiveTooBig")
		return
	}
	h.archiveTemp(w, func(f *os.File) error {
		n, err := io.Copy(f, io.LimitReader(r.Body, maxArchive+1))
		if err != nil {
			return err
		}
		if n > maxArchive {
			return tooBig
		}
		reader := &directoryReader{f, 8 << 20}
		z, err := zip.NewReader(reader, n)
		if errors.Is(err, tooBig) {
			return tooBig
		}
		if err != nil {
			return fs.ErrInvalid
		}
		reader.remaining = -1
		plan, err := planImport(z, q.Get("file"))
		if err != nil {
			return err
		}
		name, err := h.unpack(r.Context(), plan, dest)
		if err != nil {
			return err
		}
		notes := []object{}
		if plan.journal {
			notes = append(notes, object{"key": "archiveJournalSkipped"})
		}
		if plan.systems {
			notes = append(notes, object{"key": "archiveSystemsSkipped"})
		}
		if plan.skipped > 0 {
			notes = append(notes, object{"key": "archiveFilesSkipped", "params": object{"count": plan.skipped}})
		}
		reply(w, 200, object{"name": name, "systems": []string{}, "notes": notes})
		return nil
	})
}

type archivePlan struct {
	name, kind, prefix string
	files              []*zip.File
	journal, systems   bool
	skipped            int
}

func entryBytes(f *zip.File, limit int) ([]byte, error) {
	if f.UncompressedSize64 > uint64(limit) {
		return nil, tooBig
	}
	in, err := f.Open()
	if err != nil {
		return nil, fs.ErrInvalid
	}
	defer in.Close()
	data, err := io.ReadAll(io.LimitReader(in, int64(limit)+1))
	if err != nil || uint64(len(data)) != f.UncompressedSize64 {
		return nil, fs.ErrInvalid
	}
	return data, nil
}

// Match Node format 1 and unambiguous hand-made archives. Never trust the
// manifest to choose a filesystem target or cross into a sibling project.
func planImport(z *zip.Reader, file string) (*archivePlan, error) {
	if len(z.File) > maxEntries {
		return nil, tooBig
	}
	var manifest *zip.File
	seen := map[string]bool{}
	kinds := map[string]string{}
	left, compressed := uint64(maxExpanded), uint64(maxArchive)
	for _, f := range z.File {
		name := strings.TrimSuffix(f.Name, "/")
		key := strings.ToLower(name)
		_, duplicate := seen[key]
		if !fs.ValidPath(name) || name == "." || strings.ContainsAny(name, "\\:\x00") || len(name) > 1024 || strings.Count(name, "/") > 32 || duplicate || f.Flags&1 != 0 || f.Mode().Type() & ^fs.ModeDir != 0 {
			return nil, fs.ErrInvalid
		}
		for part := range strings.SplitSeq(name, "/") {
			if strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
				return nil, fs.ErrInvalid
			}
		}
		seen[key] = !f.Mode().IsDir()
		if f.UncompressedSize64 > left || f.CompressedSize64 > compressed {
			return nil, tooBig
		}
		left -= f.UncompressedSize64
		compressed -= f.CompressedSize64
		if f.Mode().IsDir() {
			if f.UncompressedSize64 != 0 {
				return nil, fs.ErrInvalid
			}
			continue
		}
		if name == manifestPath {
			manifest = f
			continue
		}
		if strings.HasPrefix(name, "__MACOSX/") {
			continue
		}
		for k, idx := range indexByKind {
			if path.Base(name) == idx {
				prefix := strings.TrimSuffix(name, idx)
				if kinds[prefix] != "" {
					return nil, fs.ErrInvalid
				}
				kinds[prefix] = k
			}
		}
	}
	for key := range seen {
		for d := path.Dir(key); d != "."; d = path.Dir(d) {
			if seen[d] {
				return nil, fs.ErrInvalid
			}
		}
	}
	p := &archivePlan{}
	if manifest != nil {
		b, err := entryBytes(manifest, maxIndex)
		if err != nil {
			return nil, err
		}
		var m struct {
			Format        int
			Project, Kind string
			Systems       []string
			Journal       bool
		}
		if json.Unmarshal(b, &m) != nil || m.Format != 1 || !projectName.MatchString(m.Project) || m.Kind == "" || kinds[m.Project+"/"] != m.Kind {
			return nil, fs.ErrInvalid
		}
		p.prefix = m.Project + "/"
		p.journal = m.Journal
		p.systems = len(m.Systems) > 0
	} else if kinds[""] == "" {
		for prefix := range kinds {
			if strings.Count(prefix, "/") != 1 || !validEntry(strings.TrimSuffix(prefix, "/")) {
				continue
			}
			if p.prefix != "" {
				return nil, fs.ErrInvalid
			}
			p.prefix = prefix
		}
	}
	p.kind = kinds[p.prefix]
	if p.kind == "" {
		return nil, fs.ErrInvalid
	}
	if p.prefix != "" {
		file = strings.TrimSuffix(p.prefix, "/")
	}
	if strings.HasSuffix(strings.ToLower(file), ".zip") {
		file = file[:len(file)-4]
	}
	base := strings.TrimLeft(unsafeStem.ReplaceAllString(file, "-"), "-_")
	p.name = strings.TrimRight(base[:min(56, len(base))], "-_")
	if p.name == "" {
		p.name = "project"
	}
	for _, f := range z.File {
		if f == manifest || f.Mode().IsDir() || strings.HasPrefix(f.Name, "__MACOSX/") {
			continue
		}
		rel, inside := strings.CutPrefix(f.Name, p.prefix)
		if !inside {
			if folder, _, _ := strings.Cut(f.Name, "/"); kinds[folder+"/"] == "design-system" {
				p.systems = true
			} else {
				p.skipped++
			}
			continue
		}
		if rel == ".journal.jsonl" {
			p.journal = true
			continue
		}
		nested := false
		for d := path.Dir(rel); d != "."; d = path.Dir(d) {
			if kinds[p.prefix+d+"/"] != "" {
				nested = true
				break
			}
		}
		if nested || !archiveAllowed(p.kind, rel) {
			p.skipped++
			continue
		}
		p.files = append(p.files, f)
	}
	return p, nil
}

func (h *Handler) unpack(ctx context.Context, p *archivePlan, dest string) (string, error) {
	stage := ".archive-" + rand.Text()
	if err := h.root.Mkdir(stage, 0700); err != nil {
		return "", err
	}
	defer h.root.RemoveAll(stage)
	dir, err := h.root.OpenRoot(stage)
	if err != nil {
		return "", err
	}
	err = p.extract(ctx, dir)
	dir.Close()
	if err != nil {
		return "", err
	}
	h.lifecycle.Lock()
	defer h.lifecycle.Unlock()
	links, err := registry(h.root, ".links.json")
	if err != nil {
		return "", err
	}
	for i := 1; i <= maxEntries; i++ {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		name := dest
		if name == "" {
			name = p.name
			if i > 1 {
				name += "-" + strconv.Itoa(i)
			}
		}
		if err = available(h.root, name, links); errors.Is(err, fs.ErrExist) && dest == "" {
			continue
		} else if err != nil {
			return "", err
		}
		if err = h.root.Rename(stage, name); err != nil {
			return "", err
		}
		h.dropSession(name)
		return name, nil
	}
	return "", fs.ErrExist
}

func (p *archivePlan) extract(ctx context.Context, dir *os.Root) error {
	for _, f := range p.files {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		rel := strings.TrimPrefix(f.Name, p.prefix)
		b, err := entryBytes(f, archiveLimit(p.kind, rel))
		if err != nil {
			return err
		}
		if !validContent(p.kind, rel, b) {
			return fs.ErrInvalid
		}
		if err = dir.MkdirAll(path.Dir(rel), 0700); err != nil {
			return err
		}
		out, err := dir.OpenFile(rel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		_, err = out.Write(b)
		closeErr := out.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	if projectKind(dir) != p.kind {
		return fs.ErrInvalid
	}
	return nil
}
