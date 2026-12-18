package design

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Convert a deck into a new motion project (apps/server/src/routes/deckMotion.ts,
// .design/deck-to-motion.md). The deck is only read; core's convertDeckToMotion
// (in core.js) builds motion.json, the scenes and the report; the new folder is
// staged and published whole, so a failed conversion leaves nothing behind.

const convertAssetMax = 64 << 20

var notNameChars = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func (h *Handler) registerConvert(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects/{p}/convert-motion", h.convertMotion)
}

type convertNote struct {
	Code   string `json:"code"`
	Slide  string `json:"slide,omitempty"`
	Detail string `json:"detail,omitempty"`
}

func (h *Handler) convertMotion(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("p")
	var body struct {
		Name any `json:"name"`
	}
	json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body)
	requested, _ := body.Name.(string)
	requested = strings.TrimSpace(requested)
	lang := requestLanguage(r)

	dir, state, err := h.openProject(p)
	if err != nil {
		fail(w, 404, "noProject")
		return
	}
	files, plan, extras, code := h.readConversion(dir, state, lang)
	h.releaseProject(dir)
	if code != 0 {
		fail(w, code, plan.err)
		return
	}
	if requested != "" && !projectName.MatchString(requested) {
		fail(w, 400, "badProjectName")
		return
	}
	var report string
	if runCore("convertReport", object{"report": plan.RawReport, "extras": extras, "lang": lang}, &report, 3*time.Second) != nil {
		fail(w, 500, "writeFailed")
		return
	}
	files["CONVERSION.md"] = report
	base := requested
	if base == "" {
		base = p + "-motion"
	}
	stem := strings.TrimRight(trimLen(strings.Trim(notNameChars.ReplaceAllString(base, "-"), "-"), 64), "-")
	if stem == "" {
		stem = "motion"
	}
	h.lifecycle.Lock()
	name := stem
	for i := 2; ; i++ {
		err = publishBlank(h.root, name, files)
		if !errors.Is(err, fs.ErrExist) || i > 1000 {
			break
		}
		name = trimLen(stem, 62) + "-" + strconv.Itoa(i)
	}
	if err == nil {
		h.dropSession(name)
	}
	h.lifecycle.Unlock()
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	reply(w, 200, object{"name": name, "scenes": len(plan.Report.Scenes), "skipped": len(plan.Report.Skipped), "report": report})
}

func trimLen(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

type conversion struct {
	err    string
	Motion string            `json:"motion"`
	Scenes map[string]string `json:"scenes"`
	Report struct {
		Scenes  []json.RawMessage `json:"scenes"`
		Skipped []json.RawMessage `json:"skipped"`
		Assets  []string          `json:"assets"`
	} `json:"-"`
	RawReport json.RawMessage `json:"report"`
}

// readConversion reads the deck and everything the new piece copies, under the source project's lock.
func (h *Handler) readConversion(dir *os.Root, state *session, lang string) (map[string]string, *conversion, []convertNote, int) {
	plan := &conversion{}
	state.mu.Lock()
	defer state.mu.Unlock()
	if projectKind(dir) != "slides" {
		plan.err = "motionFromSlides"
		return nil, plan, nil, 400
	}
	deck := readText(dir, "deck.json")
	if deck == nil {
		plan.err = "noProject"
		return nil, plan, nil, 404
	}
	present := []string{}
	if entries, err := fs.ReadDir(dir.FS(), "slides"); err == nil {
		for _, e := range entries {
			if strings.HasSuffix(strings.ToLower(e.Name()), ".html") {
				present = append(present, "slides/"+e.Name())
			}
		}
	}
	var order []string
	if runCore("deckOrder", object{"deck": deck, "files": present}, &order, 2*time.Second) != nil {
		plan.err = "writeFailed"
		return nil, plan, nil, 500
	}
	slides := []object{}
	for _, id := range order {
		if text, ok := readText(dir, "slides/"+id+".html").(string); ok {
			slides = append(slides, object{"id": id, "source": text})
		}
	}
	if len(slides) == 0 {
		plan.err = "motionNoSlides"
		return nil, plan, nil, 400
	}
	if runCore("convertMotion", object{"deck": deck, "slides": slides, "lang": lang}, plan, 10*time.Second) != nil || json.Unmarshal(plan.RawReport, &plan.Report) != nil {
		plan.err = "writeFailed"
		return nil, plan, nil, 500
	}
	files := map[string]string{"motion.json": plan.Motion}
	for id, source := range plan.Scenes {
		files["scenes/"+id+".html"] = source
	}
	// the files the scenes and faces reference; a folder under uploads/ travels whole
	extras := []convertNote{}
	folders := map[string]bool{}
	for _, rel := range plan.Report.Assets {
		segs := strings.Split(rel, "/")
		if segs[0] == "uploads" && len(segs) > 2 {
			if segs[1] == "linked" && len(segs) > 3 {
				folders[strings.Join(segs[:3], "/")] = true
			} else {
				folders[strings.Join(segs[:2], "/")] = true
			}
			continue
		}
		if b, ok := readEntryBytes(dir, rel); ok {
			files[rel] = string(b)
		} else {
			extras = append(extras, convertNote{Code: "missingAsset", Detail: rel})
		}
	}
	names := make([]string, 0, len(folders))
	for f := range folders {
		names = append(names, f)
	}
	sort.Strings(names)
	for _, folder := range names {
		if checkDirs(dir, folder) != nil {
			extras = append(extras, convertNote{Code: "missingAsset", Detail: folder})
			continue
		}
		found := false
		fs.WalkDir(dir.FS(), folder, func(rel string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if checkDirs(dir, rel) != nil {
					return fs.SkipDir
				}
				return nil
			}
			if b, ok := readEntryBytes(dir, rel); ok {
				files[rel] = string(b)
				found = true
			}
			return nil
		})
		if !found {
			extras = append(extras, convertNote{Code: "missingAsset", Detail: folder})
		}
	}
	return files, plan, extras, 0
}

func readEntryBytes(dir *os.Root, rel string) ([]byte, bool) {
	if !validEntry(rel) || checkPath(dir, rel) != nil {
		return nil, false
	}
	info, err := dir.Lstat(rel)
	if err != nil || !info.Mode().IsRegular() {
		return nil, false
	}
	b, err := read(dir, rel, convertAssetMax)
	return b, err == nil
}
