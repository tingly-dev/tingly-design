package design

import (
	"strings"
	"testing"
)

func TestJournalRestart(t *testing.T) {
	h := fixture(t, "")
	check(t, request(h, "PUT", prefix+"file?path=new.dc.html", `{"baseVersion":null,"content":"private-body","prompt":"private-prompt","summary":"created"}`, ""), 200, "version")
	root := h.root.Name()
	h.Close()
	next, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td"})
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	res := request(next, "GET", prefix+"journal", "", "")
	check(t, res, 200, "created")
	if strings.Contains(res.Body.String(), "private-") {
		t.Fatal("journal exposed private text")
	}
}

func TestJournalBoundaries(t *testing.T) {
	h := fixture(t, "")
	dir, err := project(h.root, "demo")
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	other := fixture(t, "")
	for i := 0; i < journalLimit+2; i++ {
		if err := saveJournal(dir, []journalEntry{newEntry("human", "a.dc.html", strings.Repeat("x", i), "")}); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := loadJournal(dir)
	if err != nil || len(entries) != journalLimit || entries[0].Summary != "xx" {
		t.Fatalf("bad retention: %d %v", len(entries), err)
	}
	check(t, request(other, "GET", prefix+"journal", "", ""), 200, "[]")
	if err := dir.Rename(".history", "elsewhere"); err != nil {
		t.Fatal(err)
	}
	if err := dir.Symlink("elsewhere", ".history"); err != nil {
		t.Fatal(err)
	}
	if _, err := loadJournal(dir); err == nil {
		t.Fatal("followed history link")
	}
	if err := saveJournal(dir, entries); err == nil {
		t.Fatal("wrote through history link")
	}
	if err := dir.Remove(".history"); err != nil {
		t.Fatal(err)
	}
	if err := dir.Rename("elsewhere", ".history"); err != nil {
		t.Fatal(err)
	}
	if err := dir.WriteFile(".history/"+journalPath, []byte(`[{"summary":"safe","prompt":"private-prompt","content":"private-body"}]`), 0600); err != nil {
		t.Fatal(err)
	}
	res := request(h, "GET", prefix+"journal", "", "")
	check(t, res, 200, "safe")
	if strings.Contains(res.Body.String(), "private-") {
		t.Fatal("leaked arbitrary metadata")
	}
}
