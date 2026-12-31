package design

import (
	"errors"
	"io/fs"
	"net/http"
	"sync"
	"time"
)

// Attachments a request bar uploaded and no request has sent yet. The bar
// uploads a file the moment it is picked, pasted or dropped (as Tingly Box's
// composer does), so a file taken off the request, or left in a box nobody
// sent, would stay in uploads/ for good. The handler remembers the uploads it
// created: the bar discards one it took off (DELETE /uploads), a request that
// carries one keeps it, and one still unsent after a day is removed. Only a
// file the upload wrote is remembered, never one that was there already
// (attachments are named by content). The Node server does the same
// (apps/server/src/pendingUploads.ts); see .design/composer.md §5.
const pendingUploadTTL = 24 * time.Hour

type pendingUploads struct {
	mu sync.Mutex
	at map[string]map[string]time.Time // project name -> upload path -> when uploaded
}

func (p *pendingUploads) note(project, rel string, now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.at == nil {
		p.at = map[string]map[string]time.Time{}
	}
	if p.at[project] == nil {
		p.at[project] = map[string]time.Time{}
	}
	p.at[project][rel] = now
}

// sent forgets the uploads a request carries: they are the project's now.
func (p *pendingUploads) sent(project string, paths []string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, rel := range paths {
		delete(p.at[project], rel)
	}
}

// take forgets one upload and reports whether it was still unsent.
func (p *pendingUploads) take(project, rel string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if _, ok := p.at[project][rel]; !ok {
		return false
	}
	delete(p.at[project], rel)
	return true
}

// expired forgets and returns the uploads unsent for longer than the TTL, by project.
func (p *pendingUploads) expired(now time.Time) map[string][]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := map[string][]string{}
	for project, paths := range p.at {
		for rel, at := range paths {
			if now.Sub(at) >= pendingUploadTTL {
				out[project] = append(out[project], rel)
				delete(paths, rel)
			}
		}
	}
	return out
}

func (h *Handler) removeUpload(project, rel string) {
	dir, s, err := h.openProject(project)
	if err != nil {
		return
	}
	defer h.releaseProject(dir)
	s.mu.Lock()
	defer s.mu.Unlock()
	if checkPath(dir, rel) != nil {
		return
	}
	if err := dir.Remove(rel); err == nil || !errors.Is(err, fs.ErrNotExist) {
		s.publish(object{"type": "assets", "path": rel})
	}
}

func (h *Handler) sweepPendingUploads(now time.Time) {
	for project, paths := range h.pending.expired(now) {
		for _, rel := range paths {
			h.removeUpload(project, rel)
		}
	}
}

// discardUpload takes back an attachment the request bar uploaded and never
// sent; anything else (sent, or there before) stays.
func (h *Handler) discardUpload(w http.ResponseWriter, r *http.Request) {
	project, rel := r.PathValue("p"), r.URL.Query().Get("path")
	if !singleUpload.MatchString(rel) || !attachmentExt.MatchString(assetExt(rel)) {
		fail(w, 400, "notAssetPath")
		return
	}
	removed := h.pending.take(project, rel)
	if removed {
		h.removeUpload(project, rel)
	}
	reply(w, 200, object{"removed": removed})
}

func attachmentPaths(list []AgentAttachment) []string {
	out := make([]string, 0, len(list))
	for _, a := range list {
		out = append(out, a.Path)
	}
	return out
}
