package design

import (
	"os"
	"time"
)

// Subscribers share one ticker, not a goroutine or an open directory. The
// stream that receives a tick reopens the project under the lifecycle lock.
const watchInterval = 400 * time.Millisecond

type projectWatch struct {
	handler  *Handler
	name     string
	ticker   *time.Ticker
	identity os.FileInfo
	versions map[string]string
}

// All watch state, including the baseline before hello, lives under session.mu.
func (s *session) detachReplaced(dir *os.Root) {
	if s.watch == nil {
		return
	}
	if info, err := dir.Stat("."); err == nil && os.SameFile(info, s.watch.identity) {
		return
	}
	for ch := range s.listeners {
		delete(s.listeners, ch)
		close(ch)
	}
	s.stopIdleWatch()
}

func (s *session) stopIdleWatch() {
	if len(s.listeners) == 0 && s.watch != nil {
		s.watch.ticker.Stop()
		s.watch = nil
	}
}

func (s *session) subscribe(h *Handler, name string, dir *os.Root) (chan []byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.detachReplaced(dir)
	s.stopIdleWatch()
	if s.watch == nil {
		info, err := dir.Stat(".")
		if err != nil {
			return nil, err
		}
		initial, err := files(dir)
		if err != nil {
			return nil, err
		}
		versions := make(map[string]string, len(initial))
		for name, file := range initial {
			versions[name] = file.Version
		}
		s.watch = &projectWatch{h, name, time.NewTicker(watchInterval), info, versions}
		s.listeners = make(map[chan []byte]bool)
	}
	// a design system's rebuild publishes a file per generated card in one burst
	ch := make(chan []byte, 64)
	s.listeners[ch] = true
	return ch, nil
}

func (s *session) unsubscribe(ch chan []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.listeners, ch)
	s.stopIdleWatch()
}

func (h *Handler) poll(name string, s *session, ch chan []byte) bool {
	h.lifecycle.RLock()
	defer h.lifecycle.RUnlock()
	if state, _ := h.sessions.Load(name); state != s {
		return false
	}
	dir, err := project(h.root, name)
	if err != nil {
		return false
	}
	defer dir.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.listeners[ch] {
		return false
	}
	s.detachReplaced(dir)
	if s.watch == nil {
		return false
	}
	// Never infer deletes from a partial walk.
	snapshot, err := files(dir)
	if err != nil {
		return true
	}
	select {
	case <-h.done:
		return false
	default:
	}
	versions := s.watch.versions
	var entries []journalEntry
	actor := "external"
	if h.agentBusy(name) {
		actor = "claude"
	}
	for path, f := range snapshot {
		old := versions[path]
		if old == f.Version {
			continue
		}
		summary := "file changed"
		if old == "" {
			summary = "file created"
		}
		versions[path] = f.Version
		entries = append(entries, newEntry(actor, path, summary, f.Version))
	}
	for path := range versions {
		if snapshot[path] == nil {
			delete(versions, path)
			entries = append(entries, newEntry(actor, path, "file deleted", ""))
		}
	}
	if len(entries) == 0 {
		return true
	}
	saved := saveJournal(dir, entries) == nil
	for _, entry := range entries {
		event := object{"type": "delete", "path": entry.File, "actor": entry.Actor}
		if f := snapshot[entry.File]; f != nil {
			event["type"] = "file"
			event["content"] = f.Content
			event["version"] = f.Version
		}
		s.publish(event)
		if saved {
			s.publish(object{"type": "journal", "entry": entry})
		}
	}
	for _, entry := range entries {
		if dsSourceChanged(dir, entry.File) {
			s.regenDs(dir, actor)
			break
		}
	}
	return true
}
