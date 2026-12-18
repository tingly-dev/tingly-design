package design

import (
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func assetFixture(t *testing.T, token string) (*Handler, string) {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "demo")
	for _, name := range []string{"canvas.json", ".secret", ".history/go-journal.json", ".history/nested/internal.png", "notes/index.html", "uploads/site/main.js", "assets/Logo/a.svg", "ds/base/fonts/a.ttc", "child/doc.json", "child/private.txt", "node_modules/private.txt"} {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", APIToken: token})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h, dir
}

func TestResourceReads(t *testing.T) {
	h, _ := assetFixture(t, "secret")
	get := func(path string) *httptest.ResponseRecorder { return request(h, "GET", prefix+path, "", "secret") }
	for _, p := range []string{"entries", "assets", "entry?path=canvas.json", "raw/uploads/site/main.js"} {
		check(t, request(h, "GET", prefix+p, "", ""), 401, "unauthorized")
	}
	w := get("entries")
	check(t, w, 200, "uploads/site/main.js")
	for _, s := range []string{"child/", "node_modules", ".secret", ".history"} {
		if strings.Contains(w.Body.String(), s) {
			t.Fatal(w.Body.String())
		}
	}
	var list struct {
		Entries []struct {
			Path  string
			Size  int
			Mtime float64
		}
	}
	if json.Unmarshal(w.Body.Bytes(), &list) != nil || len(list.Entries) != 5 || list.Entries[0].Mtime <= 0 || list.Entries[0].Size != 2 {
		t.Fatal(w.Body.String())
	}
	w = get("assets")
	check(t, w, 200, "ds/base/fonts/a.ttc")
	check(t, w, 200, "assets/Logo/a.svg")
	if strings.Contains(w.Body.String(), "uploads/") || strings.Contains(w.Body.String(), "mtime") {
		t.Fatal(w.Body.String())
	}
	for p, mime := range map[string]string{
		"entry?path=notes/index.html":  "text/plain; charset=utf-8",
		"raw/uploads/site/main.js":     "text/plain; charset=utf-8",
		"raw/ds/base/fonts/a.ttc":      "font/collection",
		"entry?path=assets/Logo/a.svg": "image/svg+xml",
	} {
		w = get(p)
		check(t, w, 200, "{}")
		if w.Header().Get("Content-Type") != mime || w.Header().Get("Content-Security-Policy") != "default-src 'none'; style-src 'unsafe-inline'; img-src data:" || w.Header().Get("Cache-Control") != "private, no-cache" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatal(w.Header())
		}
	}
	for _, name := range []string{".secret", ".history/go-journal.json", ".history/nested/internal.png", "../file", "node_modules/private.txt", "notes/.hidden", "/etc/passwd"} {
		check(t, get("entry?path="+url.QueryEscape(name)), 400, "notProjectFile")
	}
	check(t, get("entry?path=child/private.txt"), 404, "notFound")
	for _, p := range []string{".history/go-journal.json", ".history/nested/internal.png"} {
		check(t, get("raw/"+p), 404, "notFound")
	}

}

func TestResourceUpload(t *testing.T) {
	h, _ := assetFixture(t, "")
	for endpoint, result := range map[string]string{
		"assets?name=Logo%20A.PNG":               "assets/Logo-A-ba7816bf.png",
		"assets?name=photo.jpg&dir=uploads":      "uploads/photo-ba7816bf.jpg",
		"assets?name=brief.pdf&dir=uploads":      "uploads/brief-ba7816bf.pdf",
		"assets?name=x.svg&dir=assets/Icons":     "assets/Icons/x.svg",
		"assets?name=x.ttc&dir=fonts":            "fonts/x.ttc",
		"assets?dir=data&name=x.csv":             "data/x.csv",
		"assets?name=Theme%20Song.MP3&dir=audio": "audio/Theme-Song-ba7816bf.mp3",
		"uploads?path=uploads/site/style.css":    "uploads/site/style.css",
	} {
		method := "POST"
		if strings.HasPrefix(endpoint, "uploads?") {
			method = "PUT"
		}
		for range 2 {
			check(t, request(h, method, prefix+endpoint, "abc", ""), 200, result)
		}
		check(t, request(h, "GET", prefix+"raw/"+result, "", ""), 200, "abc")
	}
	check(t, request(h, "POST", prefix+"assets?name=x.ttc&dir=fonts", "other", ""), 409, "conflict")
	check(t, request(h, "GET", prefix+"entry?path=fonts/x.ttc", "", ""), 200, "abc")
}

