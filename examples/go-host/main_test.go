package main

import (
	"bufio"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestIndependentMounts(t *testing.T) {
	mux := http.NewServeMux()
	returned := make(chan struct{}, 2)
	add := func(prefix string) func() error {
		root := t.TempDir()
		if err := os.CopyFS(filepath.Join(root, "demo"), os.DirFS("../../script/fixtures/backend-canvas")); err != nil {
			t.Fatal(err)
		}
		h, err := mount(mux, root, prefix, nil, func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("X-Session") != prefix {
					w.WriteHeader(403)
					return
				}
				next.ServeHTTP(w, r)
				if strings.HasSuffix(r.URL.Path, "/events") {
					returned <- struct{}{}
				}
			})
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := h.Close(); err != nil {
				t.Error(err)
			}
		})
		return h.Close
	}
	closeA := add("/a")
	add("/b")
	srv := httptest.NewServer(mux)
	defer srv.Close()
	client := srv.Client()
	client.Timeout = 5 * time.Second
	call := func(session, path, body string, status int) *http.Response {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "PUT"
		}
		req, err := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Session", session)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != status {
			res.Body.Close()
			t.Fatalf("%s: %d, want %d", path, res.StatusCode, status)
		}
		return res
	}
	read := func(session, path, body string, status int) string {
		t.Helper()
		res := call(session, path, body, status)
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	const a = "/a/api/projects/demo/"
	const b = "/b/api/projects/demo/"
	for _, p := range []string{"events", "raw/assets/pixel.png", "files"} {
		read("/b", a+p, "", 403)
	}
	read("/a", a+"raw/assets/pixel.png", "", 200)
	read("/a", "/a/a/api/health", "", 404)
	if !strings.Contains(read("/a", "/a/api/health", "", 200), `"basePath":"/a"`) {
		t.Fatal("mount path")
	}
	const write = `{"content":"a-only","baseVersion":null}`
	read("/a", a+"file?path=new.dc.html", write, 200)
	read("/a", a+"file?path=new.dc.html", write, 409)
	if !strings.Contains(read("/a", a+"files", "", 200), "a-only") || strings.Contains(read("/b", b+"files", "", 200), "a-only") || strings.Contains(read("/b", b+"journal", "", 200), "new.dc.html") {
		t.Fatal("files or journal crossed mounts")
	}
	for _, cancel := range []bool{true, false} {
		stream := call("/a", a+"events", "", 200)
		line, err := bufio.NewReader(stream.Body).ReadString('\n')
		if err != nil || line != "event: hello\n" {
			stream.Body.Close()
			t.Fatalf("hello: %q %v", line, err)
		}
		if cancel {
			stream.Body.Close()
		} else if err := closeA(); err != nil {
			t.Fatal(err)
		}
		select {
		case <-returned:
		case <-time.After(2 * time.Second):
			t.Fatal("stream did not exit")
		}
		stream.Body.Close()
	}
	read("/a", a+"files", "", 503)
	read("/b", b+"files", "", 200)
}
