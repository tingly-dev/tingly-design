package design

import (
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

var projectName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)
var boardName = regexp.MustCompile(`^([A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.dc\.html$`)
var mediaName = regexp.MustCompile(`^(uploads|assets|fonts)/([^./\\][^/\\]*/)*[^./\\][^/\\]*\.(png|jpg|jpeg|gif|webp|avif|svg|woff2?|ttf|otf|ttc)$`)

const maxText = 8 << 20

type fileState struct {
	Content string `json:"content"`
	Version string `json:"version"`
}

func version(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b))[:12] }

func project(root *os.Root, name string) (*os.Root, error) {
	if !projectName.MatchString(name) {
		return nil, fs.ErrInvalid
	}
	dir, err := openFolder(root, name)
	if err != nil {
		return nil, err
	}
	if projectKind(dir) == "" {
		dir.Close()
		return nil, fs.ErrNotExist
	}
	return dir, nil
}

// openFolder opens a folder directly in root, or the folder a symbolic link
// there points at (.design/project-folders.md §6): only this one level of link
// is followed, and the returned Root is confined to the target's real path, so
// a link inside the project cannot leave it. A broken link, a link to a file or
// a loop is fs.ErrNotExist.
func openFolder(root *os.Root, name string) (*os.Root, error) {
	info, err := root.Lstat(name)
	switch {
	case err != nil:
		return nil, fs.ErrNotExist
	case info.IsDir():
		return root.OpenRoot(name)
	case info.Mode()&fs.ModeSymlink != 0:
		real, ok := symlinkTarget(root, name)
		if !ok {
			return nil, fs.ErrNotExist
		}
		return os.OpenRoot(real)
	}
	return nil, fs.ErrNotExist
}

// symlinkTarget is the real path of the folder a symbolic link in root points
// at. The link is followed one hop only: a target that is itself a link is not
// a project.
func symlinkTarget(root *os.Root, name string) (string, bool) {
	info, err := root.Lstat(name)
	if err != nil || info.Mode()&fs.ModeSymlink == 0 {
		return "", false
	}
	base, err := filepath.Abs(root.Name())
	if err != nil {
		return "", false
	}
	// Resolved once, never recursively: the link's own target must be a real
	// folder, not another link.
	raw, err := root.Readlink(name)
	if err != nil {
		return "", false
	}
	target := raw
	if !filepath.IsAbs(target) {
		target = filepath.Join(base, filepath.Dir(filepath.FromSlash(name)), target)
	}
	if info, err := os.Lstat(target); err != nil || !info.IsDir() {
		return "", false
	}
	real, err := filepath.EvalSymlinks(target)
	if err != nil {
		return "", false
	}
	return real, true
}

// projectPath is a project's absolute folder: the real target of a symbolic
// link in the projects folder, else the folder under base.
func (h *Handler) projectPath(base, name string) string {
	if real, ok := symlinkTarget(h.root, name); ok {
		return real
	}
	return filepath.Join(base, name)
}

// showPath writes a folder under the home folder as ~/…, like Node's showPath.
func showPath(abs string) string {
	if home, err := os.UserHomeDir(); err == nil {
		if rel, err := filepath.Rel(home, abs); err == nil && rel != "." && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel) {
			return "~/" + filepath.ToSlash(rel)
		}
	}
	return abs
}

// os.Root confines actual opens. Also reject in-project aliases and nested projects.
func checkPath(dir *os.Root, name string) error {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00") {
		return fs.ErrInvalid
	}
	if err := checkDirs(dir, path.Dir(name)); err != nil {
		return err
	}
	info, err := dir.Lstat(name)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return fs.ErrInvalid
	}
	return nil
}

func checkDirs(dir *os.Root, d string) error {
	for ; d != "."; d = path.Dir(d) {
		if isNodeModules(path.Base(d)) || strings.HasPrefix(path.Base(d), ".") {
			return fs.ErrInvalid
		}
		info, err := dir.Lstat(d)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil || !info.IsDir() {
			return fs.ErrInvalid
		}
		if isNestedFolder(path.Base(d), func(index string) bool { _, err := dir.Lstat(d + "/" + index); return !os.IsNotExist(err) }) {
			return fs.ErrInvalid
		}
	}
	return nil
}

func read(dir *os.Root, name string, limit int64) ([]byte, error) {
	f, err := dir.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if int64(len(b)) > limit {
		return nil, fs.ErrInvalid
	}
	return b, err
}

func current(dir *os.Root, name string) (*fileState, error) {
	b, err := read(dir, name, maxText)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &fileState{string(b), version(b)}, nil
}

func files(dir *os.Root) (map[string]*fileState, error) {
	kind := projectKind(dir)
	out := map[string]*fileState{}
	err := fs.WalkDir(dir.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if name != "." && checkDirs(dir, name) != nil {
				return fs.SkipDir
			}
			return nil
		}
		if tracked(kind, name) && d.Type().IsRegular() && checkPath(dir, name) == nil {
			f, err := current(dir, name)
			if err != nil {
				return err
			}
			if f != nil {
				out[name] = f
			}
		}
		return nil
	})
	return out, err
}

func replace(dir *os.Root, name, text string) error {
	if err := dir.MkdirAll(path.Dir(name), 0755); err != nil {
		return err
	}
	tmp := name + ".tmp-" + rand.Text()
	f, err := dir.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer dir.Remove(tmp)
	_, err = io.WriteString(f, text)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return dir.Rename(tmp, name)
}
