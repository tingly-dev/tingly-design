package main

// A reference design.PageRenderer: how a host draws a page for linked pages
// (.design/go-linked-pages.md). It is what the Node server does in
// apps/server/src/pageExport.ts, cut to the one job: headless Chrome opens the
// host's own editor on the project, waits for window.tinglyDesign (the
// editor's headless.ts), shows the page and runs the Export menu's item, and
// hands back the PNG that item saved.
//
// Standard library only: Chrome is driven over --remote-debugging-pipe (file
// descriptors 3 and 4, NUL-separated JSON), so no port is opened. Unix only.
//
// Tingly Box does the same against its own editor and its own Chrome: the
// editor address it serves, and its session as a cookie (never a header: an
// extra header would go to every address the work loads, other sites too).

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	design "github.com/tingly-dev/tingly-design/go"
)

// ChromeRenderer draws pages in a fresh headless Chrome per page.
type ChromeRenderer struct {
	Chrome string // the browser binary
	Editor string // the editor's address, e.g. https://host/design/ (?p= is added)
	// Cookies are set for the editor's address before it opens: the host's
	// session, so the editor's API calls are the host's like any other tab.
	Cookies []*http.Cookie
	// NoSandbox turns Chrome's own sandbox off. Only for an operator who has
	// to (a container without user namespaces); never set it by default.
	NoSandbox bool
	// TempDir is where each Chrome gets a profile folder of its own. Chrome's
	// single-instance socket lives under it and a Unix socket path is at most
	// 108 bytes, so a deep TMPDIR crashes Chrome; empty means /tmp.
	TempDir string
}

var _ design.PageRenderer = (*ChromeRenderer)(nil)

func (c *ChromeRenderer) RenderPage(ctx context.Context, job design.PageRender) ([]byte, error) {
	png, err := c.render(ctx, job)
	if err != nil {
		log.Printf("render %s %s: %v", job.Project, job.Page, err)
	}
	return png, err
}

