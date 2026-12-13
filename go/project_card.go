package design

import (
	"encoding/json"
	"io/fs"
	"os"
	"strings"
)

// projectCard borrows a project directory from the caller. It never follows
// paths supplied in the index; only known folders are enumerated for previews.
func (h *Handler) projectCard(dir *os.Root, name string) (object, error) {
	kind := projectKind(dir)
	if kind == "" {
		return nil, fs.ErrNotExist
	}
	b, err := read(dir, indexByKind[kind], maxIndex)
	if err != nil {
		return nil, err
	}
	var card object
	if kind == "design" {
		card, err = h.card(string(b))
	} else {
		card, err = summary(dir, kind, b)
	}
	if err != nil {
		return nil, err
	}
	card["kind"] = kind
	card["name"] = name
	card["updatedAt"] = nil
	return card, nil
}

func summary(dir *os.Root, kind string, b []byte) (object, error) {
	var idx struct {
		Title    string
		Order    []string
		Tabs     []struct{ ID, Title, Parent string }
		Settings struct{ Lang string }
	}
	if err := json.Unmarshal(b, &idx); err != nil {
		return nil, err
	}
	p := object{"kind": kind}
	count := 0
	switch kind {
	case "slides":
		for _, id := range idx.Order {
			if slideText.MatchString("slides/" + id + ".html") {
				count++
			}
		}
	case "docs":
		tabs := []object{}
		for _, tab := range idx.Tabs {
			if !docTab.MatchString("tabs/" + tab.ID + ".md") {
				continue
			}
			count++
			if len(tabs) < 6 {
				depth := 0
				if tab.Parent != "" {
					depth = 1
				}
				tabs = append(tabs, object{"title": tab.Title, "depth": depth})
			}
		}
		if idx.Settings.Lang == "" {
			idx.Settings.Lang = "zh-CN"
		}
		p["tabs"], p["lang"], p["excerpt"] = tabs, idx.Settings.Lang, ""
	case "dashboard":
		sets := []string{}
		for _, e := range cardEntries(dir, "datasets") {
			file := "datasets/" + e.Name()
			if datasetText.MatchString(file) && checkPath(dir, file) == nil {
				count++
				if len(sets) < 6 {
					sets = append(sets, strings.TrimSuffix(e.Name(), ".json"))
				}
			}
		}
		p["datasets"] = sets
	case "design-system":
		names := []string{}
		for _, e := range cardEntries(dir, "components") {
			if !e.IsDir() || e.Name() == "Cover" {
				continue
			}
			base := "components/" + e.Name() + "/"
			if componentText.MatchString(base+"preview.html") && (cardFile(dir, base+"preview.html") || cardFile(dir, base+"README.md")) {
				count++
				if len(names) < 8 {
					names = append(names, e.Name())
				}
			}
		}
		p["components"], p["glance"], p["cover"] = names, object{}, cardFile(dir, "components/Cover/preview.html")
		p["colors"], p["fonts"], p["hosted"] = []string{}, []string{}, []string{}
	case "motion":
		for _, id := range idx.Order {
			file := "scenes/" + id + ".html"
			if sceneText.MatchString(file) && cardFile(dir, file) {
				count++
			}
		}
		p["formats"], p["seconds"] = []object{}, 0
	}
	return object{"title": idx.Title, "count": count, "preview": p}, nil
}

func cardEntries(dir *os.Root, folder string) []fs.DirEntry {
	if checkDirs(dir, folder) != nil {
		return nil
	}
	entries, _ := fs.ReadDir(dir.FS(), folder)
	return entries
}

func cardFile(dir *os.Root, file string) bool {
	if checkPath(dir, file) != nil {
		return false
	}
	info, err := dir.Lstat(file)
	return err == nil && info.Mode().IsRegular()
}
