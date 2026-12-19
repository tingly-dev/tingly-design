package design

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"time"
)

type trashMeta struct {
	Name      string `json:"name"`
	DeletedAt string `json:"deletedAt"`
	Group     string `json:"group,omitempty"`
}

// Node IDs can be longer than a project name. Never use an ID or the
// original name from its sidecar as a path without checking both.
var trashID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,249}$`)

func trashRoot(root *os.Root, create bool) (*os.Root, error) {
	if create {
		if err := root.Mkdir(".trash", 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
	}
	info, err := root.Lstat(".trash")
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fs.ErrInvalid
	}
	return root.OpenRoot(".trash")
}
func trashed(trash *os.Root, id string) (trashMeta, *os.Root, error) {
	var m trashMeta
	if !trashID.MatchString(id) {
		return m, nil, fs.ErrInvalid
	}
	info, err := trash.Lstat(id + ".json")
	if err != nil || !info.Mode().IsRegular() {
		return m, nil, fs.ErrInvalid
	}
	b, err := read(trash, id+".json", 64<<10)
	if err != nil || json.Unmarshal(b, &m) != nil || !projectName.MatchString(m.Name) {
		return m, nil, fs.ErrInvalid
	}
	// a trashed symbolic link is read through to its folder
	dir, err := openFolder(trash, id)
	if err != nil {
		return m, nil, fs.ErrInvalid
	}
	if projectKind(dir) == "" {
		dir.Close()
		return m, nil, fs.ErrInvalid
	}
	return m, dir, nil
}
func (h *Handler) listTrash(w http.ResponseWriter, r *http.Request) {
	cards, err := h.trashCards()
	if err != nil {
		fail(w, 500, "readFailed")
		return
	}
	reply(w, 200, cards)
}
func (h *Handler) trashCards() ([]object, error) {
	h.lifecycle.RLock()
	defer h.lifecycle.RUnlock()
	cards := []object{}
	trash, err := trashRoot(h.root, false)
	if errors.Is(err, fs.ErrNotExist) {
		return cards, nil
	}
	if err != nil {
		return nil, err
	}
	defer trash.Close()
	entries, err := fs.ReadDir(trash.FS(), ".")
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if !e.IsDir() && e.Type()&fs.ModeSymlink == 0 {
			continue
		}
		m, dir, err := trashed(trash, e.Name())
		if err != nil {
			continue
		}
		card, err := h.projectCard(dir, m.Name)
		dir.Close()
		if err != nil {
			continue
		}
		card["id"] = e.Name()
		card["deletedAt"] = m.DeletedAt
		cards = append(cards, card)
	}
	sort.SliceStable(cards, func(i, j int) bool { return cards[i]["deletedAt"].(string) > cards[j]["deletedAt"].(string) })
	return cards, nil
}
func (h *Handler) moveToTrash(w http.ResponseWriter, r *http.Request) {
	id, err := h.trashProject(r.PathValue("p"))
	switch {
	case errors.Is(err, fs.ErrNotExist):
		fail(w, 404, "noProject")
	case errors.Is(err, fs.ErrExist):
		fail(w, 409, "notInProjects")
	case errors.Is(err, errBusy):
		fail(w, 409, "projectBusy")
	case err != nil:
		fail(w, 500, "writeFailed")
	default:
		reply(w, 200, object{"id": id})
	}
}

// errBusy refuses to trash a project while Claude Code works in it.
var errBusy = errors.New("projectBusy")

func (h *Handler) trashProject(name string) (string, error) {
	h.lifecycle.Lock()
	defer h.lifecycle.Unlock()
	dir, err := project(h.root, name)
	if err != nil {
		return "", fs.ErrNotExist
	}
	dir.Close()
	if h.agentBusy(name) {
		return "", errBusy
	}
	links, err := registry(h.root, ".links.json")
	if err != nil {
		return "", err
	}
	if _, ok := links[name]; ok {
		return "", fs.ErrExist
	}
	groups, err := registry(h.root, ".groups.json")
	if err != nil {
		return "", err
	}
	trash, err := trashRoot(h.root, true)
	if err != nil {
		return "", err
	}
	defer trash.Close()
	id := name + "-" + rand.Text()
	m := trashMeta{name, time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), groups[name]}
	b, _ := json.Marshal(m)
	if err = replace(trash, id+".json", string(b)+"\n"); err != nil {
		return "", err
	}
	// Move the folder intact, including private history and untracked files.
	if err = h.moveFolder(name, ".trash/"+id, name, groups, ""); err != nil {
		trash.Remove(id + ".json")
		return "", err
	}
	h.dropSession(name)
	return id, nil
}

// move renames a project folder. A symbolic link is written anew, absolute, at
// its new place (so a relative link still resolves from .trash) and the old
// link removed: the folder it points at never moves.
func (h *Handler) move(from, to string) error {
	real, ok := symlinkTarget(h.root, from)
	if !ok {
		return h.root.Rename(from, to)
	}
	if err := h.root.Symlink(real, to); err != nil {
		return err
	}
	if err := h.root.Remove(from); err != nil {
		return errors.Join(err, h.root.Remove(to))
	}
	return nil
}

// Keep Node's optional group membership with the original name only.
func (h *Handler) moveFolder(from, to, name string, groups map[string]string, group string) error {
	if err := h.move(from, to); err != nil {
		return err
	}
	if groups[name] == group {
		return nil
	}
	if group == "" {
		delete(groups, name)
	} else {
		groups[name] = group
	}
	b, _ := json.MarshalIndent(groups, "", "  ")
	if err := replace(h.root, ".groups.json", string(b)+"\n"); err != nil {
		return errors.Join(err, h.move(to, from))
	}
	return nil
}
func (h *Handler) restoreProject(w http.ResponseWriter, r *http.Request) {
	name, err := h.restoreTrash(r.PathValue("id"))
	if errors.Is(err, fs.ErrNotExist) {
		fail(w, 404, "noTrashed")
		return
	}
	if err != nil {
		fail(w, 500, "writeFailed")
		return
	}
	reply(w, 200, object{"name": name})
}
func (h *Handler) restoreTrash(id string) (string, error) {
	h.lifecycle.Lock()
	defer h.lifecycle.Unlock()
	trash, err := trashRoot(h.root, false)
	if err != nil {
		return "", err
	}
	defer trash.Close()
	m, dir, err := trashed(trash, id)
	if err != nil {
		return "", fs.ErrNotExist
	}
	dir.Close()
	links, err := registry(h.root, ".links.json")
	if err != nil {
		return "", err
	}
	groups, err := registry(h.root, ".groups.json")
	if err != nil {
		return "", err
	}
	name := m.Name
	for i := 2; ; i++ {
		err = available(h.root, name, links)
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrExist) {
			return "", err
		}
		suffix := "-" + strconv.Itoa(i)
		name = m.Name[:min(len(m.Name), 64-len(suffix))] + suffix
	}
	if name != m.Name {
		m.Group = ""
	}
	if err = h.moveFolder(".trash/"+id, name, name, groups, m.Group); err != nil {
		return "", err
	}
	h.dropSession(name)
	// Once the folder is live, a stale sidecar alone cannot be restored.
	trash.Remove(id + ".json")
	return name, nil
}
