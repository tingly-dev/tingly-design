package design

import (
	"os"
	"time"
)

// A design system's generated files (.design/design-system-guide.md): tokens.css,
// manifest.json, the api/ cards and the README's "Consuming this system" appendix,
// rebuilt from its sources as Node's regenDs (apps/server/src/store/dsAssets.ts)
// does, by the same core code (core.js dsRegenReads / dsRegen), at the same
// moments (routes/shared.ts afterDsChange): when the project is opened, after a
// source is written or deleted, after an upload, and when an outside change to
// a source is seen. Like Node, a rebuilt file is published but not journaled.

const regenBudget = 5 * time.Second

// dsSourceChanged says whether a change to rel rebuilds a design system's generated files.
func dsSourceChanged(dir *os.Root, rel string) bool {
	if projectKind(dir) != "design-system" {
		return false
	}
	var yes bool
	return runCore("dsSource", object{"path": rel}, &yes, time.Second) == nil && yes
}

// regenDs rebuilds what a design system generates and tells every editor. The
// caller holds the session lock, so no write can interleave and one run is enough.
func (s *session) regenDs(dir *os.Root, actor string) {
	if projectKind(dir) != "design-system" {
		return
	}
	var paths []string
	for _, item := range resourceList(dir, false) {
		paths = append(paths, item["path"].(string))
	}
	var plan struct{ Files, Reads []string }
	if runCore("dsRegenReads", object{"files": paths}, &plan, regenBudget) != nil {
		return
	}
	text := map[string]*string{}
	for _, rel := range plan.Reads {
		text[rel] = nil
		if checkPath(dir, rel) == nil {
			if cur, _ := current(dir, rel); cur != nil {
				text[rel] = &cur.Content
			}
		}
	}
	var out struct {
		Write []struct {
			Path, Content string
		}
		Remove []string
		Readme *string
	}
	if runCore("dsRegen", object{"files": plan.Files, "text": text}, &out, regenBudget) != nil {
		return
	}
	for _, f := range out.Write {
		s.regenWrite(dir, f.Path, f.Content, actor)
	}
	for _, rel := range out.Remove {
		if checkPath(dir, rel) != nil || dir.Remove(rel) != nil {
			continue
		}
		if s.watch != nil {
			delete(s.watch.versions, rel)
		}
		s.publish(object{"type": "delete", "path": rel, "actor": actor})
	}
	if out.Readme != nil {
		s.regenWrite(dir, "README.md", *out.Readme, actor)
	}
}

func (s *session) regenWrite(dir *os.Root, rel, content, actor string) {
	if checkPath(dir, rel) != nil {
		return
	}
	if cur, _ := current(dir, rel); cur != nil && cur.Content == content {
		return
	}
	if replace(dir, rel, content) != nil {
		return
	}
	v := version([]byte(content))
	if s.watch != nil {
		s.watch.versions[rel] = v
	}
	s.publish(object{"type": "file", "path": rel, "content": content, "version": v, "actor": actor})
}
