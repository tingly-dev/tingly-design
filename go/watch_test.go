package design

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type feed struct {
	io.ReadCloser
	reader *bufio.Reader
}

func subscribe(t *testing.T, h *Handler) *feed {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	c := http.Client{Timeout: 5 * time.Second}
	res, err := c.Get(srv.URL + prefix + "events")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	f := &feed{res.Body, bufio.NewReader(res.Body)}
	for _, want := range []string{"event: hello\n", "data: {}\n", "\n"} {
		if line, err := f.reader.ReadString('\n'); err != nil || line != want {
			t.Fatalf("hello %q %v", line, err)
		}
	}
	return f
}

func (f *feed) expect(t *testing.T, kind, actor, name, text string) {
	t.Helper()
	line, err := f.reader.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	var e struct {
		Type, Actor, Path, Content, Version string
		Entry                               struct{ Actor, File string }
	}
	if len(line) < 6 || json.Unmarshal([]byte(line[6:]), &e) != nil {
		t.Fatalf("bad frame %q", line)
	}
	if kind == "journal" {
		e.Actor, e.Path = e.Entry.Actor, e.Entry.File
	}
	if e.Type != kind || e.Actor != actor || e.Path != name || e.Content != text || kind == "file" && e.Version != version([]byte(text)) {
		t.Fatalf("unexpected frame %q", line)
	}
	if l, _ := f.reader.ReadString('\n'); l != "\n" {
		t.Fatal("missing separator")
	}
}

func TestExternalEvents(t *testing.T) {
	h := fixture(t, "")
	first := subscribe(t, h)
	f := subscribe(t, h)
	dir, state, err := h.openProject("demo")
	if err != nil {
		t.Fatal(err)
	}
	slow, err := state.subscribe(h, "demo", dir)
	h.releaseProject(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer state.unsubscribe(slow)
	for len(slow) < cap(slow) {
		slow <- []byte("queued")
	}
	const file = "outside.dc.html"
	for _, text := range []string{"one", "two", ""} {
		kind := "file"
		var err error
		if text == "" {
			kind = "delete"
			err = h.root.Remove("demo/" + file)
		} else {
			err = h.root.WriteFile("demo/"+file, []byte(text), 0600)
		}
		if err != nil {
			t.Fatal(err)
		}
		f.expect(t, kind, "external", file, text)
		f.expect(t, "journal", "external", file, "")
		if text != "" {
			first.expect(t, kind, "external", file, text)
			first.expect(t, "journal", "external", file, "")
		}
		if text == "two" {
			first.Close()
		}
		state.mu.Lock()
		stuck := state.listeners[slow]
		state.mu.Unlock()
		if stuck {
			t.Fatal("slow subscriber not evicted")
		}
	}
}

func waitIdle(t *testing.T, s *session) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		idle := len(s.listeners) == 0 && s.watch == nil
		s.mu.Unlock()
		if idle {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("listeners or ticker still active")
}

func TestWatchLifetime(t *testing.T) {
	h := fixture(t, "")
	f := subscribe(t, h)
	v, _ := h.sessions.Load("demo")
	old := v.(*session)
	f.Close()
	waitIdle(t, old)
	oldFeed := subscribe(t, h)
	h.lifecycle.Lock()
	err := h.root.Rename("demo", "retired")
	h.dropSession("demo")
	h.lifecycle.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err = h.root.Mkdir("demo", 0700); err != nil {
		t.Fatal(err)
	}
	if err = h.root.WriteFile("demo/canvas.json", []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	fresh := subscribe(t, h)
	check(t, request(h, "PUT", prefix+"file?path=new.dc.html", `{"baseVersion":null,"content":"fresh"}`, ""), 200, "version")
	fresh.expect(t, "file", "human", "new.dc.html", "fresh")
	fresh.expect(t, "journal", "human", "new.dc.html", "")
	if _, err := oldFeed.reader.ReadByte(); err != io.EOF {
		t.Fatalf("old feed: %v", err)
	}
	waitIdle(t, old)
	v, _ = h.sessions.Load("demo")
	h.Close()
	if _, err := fresh.reader.ReadByte(); err != io.EOF {
		t.Fatalf("closed handler: %v", err)
	}
	waitIdle(t, v.(*session))
}

func TestWatchScopeAndDedup(t *testing.T) {
	h := fixture(t, "")
	other := fixture(t, "")
	f := subscribe(t, h)
	g := subscribe(t, other)
	for _, name := range []string{".private", "nested", "node_modules"} {
		if err := h.root.Mkdir("demo/"+name, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"nested/doc.json", "nested/a.dc.html", ".private/a.dc.html", "node_modules/a.dc.html", "secret.txt"} {
		if err := h.root.WriteFile("demo/"+name, []byte("secret"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.root.Symlink("secret.txt", "demo/alias.dc.html"); err != nil {
		t.Fatal(err)
	}
	const file = "own.dc.html"
	check(t, request(h, "PUT", prefix+"file?path="+file, `{"content":"first","baseVersion":null}`, ""), 200, "version")
	f.expect(t, "file", "human", file, "first")
	f.expect(t, "journal", "human", file, "")
	time.Sleep(2 * watchInterval)
	check(t, request(h, "DELETE", prefix+"file?path="+file+"&baseVersion="+version([]byte("first")), "", ""), 200, "ok")
	f.expect(t, "delete", "human", file, "")
	f.expect(t, "journal", "human", file, "")
	time.Sleep(2 * watchInterval)
	for i, handler := range []*Handler{h, other} {
		text := []string{"first", "other"}[i]
		if err := handler.root.WriteFile("demo/"+file, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
		stream := []*feed{f, g}[i]
		stream.expect(t, "file", "external", file, text)
		stream.expect(t, "journal", "external", file, "")
		var entries []journalEntry
		if err := json.Unmarshal(request(handler, "GET", prefix+"journal", "", "").Body.Bytes(), &entries); err != nil || len(entries) != []int{3, 1}[i] {
			t.Fatalf("journal count %d: %v", len(entries), err)
		}
	}
}

func TestWatchKinds(t *testing.T) {
	for kind, index := range indexByKind {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			h := fixture(t, "")
			if err := h.root.Remove("demo/canvas.json"); err != nil {
				t.Fatal(err)
			}
			if err := h.root.WriteFile("demo/"+index, []byte("{}"), 0600); err != nil {
				t.Fatal(err)
			}
			f := subscribe(t, h)
			if err := h.root.WriteFile("demo/"+index, []byte("{ }"), 0600); err != nil {
				t.Fatal(err)
			}
			f.expect(t, "file", "external", index, "{ }")
			f.expect(t, "journal", "external", index, "")
		})
	}
}