func TestResourceRefusals(t *testing.T) {
	h, dir := assetFixture(t, "secret")
	for _, tc := range []struct{ method, path, body, code string }{
		{"POST", "assets?name=x.png", "", "emptyFile"},
		{"POST", "assets?name=x.js", "x", "unsupportedFileType"},
		{"POST", "assets?name=x.ttf&dir=uploads", "x", "unsupportedFileType"},
		{"POST", "assets?name=x.png&dir=audio", "x", "unsupportedFileType"},
		{"POST", "assets?name=x.png&dir=../x", "x", "notAssetPath"},
		{"POST", "assets?name=x.png&dir=ds/base/assets", "x", "notAssetPath"},
		{"PUT", "uploads?path=.history/go-journal.json", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/.history/go-journal.json", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/linked/a/x.dash.json", "x", "cannotKeep"},
		{"PUT", "uploads?path=canvas.json", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/.x/a.js", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/doc.json/a.txt", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/doc.json", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/a.dc.html", "x", "cannotKeep"},
		{"PUT", "uploads?path=uploads/node_modules/x.js", "x", "cannotKeep"},
	} {
		check(t, request(h, tc.method, prefix+tc.path, tc.body, ""), 401, "unauthorized")
		check(t, request(h, tc.method, prefix+tc.path, tc.body, "secret"), 400, tc.code)
	}
	check(t, request(h, "POST", prefix+"assets?name=a.png", strings.Repeat("x", 20<<20+1), "secret"), 413, "fileTooLarge")
	// a sound may be larger than a picture, up to 50 MB
	check(t, request(h, "POST", prefix+"assets?name=a.mp3&dir=audio", strings.Repeat("x", 20<<20+1), "secret"), 200, "audio/a-")
	check(t, request(h, "POST", prefix+"assets?name=b.mp3&dir=audio", strings.Repeat("x", 50<<20+1), "secret"), 413, "fileTooLarge")
	if err := os.Symlink(filepath.Join(dir, "notes"), filepath.Join(dir, "uploads", "link")); err != nil {
		t.Skip(err)
	}
	check(t, request(h, "GET", prefix+"entry?path=uploads/link/index.html", "", "secret"), 404, "notFound")
	check(t, request(h, "PUT", prefix+"uploads?path=uploads/link/new.js", "abc", "secret"), 400, "cannotKeep")
	if _, err := os.Stat(filepath.Join(dir, "notes", "new.js")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func TestResourceConditional(t *testing.T) {
	h, _ := assetFixture(t, "secret")
	const tag = `"bf21a9e8fbc5a384"`
	for _, authenticated := range []bool{false, true} {
		req := httptest.NewRequest("GET", prefix+"raw/assets/Logo/a.svg?token=secret", nil)
		req.Header.Set("If-None-Match", tag)
		if authenticated {
			req.Header.Set("Authorization", "Bearer secret")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if authenticated {
			check(t, w, 304, "")
			if w.Body.Len() != 0 || w.Header().Get("ETag") != tag || w.Header().Get("Access-Control-Allow-Origin") != "*" || w.Header().Get("Cache-Control") != "private, no-cache" {
				t.Fatal(w.Header())
			}
		} else {
			check(t, w, 401, "unauthorized")
			if w.Header().Get("ETag") != "" {
				t.Fatal(w.Header())
			}
		}
	}
}

func TestResourceConcurrentCreate(t *testing.T) {
	h, _ := assetFixture(t, "")
	results := make(chan int, 2)
	for _, body := range []string{"first", "second"} {
		go func() { results <- request(h, "PUT", prefix+"uploads?path=uploads/site/a.txt", body, "").Code }()
	}
	a, b := <-results, <-results
	if !(a == 200 && b == 409 || b == 200 && a == 409) {
		t.Fatalf("statuses %d %d", a, b)
	}
}
