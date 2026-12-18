package design

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"sync"
	"time"
)

// One critical section per project orders CAS, rename and event publication.
type session struct {
	mu        sync.Mutex
	watch     *projectWatch
	listeners map[chan []byte]bool
}

var clientID = regexp.MustCompile(`^[\w-]{1,40}$`)

type update struct {
	Content                *string
	BaseVersion            json.RawMessage
	Actor, Summary, Prompt string
}

// write answers a PUT or DELETE of a project file; true when the file changed.
func (s *session) write(w http.ResponseWriter, r *http.Request, dir *os.Root) bool {
	name := r.URL.Query().Get("path")
	del := r.Method == "DELETE"
	kind := projectKind(dir)
	index := name == indexByKind[kind]
	if !tracked(kind, name) || del && index {
		fail(w, 400, "notProjectFile")
		return false
	}
	var u update
	var base string
	if del {
		base = r.URL.Query().Get("baseVersion")
	} else {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 12<<20))
		if dec.Decode(&u) != nil || dec.Decode(new(any)) != io.EOF || u.Content == nil {
			fail(w, 400, "contentMissing")
			return false
		}
		if len(*u.Content) > maxText || index && len(*u.Content) > maxIndex {
			fail(w, 413, "tooLarge")
			return false
		}
		if len(u.BaseVersion) == 0 || json.Unmarshal(u.BaseVersion, &base) != nil {
			fail(w, 400, "baseVersionMissing")
			return false
		}
	}
	status, result := s.commit(dir, name, base, del, u, r.Header.Get("x-dc-client"))
	reply(w, status, result)
	return status == 200 && result["unchanged"] == nil
}

func (s *session) commit(dir *os.Root, name, base string, del bool, u update, by string) (int, object) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.detachReplaced(dir)
	if checkPath(dir, name) != nil {
		return 400, object{"code": "notProjectFile", "error": "notProjectFile"}
	}
	cur, err := current(dir, name)
	if err != nil {
		return 500, object{"error": "readFailed"}
	}
	if del && cur == nil {
		return 200, object{"ok": true}
	}
	if cur == nil && string(u.BaseVersion) != "null" || cur != nil && cur.Version != base {
		return 409, object{"error": "conflict", "current": cur}
	}
	switch u.Actor {
	case "undo", "external", "claude", "jquery":
	default:
		u.Actor = "human"
	}
	event := object{"path": name, "actor": u.Actor}
	var v string
	result := object{}
	if del {
		err = dir.Remove(name)
		event["type"] = "delete"
		result["ok"] = true
		u.Summary = name
	} else {
		text := *u.Content
		if cur != nil && cur.Content == text {
			return 200, object{"version": cur.Version, "unchanged": true}
		}
		if cur != nil {
			tabSnapshot(dir, name, cur.Content, text)
		}
		err = replace(dir, name, text)
		v = version([]byte(text))
		result["version"] = v
		event["type"] = "file"
		event["content"] = text
		event["version"] = v
		if clientID.MatchString(by) {
			event["by"] = by
		}
		if u.Summary == "" {
			u.Summary = name
		}
	}
	if err != nil {
		return 500, object{"error": "writeFailed"}
	}
	if s.watch != nil {
		if del {
			delete(s.watch.versions, name)
		} else {
			s.watch.versions[name] = v
		}
	}
	entry := newEntry(u.Actor, name, u.Summary, v)
	saved := saveJournal(dir, []journalEntry{entry}) == nil
	if !saved {
		result["journalSaved"] = false
	}
	s.publish(event)
	if saved {
		s.publish(object{"type": "journal", "entry": entry})
	}
	if dsSourceChanged(dir, name) {
		s.regenDs(dir, u.Actor)
	}
	return 200, result
}

func short(text string) string { runes := []rune(text); return string(runes[:min(400, len(runes))]) }

// A slow subscriber must not hold up a save. Disconnect it rather than drop an event silently.
func (s *session) publish(event object) {
	if len(s.listeners) == 0 {
		return
	}
	b, _ := json.Marshal(event)
	for ch := range s.listeners {
		select {
		case ch <- b:
		default:
			delete(s.listeners, ch)
			close(ch)
		}
	}
}

func (s *session) stream(w http.ResponseWriter, r *http.Request, done <-chan struct{}, ch chan []byte) {
	defer s.unsubscribe(ch)
	s.mu.Lock()
	watch := s.watch
	active := s.listeners[ch]
	s.mu.Unlock()
	if !active {
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	rc.SetWriteDeadline(time.Now().Add(30 * time.Second))
	fmt.Fprint(w, "event: hello\ndata: {}\n\n")
	for rc.Flush() == nil {
		rc.SetWriteDeadline(time.Now().Add(30 * time.Second))
		select {
		case <-watch.ticker.C:
			if !watch.handler.poll(watch.name, s, ch) {
				return
			}
		case <-done:
			return
		case <-r.Context().Done():
			return
		case <-ticker.C:
			fmt.Fprint(w, ": ping\n\n")
		case b, ok := <-ch:
			if !ok {
				return
			}
			fmt.Fprintf(w, "data: %s\n\n", b)
		}
	}
}
