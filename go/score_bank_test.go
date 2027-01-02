package design

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// The sound bank is the host's to supply: without Options.ScoreBank there is no route and health says
// nothing; with it the bank and its piano pack are served byte for byte, and no other pack.
func TestScoreBankOption(t *testing.T) {
	get := func(h *Handler, path string) (int, []byte) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w.Code, w.Body.Bytes()
	}
	health := func(h *Handler) map[string]any {
		_, b := get(h, "/api/health")
		var v map[string]any
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		return v
	}

	off, err := NewHandler(Options{ProjectsDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer off.Close()
	if code, _ := get(off, "/api/score-bank"); code != 404 {
		t.Fatalf("without the option the route answers %d", code)
	}
	if _, ok := health(off)["addons"]; ok {
		t.Fatal("without the option health names addons")
	}

	dir := t.TempDir()
	bank, piano := filepath.Join(dir, "score-bank.sf3"), filepath.Join(dir, "score-piano.sf3")
	os.WriteFile(bank, []byte("bank bytes"), 0o644)
	os.WriteFile(piano, []byte("piano bytes"), 0o644)
	on, err := NewHandler(Options{ProjectsDir: t.TempDir(), ScoreBank: &ScoreBank{Bank: bank, Piano: piano}})
	if err != nil {
		t.Fatal(err)
	}
	defer on.Close()
	if code, b := get(on, "/api/score-bank"); code != 200 || string(b) != "bank bytes" {
		t.Fatalf("bank: %d %q", code, b)
	}
	if code, b := get(on, "/api/score-bank?pack=piano"); code != 200 || string(b) != "piano bytes" {
		t.Fatalf("piano: %d %q", code, b)
	}
	if code, _ := get(on, "/api/score-bank?pack=nope"); code != 404 {
		t.Fatalf("an unknown pack answers %d", code)
	}
	if got := health(on)["addons"]; got == nil || got.(map[string]any)["scoreBank"] != "ready" {
		t.Fatalf("health addons: %v", got)
	}
}
