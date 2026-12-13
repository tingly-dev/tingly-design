package design

import (
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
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

func tracked(name string) bool {
	return name == "canvas.json" || boardName.MatchString(name) && !strings.Contains(name, "..")
}

func project(root *os.Root, name string) (*os.Root, error) {
	if !projectName.MatchString(name) {
		return nil, fs.ErrInvalid
	}
	info, err := root.Lstat(name)
	if err != nil || !info.IsDir() {
		return nil, fs.ErrNotExist
	}
	dir, err := root.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	if f, e := dir.Lstat("canvas.json"); e != nil || !f.Mode().IsRegular() {
		dir.Close()
		return nil, fs.ErrNotExist
	}
	return dir, nil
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
		if path.Base(d) == "node_modules" || strings.HasPrefix(path.Base(d), ".") {
			return fs.ErrInvalid
		}
		info, err := dir.Lstat(d)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil || !info.IsDir() {
			return fs.ErrInvalid
		}
		for _, index := range []string{"canvas.json", "deck.json", "motion.json", "doc.json", "dash.json", "design-system.json"} {
			if _, err := dir.Lstat(d + "/" + index); !os.IsNotExist(err) {
				return fs.ErrInvalid
			}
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
		if tracked(name) && d.Type().IsRegular() && checkPath(dir, name) == nil {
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
