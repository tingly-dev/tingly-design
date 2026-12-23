package design

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
)

// Generated from app.duplicateProjectTitle by go/script/blank.mjs.
//
//go:embed copy_titles.json
var copyTitles []byte

func (h *Handler) duplicateProject(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	var req map[string]json.RawMessage
	if len(bytes.TrimSpace(body)) == 0 {
		body = []byte("{}")
	}
	if err != nil || json.Unmarshal(body, &req) != nil || req == nil || len(req) > 1 || len(req) == 1 && req["name"] == nil {
		fail(w, 400, "badRequest")
		return
	}
	var dest string
	if raw, ok := req["name"]; ok && (json.Unmarshal(raw, &dest) != nil || !projectName.MatchString(dest)) {
		fail(w, 400, "badProjectName")
		return
	}
	name, status, code := h.duplicate(r.Context(), r.PathValue("p"), dest, requestLanguage(r))
	if code != "" {
		fail(w, status, code)
		return
	}
	reply(w, 200, object{"name": name})
}

// Serialize with writes, trash and restore so the staged copy is a consistent
// snapshot of this handler's project. Never use a linked folder as source.
func (h *Handler) duplicate(ctx context.Context, source, dest, lang string) (string, int, string) {
	h.lifecycle.Lock()
	defer h.lifecycle.Unlock()
	links, err := registry(h.root, ".links.json")
	if err != nil {
		return "", 500, "writeFailed"
	}
	if _, linked := links[source]; linked {
		return "", 404, "noProject"
	}
	src, err := project(h.root, source)
	if err != nil {
		return "", 404, "noProject"
	}
	defer src.Close()
	if dest == "" {
		for i := 1; ; i++ {
			suffix := "-copy"
			if i > 1 {
				suffix += "-" + strconv.Itoa(i)
			}
			dest = source[:min(len(source), 64-len(suffix))] + suffix
			if !errors.Is(available(h.root, dest, links), fs.ErrExist) {
				break
			}
			if ctx.Err() != nil {
				return "", 500, "writeFailed"
			}
		}
	}
	if err = available(h.root, dest, links); errors.Is(err, fs.ErrExist) {
		return "", 409, "projectExists"
	} else if err != nil {
		return "", 500, "writeFailed"
	}
	kind := projectKind(src)
	index := indexByKind[kind]
	file, err := copySource(src, index)
	if err != nil || file == nil {
		return "", 404, "noProject"
	}
	data, err := io.ReadAll(io.LimitReader(file, maxIndex+1))
	file.Close()
	var fields map[string]json.RawMessage
	if err != nil || len(data) > maxIndex || json.Unmarshal(data, &fields) != nil || fields == nil {
		return "", 400, "badIndex"
	}
	var title string
	if json.Unmarshal(fields["title"], &title) != nil || strings.TrimSpace(title) == "" {
		title = source
	}
	var titles map[string]string
	title = strings.TrimSpace(title)
	if lang != "zh" {
		lang = "en"
	}
	if json.Unmarshal(copyTitles, &titles) != nil || titles[lang] == "" {
		return "", 500, "writeFailed"
	}
	title = strings.ReplaceAll(titles[lang], "{{title}}", title)
	fields["title"], _ = json.Marshal(title)
	data, err = json.MarshalIndent(fields, "", "  ")
	if err != nil || len(data)+1 > maxIndex {
		return "", 400, "badIndex"
	}
	stage := ".duplicate-" + rand.Text()
	if err = h.root.Mkdir(stage, 0700); err != nil {
		return "", 500, "writeFailed"
	}
	defer h.root.RemoveAll(stage)
	dst, err := h.root.OpenRoot(stage)
	if err != nil {
		return "", 500, "writeFailed"
	}
	err = copyContents(ctx, src, dst, kind, index)
	if err == nil {
		err = dst.WriteFile(index, append(data, '\n'), 0600)
	}
	dst.Close()
	if err != nil || ctx.Err() != nil {
		return "", 500, "writeFailed"
	}
	if err = available(h.root, dest, links); errors.Is(err, fs.ErrExist) {
		return "", 409, "projectExists"
	}
	if err != nil || h.root.Rename(stage, dest) != nil {
		return "", 500, "writeFailed"
	}
	h.dropSession(dest)
	return dest, 200, ""
}

func copyContents(ctx context.Context, src, dst *os.Root, kind, index string) error {
	return fs.WalkDir(src.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if name == "." || name == index {
			return nil
		}
		if d.IsDir() {
			if !validEntry(name) || strings.EqualFold(path.Base(name), rendersDir) || checkDirs(src, name) != nil {
				return fs.SkipDir
			}
			return nil
		}
		text, allowed := copyPolicy(kind, name)
		if !allowed {
			return nil
		}
		var in *os.File
		if !privateCopyPath(kind, name) {
			in, err = copySource(src, name)
			if err != nil {
				return err
			}
		}
		if in == nil {
			if text {
				return fs.ErrInvalid
			}
			return nil
		}
		defer in.Close()
		if err := dst.MkdirAll(path.Dir(name), 0700); err != nil {
			return err
		}
		out, err := dst.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, in)
		if closeErr := out.Close(); err == nil {
			err = closeErr
		}
		return err
	})
}

func copyPolicy(kind, name string) (text, allowed bool) {
	text = tracked(kind, name) || installedText.MatchString(name)
	return text, validEntry(name) && (text || assetType(name) != "" && (!strings.HasPrefix(name, "data/") || kind == "dashboard"))
}

var credentialName = regexp.MustCompile(`(?i)(^|[._ -])(credentials?|secrets?|tokens?|api[-_ ]?key|private[-_ ]?key|passwords?|passwd|auth)([._ -]|$)`)

func privateCopyPath(kind, name string) bool {
	if kind == "design-system" && (name == "tokens.json" || name == "tokens.css" || name == "api/tokens.md") {
		return false
	}
	if installedText.MatchString(name) {
		name = path.Dir(name)
	}
	for part := range strings.SplitSeq(name, "/") {
		if credentialName.MatchString(part) {
			return true
		}
	}
	return false
}

// Verify the opened inode, including hard links into excluded private trees.
func copySource(dir *os.Root, name string) (*os.File, error) {
	before, err := dir.Lstat(name)
	if err != nil || !before.Mode().IsRegular() {
		return nil, err
	}
	f, err := dir.Open(name)
	if err != nil {
		return nil, err
	}
	actual, err := f.Stat()
	if err != nil || !os.SameFile(before, actual) || checkPath(dir, name) != nil {
		f.Close()
		return nil, fs.ErrInvalid
	}
	if !singleLink(f, actual) {
		f.Close()
		return nil, nil
	}
	return f, nil
}
