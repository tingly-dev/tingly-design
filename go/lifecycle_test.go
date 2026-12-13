package design

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLifecycleHTTP(t *testing.T) {
	root := t.TempDir()
	start := func() *httptest.Server {
		h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", APIToken: "secret"})
		if err != nil {
			t.Fatal(err)
		}
		srv := httptest.NewServer(h)
		t.Cleanup(func() { h.Close(); srv.Close() })
		return srv
	}
	srv := start()
	client := &http.Client{Timeout: 4 * time.Second}
	call := func(method, path, body string, status int) string {
		t.Helper()
		req, e := http.NewRequest(method, srv.URL+"/td/api/"+path, strings.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		req.Header.Set("Authorization", "Bearer secret")
		req.Header.Set("Content-Type", "application/json")
		res, e := client.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer res.Body.Close()
		b, e := io.ReadAll(res.Body)
		if e != nil || res.StatusCode != status {
			t.Fatalf("%s %s: %d %s %v", method, path, res.StatusCode, b, e)
		}
		return string(b)
	}
	for kind := range seeds {
		body := `{"kind":"` + kind + `","name":"` + kind + `","title":"First"}`
		call("POST", "projects", body, 200)
		call("POST", "projects", body, 409)
	}
	srv.Close()
	srv = start()
	for kind := range seeds {
		path := "projects/" + kind
		if !strings.Contains(call("GET", path+"/files", "", 200), "First") {
			t.Fatal(kind)
		}
		call("PATCH", path, `{"title":" Second  title "}`, 200)
		stream, err := client.Get(srv.URL + "/td/api/" + path + "/events?token=secret")
		if err != nil {
			t.Fatal(err)
		}
		// Private state belongs to the folder, not its old session key.
		marker := filepath.Join(".history", "versions", "sentinel")
		history := filepath.Join(root, kind, marker)
		if err := os.MkdirAll(filepath.Dir(history), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(history, []byte(kind), 0600); err != nil {
			t.Fatal(err)
		}
		var moved struct{ ID string }
		if err = json.Unmarshal([]byte(call("DELETE", path, "", 200)), &moved); err != nil || moved.ID == "" {
			t.Fatal(moved, err)
		}
		call("GET", path+"/files", "", 404)
		call("POST", "projects", `{"name":"`+kind+`","title":"Replacement"}`, 200)
		if data, e := io.ReadAll(stream.Body); e != nil || !strings.Contains(string(data), "hello") || strings.Contains(string(data), "Replacement") {
			t.Fatal(string(data), e)
		}
		stream.Body.Close()
		if _, e := os.Lstat(history); !os.IsNotExist(e) {
			t.Fatal("replacement inherited old history", e)
		}
		if strings.Contains(call("GET", path+"/journal", "", 200), indexByKind[kind]) {
			t.Fatal("replacement inherited old journal")
		}
		if b, e := os.ReadFile(filepath.Join(root, ".trash", moved.ID, marker)); e != nil || string(b) != kind {
			t.Fatal("trash lost history", e)
		}
		trash := call("GET", "trash", "", 200)
		if !strings.Contains(trash, moved.ID) || !strings.Contains(trash, "Second title") {
			t.Fatal(trash)
		}
		restore := "trash/" + moved.ID + "/restore"
		if !strings.Contains(call("POST", restore, "", 200), kind+"-2") {
			t.Fatal(kind)
		}
		call("POST", restore, "", 404)
		if b, e := os.ReadFile(filepath.Join(root, kind+"-2", marker)); e != nil || string(b) != kind {
			t.Fatal("restore lost history", e)
		}
		if !strings.Contains(call("GET", path+"-2/files", "", 200), "Second title") || !strings.Contains(call("GET", path+"/files", "", 200), "Replacement") {
			t.Fatal(kind)
		}
	}
}

func TestLifecycleScope(t *testing.T) {
	h := fixture(t, "secret")
	const base = "/td/api/"
	check(t, request(h, "POST", base+"projects", `{"name":"bad"}`, ""), 401, "unauthorized")
	for _, body := range []string{`{"name":"../bad"}`, `{"name":"bad","size":[0,100]}`, `{"name":"bad","path":"elsewhere"}`, `{"name":"bad","git":true}`, `{"name":"bad","template":"x"}`} {
		check(t, request(h, "POST", base+"projects", body, "secret"), 400, "")
	}
	if _, err := h.root.Lstat("bad"); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if err := h.root.Symlink("demo", ".trash"); err != nil {
		t.Fatal(err)
	}
	if w := request(h, "DELETE", base+"projects/demo", "", "secret"); w.Code < 400 {
		t.Fatal(w.Code)
	}
	check(t, request(h, "GET", prefix+"files", "", "secret"), 200, "canvas.json")
	check(t, request(h, "DELETE", base+"trash", "", "secret"), 404, "")
}

func TestLifecycleGit(t *testing.T) {
	h := fixture(t, "")
	for _, body := range []string{`{"name":"plain"}`, `{"name":"explicit","git":false}`} {
		check(t, request(h, "POST", "/td/api/projects", body, ""), 200, `"ok":true`)
	}
	check(t, request(h, "POST", "/td/api/projects", `{"name":"unsupported","git":true}`, ""), 400, "unsupportedGit")
	if _, err := h.root.Lstat("unsupported"); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}