func (c *ChromeRenderer) render(ctx context.Context, job design.PageRender) ([]byte, error) {
	base := c.TempDir
	if base == "" {
		base = "/tmp"
	}
	dir, err := os.MkdirTemp(base, "td-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	args := []string{"--headless=new", "--remote-debugging-pipe", "--user-data-dir=" + dir + "/p", "--no-first-run", "--no-default-browser-check",
		"--hide-scrollbars", "--mute-audio", "--window-size=1600,1000", "--lang=" + job.Lang}
	if c.NoSandbox {
		args = append(args, "--no-sandbox")
	}
	cmd := exec.CommandContext(ctx, c.Chrome, append(args, "about:blank")...)
	cmd.Env = append(os.Environ(), "TMPDIR="+dir)
	// Chrome reads commands on fd 3 and writes answers on fd 4
	toChrome, ourWrite, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	ourRead, fromChrome, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	cmd.ExtraFiles = []*os.File{toChrome, fromChrome}
	var stderr tail
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	toChrome.Close()
	fromChrome.Close()
	cdp := newCDP(ourWrite, ourRead)
	defer func() {
		cdp.call(context.Background(), "Browser.close", nil, "")
		ourWrite.Close()
		done := make(chan struct{})
		go func() { cmd.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			cmd.Process.Kill()
			<-done
		}
		ourRead.Close()
	}()

	var target struct{ TargetID string }
	if err := cdp.into(ctx, "Target.createTarget", map[string]any{"url": "about:blank"}, "", &target); err != nil {
		return nil, fmt.Errorf("%w: %s", err, stderr.String())
	}
	var attached struct{ SessionID string }
	if err := cdp.into(ctx, "Target.attachToTarget", map[string]any{"targetId": target.TargetID, "flatten": true}, "", &attached); err != nil {
		return nil, err
	}
	s := attached.SessionID
	address, err := url.Parse(c.Editor)
	if err != nil {
		return nil, err
	}
	for _, k := range c.Cookies {
		cookie := map[string]any{"name": k.Name, "value": k.Value, "url": address.Scheme + "://" + address.Host + "/", "httpOnly": k.HttpOnly, "secure": k.Secure}
		if k.Path != "" {
			cookie["path"] = k.Path
		}
		if err := cdp.into(ctx, "Network.setCookie", cookie, s, nil); err != nil {
			return nil, err
		}
	}
	q := address.Query()
	q.Set("p", job.Project)
	q.Set("lang", job.Lang)
	address.RawQuery = q.Encode()
	if err := cdp.into(ctx, "Page.navigate", map[string]any{"url": address.String()}, s, nil); err != nil {
		return nil, err
	}
	// the menu is offered once the project has loaded
	deadline := time.Now().Add(45 * time.Second)
	for {
		var ready bool
		err := cdp.eval(ctx, s, `window.tinglyDesign ? window.tinglyDesign.exports().then(() => true, () => false) : false`, &ready)
		if err == nil && ready {
			break
		}
		if time.Now().After(deadline) {
			return nil, errors.New("the editor did not open the project")
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	if job.Pick != "" {
		pick, _ := json.Marshal(job.Pick)
		var ok bool
		if err := cdp.eval(ctx, s, "window.tinglyDesign.pick("+string(pick)+")", &ok); err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("no page %s", job.Pick)
		}
	}
	// what the page still fetches (datasets, fonts, pictures) arrives before the picture is taken
	cdp.eval(ctx, s, `new Promise(async (done) => {
	  await document.fonts.ready;
	  let n = -1, still = 0;
	  for (let i = 0; i < 100 && still < 5; i++) {
	    const now = performance.getEntriesByType('resource').length;
	    still = now === n ? still + 1 : 0;
	    n = now;
	    await new Promise((r) => setTimeout(r, 100));
	  }
	  done(true);
	})`, nil)
	item, _ := json.Marshal(job.Item)
	var out struct {
		Files []struct {
			Name, Type, Data string
		}
		Errors []string
	}
	if err := cdp.eval(ctx, s, "window.tinglyDesign.run("+string(item)+")", &out); err != nil {
		return nil, err
	}
	for _, f := range out.Files {
		if f.Type == "image/png" {
			return base64.StdEncoding.DecodeString(f.Data)
		}
	}
	return nil, fmt.Errorf("nothing was saved: %s", strings.Join(out.Errors, "; "))
}

// cdp is a minimal Chrome DevTools Protocol client over the pipe.
type cdp struct {
	mu      sync.Mutex
	w       *os.File
	next    int
	waiting map[int]chan cdpAnswer
	closed  chan struct{}
}

type cdpAnswer struct {
	Result json.RawMessage
	Error  *struct{ Message string }
}

func newCDP(w, r *os.File) *cdp {
	c := &cdp{w: w, waiting: map[int]chan cdpAnswer{}, closed: make(chan struct{})}
	go func() {
		defer close(c.closed)
		in := bufio.NewReaderSize(r, 1<<20)
		for {
			msg, err := in.ReadBytes(0)
			if err != nil {
				return
			}
			var m struct {
				ID int
				cdpAnswer
			}
			if json.Unmarshal(msg[:len(msg)-1], &m) != nil || m.ID == 0 {
				continue // an event
			}
			c.mu.Lock()
			ch := c.waiting[m.ID]
			delete(c.waiting, m.ID)
			c.mu.Unlock()
			if ch != nil {
				ch <- m.cdpAnswer
			}
		}
	}()
	return c
}

func (c *cdp) call(ctx context.Context, method string, params any, session string) (json.RawMessage, error) {
	c.mu.Lock()
	c.next++
	id := c.next
	ch := make(chan cdpAnswer, 1)
	c.waiting[id] = ch
	msg := map[string]any{"id": id, "method": method, "params": params}
	if params == nil {
		msg["params"] = map[string]any{}
	}
	if session != "" {
		msg["sessionId"] = session
	}
	b, _ := json.Marshal(msg)
	_, err := c.w.Write(append(b, 0))
	c.mu.Unlock()
	if err != nil {
		return nil, err
	}
	select {
	case a := <-ch:
		if a.Error != nil {
			return nil, errors.New(method + ": " + a.Error.Message)
		}
		return a.Result, nil
	case <-c.closed:
		return nil, errors.New("chrome exited")
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (c *cdp) into(ctx context.Context, method string, params any, session string, out any) error {
	r, err := c.call(ctx, method, params, session)
	if err != nil || out == nil {
		return err
	}
	return json.Unmarshal(r, out)
}

// eval runs an expression in the page, awaits it and decodes its value.
func (c *cdp) eval(ctx context.Context, session, expression string, out any) error {
	var r struct {
		Result           struct{ Value json.RawMessage }
		ExceptionDetails *struct {
			Text      string
			Exception *struct{ Description string }
		}
	}
	if err := c.into(ctx, "Runtime.evaluate", map[string]any{"expression": expression, "awaitPromise": true, "returnByValue": true}, session, &r); err != nil {
		return err
	}
	if e := r.ExceptionDetails; e != nil {
		if e.Exception != nil {
			return errors.New(e.Exception.Description)
		}
		return errors.New(e.Text)
	}
	if out == nil || len(r.Result.Value) == 0 {
		return nil
	}
	return json.Unmarshal(r.Result.Value, out)
}

// tail keeps the last few KB of what Chrome says, for the error when it will not start.
type tail struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 4096 {
		t.buf = t.buf[len(t.buf)-4096:]
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.buf))
}
