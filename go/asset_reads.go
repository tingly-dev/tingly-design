package design

import (
	"crypto/sha1"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"strings"
)

func (h *Handler) registerAssets(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects/{p}/entries", h.readResource)
	mux.HandleFunc("GET /api/projects/{p}/entry", h.readResource)
	mux.HandleFunc("GET /api/projects/{p}/assets", h.readResource)
	mux.HandleFunc("POST /api/projects/{p}/assets", h.uploadAsset)
	mux.HandleFunc("PUT /api/projects/{p}/uploads", h.uploadAsset)
	mux.HandleFunc("DELETE /api/projects/{p}/uploads", h.discardUpload)
}

func (h *Handler) readResource(w http.ResponseWriter, r *http.Request) {
	dir, _, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer h.releaseProject(dir)
	switch r.Pattern {
	case "GET /api/projects/{p}/entries":
		reply(w, 200, object{"entries": resourceList(dir, false)})
	case "GET /api/projects/{p}/assets":
		reply(w, 200, resourceList(dir, true))
	case "GET /api/projects/{p}/entry":
		entry(w, r, dir)
	}
}

func resourceList(dir *os.Root, assetsOnly bool) []object {
	items := []object{}
	fs.WalkDir(dir.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || name == "." {
			return nil
		}
		if d.IsDir() {
			if assetsOnly && !strings.Contains(name, "/") && name != "assets" && name != "fonts" && name != "ds" && name != "data" {
				return fs.SkipDir
			}
			if !validEntry(name) || checkDirs(dir, name) != nil {
				return fs.SkipDir
			}
			return nil
		}
		if !validEntry(name) || assetsOnly && assetType(name) == "" {
			return nil
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() {
			return nil
		}
		item := object{"path": name, "size": info.Size()}
		if !assetsOnly {
			item["mtime"] = float64(info.ModTime().UnixNano()) / 1e6
		}
		items = append(items, item)
		return nil
	})
	return items
}

func resourceHeaders(w http.ResponseWriter, typ string) {
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
}

func entry(w http.ResponseWriter, r *http.Request, dir *os.Root) {
	name := r.URL.Query().Get("path")
	if name != "" && !validEntry(name) {
		fail(w, 400, "notProjectFile")
		return
	}
	if checkPath(dir, name) != nil {
		fail(w, 404, "notFound")
		return
	}
	f, err := dir.Open(name)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer f.Close()
	resourceHeaders(w, entryType(name))
	io.Copy(w, f)
}

func raw(w http.ResponseWriter, r *http.Request, dir *os.Root) {
	name := r.PathValue("rel")
	typ := assetType(name)
	if typ == "" || checkPath(dir, name) != nil {
		fail(w, 404, "notFound")
		return
	}
	data, err := read(dir, name, 32<<20)
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	// Node uses the first eight SHA-1 bytes as a cache validator, not for trust.
	digest := sha1.Sum(data)
	tag := fmt.Sprintf(`"%x"`, digest[:8])
	w.Header().Set("ETag", tag)
	w.Header().Set("Access-Control-Allow-Origin", "*")
	resourceHeaders(w, typ)
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Write(data)
}
