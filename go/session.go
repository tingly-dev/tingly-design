package design

import (
	"crypto/rand"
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
	journal   []object
	listeners map[chan []byte]bool
}

var clientID = regexp.MustCompile(`^[\w-]{1,40}$`)

type update struct {
	Content                *string
	BaseVersion            json.RawMessage
	Actor, Summary, Prompt string
}

func (s *session) write(w http.ResponseWriter, r *http.Request, dir *os.Root) {
	name := r.URL.Query().Get("path")
	del := r.Method == "DELETE"
	kind := projectKind(dir)
	index := name == indexByKind[kind]
	if !tracked(kind, name) || del && index {
		fail(w, 400, "notProjectFile")
		return
	}
	var u update
	var base string
	if del {
		base = r.URL.Query().Get("baseVersion")
	} else {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 12<<20))
		if dec.Decode(&u) != nil || dec.Decode(new(any)) != io.EOF || u.Content == nil {
			fail(w, 400, "contentMissing")
			return
		}
		if len(*u.Content) > maxText || index && len(*u.Content) > maxIndex {
			fail(w, 413, "tooLarge")
			return
		}
		if len(u.BaseVersion) == 0 || json.Unmarshal(u.BaseVersion, &base) != nil {
			fail(w, 400, "baseVersionMissing")
			return
		}
	}
	status, result := s.commit(dir, name, base, del, u, r.Header.Get("x-dc-client"))
	reply(w, status, result)
}

func (s *session) commit(dir *os.Root, name, base string, del bool, u update, by string) (int, object) {
	s.mu.Lock()
	defer s.mu.Unlock()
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
	entry := object{"id": rand.Text(), "at": time.Now().UTC().Format(time.RFC3339Nano), "actor": u.Actor, "file": name}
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
		err = replace(dir, name, text)
		v := version([]byte(text))
		result["version"] = v
		entry["version"] = v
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
	entry["summary"] = short(u.Summary)
	if u.Prompt != "" {
		entry["prompt"] = short(u.Prompt)
	}
	s.journal = append(s.journal, entry)
	if len(s.journal) > 100 {
		s.journal = s.journal[1:]
	}
	s.publish(event)
	s.publish(object{"type": "journal", "entry": entry})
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

func (s *session) subscribe() chan []byte {
	ch := make(chan []byte, 8)
	s.mu.Lock()
	if s.listeners == nil {
		s.listeners = make(map[chan []byte]bool)
	}
	s.listeners[ch] = true
	s.mu.Unlock()
	return ch
}

func (s *session) stream(w http.ResponseWriter, r *http.Request, done <-chan struct{}, ch chan []byte) {
	defer func() { s.mu.Lock(); delete(s.listeners, ch); s.mu.Unlock() }()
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
