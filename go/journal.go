package design

import (
	"crypto/rand"
	"encoding/json"
	"io/fs"
	"os"
	"time"
)

// Keep the Go ring separate from Node's append-only .journal.jsonl. The
// existing local history directory is excluded from exports and project git.
const journalPath = "go-journal.json"
const journalLimit = 100
const journalBytes = 1 << 20

// Explicit wire fields: neither the update request nor the file event belongs
// on disk (or in a journal frame). Summaries are project-visible metadata.
type journalEntry struct {
	ID      string `json:"id"`
	At      string `json:"at"`
	Actor   string `json:"actor"`
	File    string `json:"file"`
	Summary string `json:"summary"`
	Version string `json:"version,omitempty"`
}

func newEntry(actor, name, summary, v string) journalEntry {
	return journalEntry{rand.Text(), time.Now().UTC().Format(time.RFC3339Nano), actor, name, short(summary), v}
}

func historyRoot(dir *os.Root, create bool) (*os.Root, error) {
	if create {
		if err := dir.Mkdir(".history", 0700); err != nil && !os.IsExist(err) {
			return nil, err
		}
	}
	info, err := dir.Lstat(".history")
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fs.ErrInvalid
	}
	return dir.OpenRoot(".history")
}

func loadJournal(dir *os.Root) ([]journalEntry, error) {
	history, err := historyRoot(dir, false)
	if os.IsNotExist(err) {
		return []journalEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer history.Close()
	if err := checkPath(history, journalPath); err != nil {
		return nil, err
	}
	b, err := read(history, journalPath, journalBytes)
	if os.IsNotExist(err) {
		return []journalEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	var entries []journalEntry
	if json.Unmarshal(b, &entries) != nil || entries == nil || len(entries) > journalLimit {
		return nil, fs.ErrInvalid
	}
	return entries, nil
}

// Caller serializes read/modify/rename with the project mutation. A failure
// cannot undo a file already renamed; never invite the client to repeat it.
func saveJournal(dir *os.Root, additions []journalEntry) error {
	entries, err := loadJournal(dir)
	if err != nil {
		return err
	}
	entries = append(entries, additions...)
	entries = entries[max(0, len(entries)-journalLimit):]
	b, err := json.Marshal(entries)
	if err != nil || len(b) > journalBytes {
		return fs.ErrInvalid
	}
	history, err := historyRoot(dir, true)
	if err != nil {
		return err
	}
	defer history.Close()
	return replace(history, journalPath, string(b))
}
