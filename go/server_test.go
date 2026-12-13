package design

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
)

const prefix = "/td/api/projects/demo/"

func fixture(t *testing.T, token string) *Handler {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "demo")
	if err := os.CopyFS(dir, os.DirFS("../projects/tingly-box-console-canvas")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "uploads", "a b.png"), []byte("picture"), 0600); err != nil {
		t.Fatal(err)
	}
	d, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", APIToken: token})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	return d
}

func request(h http.Handler, method, path, body, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func check(t *testing.T, w *httptest.ResponseRecorder, status int, contains string) {
	t.Helper()
	if w.Code != status || !strings.Contains(w.Body.String(), contains) {
		t.Fatalf("got %d %.200s; want %d %s", w.Code, w.Body.String(), status, contains)
	}
}

func TestAccess(t *testing.T) {
	h := fixture(t, "secret")
	for _, path := range []string{"/td/api/health", prefix + "files", prefix + "raw/uploads/a%20b.png"} {
		for _, token := range []string{"", "wrong"} {
			check(t, request(h, "GET", path+"?token=secret", "", token), 401, "unauthorized")
		}
		check(t, request(h, "GET", path, "", "secret"), 200, "")
	}
	check(t, request(h, "GET", "/td/api/health", "", "secret"), 200, `"assets":false`)
	check(t, request(h, "PUT", prefix+"file?path=canvas.json", "", ""), 401, "unauthorized")
	check(t, request(h, "GET", prefix+"events", "", ""), 401, "unauthorized")
}

func TestScope(t *testing.T) {
	s := fixture(t, "")
	h := s
	for _, p := range []string{"demo/child/canvas.json", "demo/child/hidden.dc.html", "private.dc.html"} {
		if err := s.root.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := s.root.WriteFile(p, []byte("private"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []string{"demo/link.dc.html", "demo/uploads/link.png"} {
		if err := s.root.Symlink("../private.dc.html", p); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"../private.dc.html", "uploads/a b.png", ".git/config", "child/hidden.dc.html", "link.dc.html", "node_modules/a.dc.html"} {
		check(t, request(h, "PUT", prefix+"file?path="+url.QueryEscape(name), `{"content":"x","baseVersion":null}`, ""), 400, "notProjectFile")
	}
	for _, name := range []string{"uploads/link.png", "canvas.json", "uploads/%2e%2e/private.png", "uploads/missing.png"} {
		check(t, request(h, "GET", prefix+"raw/"+name, "", ""), 404, "notFound")
	}
	w := request(h, "GET", prefix+"files", "", "")
	check(t, w, 200, "Main.dc.html")
	if strings.Contains(w.Body.String(), "private") {
		t.Fatal("scope leak")
	}
	check(t, request(h, "GET", "/td/api/projects/%2e%2e/files", "", ""), 404, "notFound")
}

func TestCAS(t *testing.T) {
	s := fixture(t, "")
	h := s
	target := prefix + "file?path=sub%2Ftest.dc.html"
	check(t, request(h, "PUT", target, `{}`, ""), 400, "contentMissing")
	check(t, request(h, "PUT", target, `{"content":"x","baseVersion":"stale"}`, ""), 409, `"current":null`)
	check(t, request(h, "PUT", target, `{"content":"x","baseVersion":null}`, ""), 200, "2d711642b726")
	check(t, request(h, "PUT", target, `{"content":"x","baseVersion":"2d711642b726"}`, ""), 200, "unchanged")
	check(t, request(h, "PUT", target+"&baseVersion=2d711642b726", `{"content":"y","baseVersion":null}`, ""), 409, `"content":"x"`)
	results := make(chan int, 2)
	for _, text := range []string{"one", "two"} {
		go func() {
			results <- request(h, "PUT", target, fmt.Sprintf(`{"content":%q,"baseVersion":"2d711642b726"}`, text), "").Code
		}()
	}
	if a, b := <-results, <-results; a+b != 609 {
		t.Fatalf("concurrent saves: %d %d", a, b)
	}
	reopened, err := NewHandler(Options{ProjectsDir: s.root.Name(), BasePath: s.base})
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	w := request(reopened, "GET", prefix+"files", "", "")
	var data struct{ Files map[string]fileState }
	if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	f := data.Files["sub/test.dc.html"]
	if f.Content != "one" && f.Content != "two" || f.Version != version([]byte(f.Content)) {
		t.Fatal(f)
	}
	check(t, request(h, "DELETE", target+"&baseVersion=stale", "", ""), 409, f.Version)
	check(t, request(h, "DELETE", target+"&baseVersion="+f.Version, "", ""), 200, `"ok":true`)
}

func TestEvents(t *testing.T) {
	h := fixture(t, "secret")
	srv := httptest.NewServer(h)
	defer srv.Close()
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get(srv.URL + prefix + "events?token=secret")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	reader := bufio.NewReader(res.Body)
	line := func(want string) {
		t.Helper()
		got, err := reader.ReadString('\n')
		if err != nil || !strings.Contains(got, want) {
			t.Fatalf("%s %v", got, err)
		}
	}
	line("event: hello")
	line("data: {}")
	line("\n")
	check(t, request(h, "PUT", prefix+"file?path=a.dc.html", `{"content":"new","baseVersion":null,"summary":"created"}`, "secret"), 200, "version")
	line(`"type":"file"`)
	line("\n")
	line(`"type":"journal"`)
	check(t, request(h, "GET", prefix+"journal", "", "secret"), 200, "created")
}

func TestGoja(t *testing.T) {
	h := fixture(t, "")
	w := request(h, "GET", "/td/api/projects", "", "")
	check(t, w, 200, `"count":5`)
	check(t, w, 200, `"boards":[{"h":760,"title":"Team settings"`)
	c, err := h.card(`{"title":"throw Error()","order":["missing","b"],"boards":{"a":{},"b":{}}}`)
	if err != nil || c["count"] != float64(2) || c["title"] != "throw Error()" {
		t.Fatal(c, err)
	}
	if _, err := h.card(strings.Repeat(" ", maxIndex+1)); err == nil {
		t.Fatal("index limit")
	}
	if _, err := runJS(goja.MustCompile("test", "for(;;){}", true), "", time.Millisecond); err == nil {
		t.Fatal("deadline")
	}
	got, err := runJS(goja.MustCompile("test", `[typeof require,typeof process,typeof fetch].join(',')`, true), "", time.Second)
	if err != nil || got != "undefined,undefined,undefined" {
		t.Fatal(got, err)
	}
}

func TestHealth(t *testing.T) {
	h := fixture(t, "")
	w := request(h, "GET", "/td/api/health", "", "")
	for _, field := range []string{`"ok":true`, `"protocol":2`, `"basePath":"/td"`, `"claudeCli":false`, `"projectsDir":""`, `"links":false`, `"write":true`, `"assets":true`, `"events":true`, `"history":false`} {
		check(t, w, 200, field)
	}
	check(t, request(h, "GET", "/td/api/ai-config", "", ""), 404, "notFound")
}

func TestHandlerOptions(t *testing.T) {
	root := t.TempDir()
	for _, opts := range []Options{{}, {ProjectsDir: root, BasePath: "relative"}, {ProjectsDir: root, BasePath: "/a/../b"}} {
		if h, err := NewHandler(opts); err == nil {
			h.Close()
			t.Fatalf("accepted %+v", opts)
		}
	}
	t.Setenv("DC_API_TOKEN", "not-a-library-option")
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/nested/td/"})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	check(t, request(h, "GET", "/nested/td/api/health", "", ""), 200, `"basePath":"/nested/td"`)
	check(t, request(h, "GET", "/api/health", "", ""), 404, "")
}

func TestGojaCapacityPerHandler(t *testing.T) {
	a, b := fixture(t, ""), fixture(t, "")
	for range cap(a.slots) {
		a.slots <- struct{}{}
	}
	if _, err := a.card(`{}`); err == nil {
		t.Fatal("expected busy handler")
	}
	check(t, request(b, "GET", "/td/api/projects", "", ""), 200, `"count":5`)
}
