package design

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"time"
)

const maxUpload = 20 << 20

// A motion piece's sound may be longer than a picture (core's AUDIO_MAX_BYTES).
const maxAudioUpload = 50 << 20

var unsafeStem = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// Only the two single-file destinations get content-addressed names. Named
// resources are confined to user-owned folders, never installed ds/ copies.
func uploadName(folder, name string, data []byte) string {
	ext := assetExt(name)
	stem := strings.Trim(unsafeStem.ReplaceAllString(strings.TrimSuffix(name, path.Ext(name)), "-"), "-")
	stem = stem[:min(len(stem), 40)]
	if stem == "" {
		stem = "file"
		if folder == "audio" {
			stem = "sound"
		}
	}
	if folder == "" || folder == "uploads" || folder == "audio" {
		if folder == "" {
			folder = "assets"
		}
		sum := sha256.Sum256(data)
		stem += fmt.Sprintf("-%x", sum[:4])
	} else {
		folder = strings.TrimRight(folder, "/")
		if folder != "assets" && !strings.HasPrefix(folder, "assets/") && folder != "fonts" && folder != "data" {
			return ""
		}
	}
	return folder + "/" + stem + "." + ext
}

// A kept folder must not inject a nested project marker or a board into
// the editor's text snapshot. Ordinary HTML attachments are still allowed.
func reservedUpload(name string) bool {
	name = strings.ToLower(name)
	for kind, index := range indexByKind {
		if strings.Contains(name+"/", "/"+index+"/") || tracked(kind, name) {
			return true
		}
	}
	return strings.HasSuffix(name, ".dc.html")
}

func (h *Handler) uploadAsset(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	keep := r.Method == http.MethodPut
	folder, name := q.Get("dir"), q.Get("name")
	rel := q.Get("path")
	refusal := "notAssetPath"
	if keep {
		refusal = "cannotKeep"
		if !validEntry(rel) || !keptPath(rel) || reservedUpload(rel) {
			fail(w, 400, refusal)
			return
		}
	} else {
		ext := assetExt(name)
		allowed := mediaTypes[ext] != ""
		switch folder {
		case "uploads":
			allowed = attachmentExt.MatchString(ext)
		case "data":
			allowed = dataTypes[ext] != ""
		case "audio":
			allowed = audioTypes[ext] != ""
		}
		if !allowed {
			fail(w, 400, "unsupportedFileType")
			return
		}
	}
	// Read through the first excess byte so clients sending a full body can receive the 413.
	limit := int64(maxUpload)
	if !keep && folder == "audio" {
		limit = maxAudioUpload
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		fail(w, 400, "readFailed")
		return
	}
	if int64(len(data)) > limit {
		fail(w, 413, "fileTooLarge")
		return
	}
	if !keep {
		if len(data) == 0 {
			fail(w, 400, "emptyFile")
			return
		}
		rel = uploadName(folder, name, data)
		if assetType(rel) == "" || reservedUpload(rel) {
			fail(w, 400, refusal)
			return
		}
	}
	// Read the bounded body before pinning the project against lifecycle changes.
	dir, s, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer h.releaseProject(dir)
	created, err := s.storeResource(dir, rel, data)
	if errors.Is(err, fs.ErrInvalid) {
		fail(w, 400, refusal)
		return
	}
	if errors.Is(err, fs.ErrExist) {
		fail(w, 409, "conflict")
		return
	}
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}

	result := object{"path": rel, "size": len(data)}
	if !keep {
		result["type"] = assetType(rel)
	}
	if !keep && folder == "uploads" {
		// a request's attachment: remembered until a request sends it, so one never sent is cleaned up
		result["created"] = created
		if created {
			h.pending.note(r.PathValue("p"), rel, time.Now())
			go h.sweepPendingUploads(time.Now())
		}
	}
	reply(w, 200, result)
}

// storeResource writes a new resource and reports whether this call created it (false when the
// same bytes were already there).
func (s *session) storeResource(dir *os.Root, rel string, data []byte) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if checkPath(dir, rel) != nil {
		return false, fs.ErrInvalid
	}
	created, err := createResource(dir, rel, data)
	if created {
		s.publish(object{"type": "assets", "path": rel})
	}
	if err == nil && dsSourceChanged(dir, rel) {
		s.regenDs(dir, "human")
	}
	return created, err
}

// Link publishes complete bytes without rename's implicit overwrite. A retry
// succeeds only if the bytes match, including on a truncated hash collision.
func createResource(dir *os.Root, rel string, data []byte) (bool, error) {
	if err := dir.MkdirAll(path.Dir(rel), 0755); err != nil {
		return false, err
	}
	tmp := path.Dir(rel) + "/.upload-" + rand.Text()
	f, err := dir.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return false, err
	}
	defer dir.Remove(tmp)
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return false, err
	}
	if closeErr != nil {
		return false, closeErr
	}
	err = dir.Link(tmp, rel)
	if errors.Is(err, fs.ErrExist) && checkPath(dir, rel) == nil {
		if old, e := read(dir, rel, int64(len(data))); e == nil && bytes.Equal(old, data) {
			return false, nil
		}
	}
	return err == nil, err
}
