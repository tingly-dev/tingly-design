package design

import (
	"encoding/json"
	"net/http"
	"time"
)

// A participant says where it is working, or what it is looking at (core pointer.ts, .design/live-pointers.md):
// the announcement is checked by core's cleanPointerRequest, the same function the Node server runs, then
// sent to every open editor of the project as a `pointer` event. Nothing is written.
func (h *Handler) registerPointer(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/projects/{p}/pointer", h.announcePointer)
}

func (h *Handler) announcePointer(w http.ResponseWriter, r *http.Request) {
	dir, state, err := h.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "noProject")
		return
	}
	defer h.releaseProject(dir)
	var body any
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body) != nil {
		fail(w, 400, "badParticipant")
		return
	}
	var req struct {
		Participant any    `json:"participant"`
		Target      any    `json:"target"`
		Mode        string `json:"mode"`
		What        string `json:"what"`
	}
	if runCore("cleanPointer", object{"body": body}, &req, 2*time.Second) != nil || req.Participant == nil {
		fail(w, 400, "badParticipant")
		return
	}
	event := object{"type": "pointer", "participant": req.Participant, "target": req.Target}
	if req.Mode == "read" {
		event["mode"] = "read"
		if req.What != "" {
			event["what"] = req.What
		}
	}
	state.mu.Lock()
	state.publish(event)
	state.mu.Unlock()
	reply(w, 200, object{"ok": true})
}
