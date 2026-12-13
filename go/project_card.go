package design

import (
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"regexp"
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
	} else if kind == "motion" {
		card, err = h.motionCard(dir, b)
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
	if idx.Title == "" {
		idx.Title = map[string]string{"docs": "Untitled", "slides": "Untitled deck", "dashboard": "Dashboard", "design-system": "Untitled system"}[kind]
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
		seen := map[string]bool{}
		for _, tab := range idx.Tabs {
			if seen[tab.ID] || !docTab.MatchString("tabs/"+tab.ID+".md") {
				continue
			}
			seen[tab.ID] = true
			if strings.TrimSpace(tab.Title) == "" {
				tab.Title = tab.ID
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
					var ds struct{ Title string }
					if json.Unmarshal(cardPrefix(dir, file, 64<<10), &ds) != nil || strings.TrimSpace(ds.Title) == "" {
						ds.Title = strings.TrimSuffix(e.Name(), ".json")
					}
					sets = append(sets, ds.Title)
				}
			}
		}
		p["datasets"] = sets
	case "design-system":
		names := []string{}
		seen := map[string]bool{}
		add := func(name string) {
			if name != "" && !seen[name] {
				seen[name] = true
				count++
				if len(names) < 8 {
					names = append(names, name)
				}
			}
		}
		if m := bundleHeader.FindSubmatch(cardPrefix(dir, "components/bundle.js", 64<<10)); m != nil {
			var header struct{ Components []struct{ Name string } }
			if json.Unmarshal(m[1], &header) == nil {
				for _, c := range header.Components {
					add(c.Name)
				}
			}
		}
		for _, e := range cardEntries(dir, "components") {
			if !e.IsDir() || e.Name() == "Cover" {
				continue
			}
			base := "components/" + e.Name() + "/"
			if componentText.MatchString(base+"preview.html") && (cardFile(dir, base+"preview.html") || cardFile(dir, base+"README.md")) {
				add(e.Name())
			}
		}
		p["components"], p["glance"], p["cover"] = names, systemGlance(dir), cardFile(dir, "components/Cover/preview.html")
		p["colors"], p["fonts"], p["hosted"] = []string{}, []string{}, []string{}
	}
	return object{"title": idx.Title, "count": count, "preview": p}, nil
}

// Read only a bounded prefix; never evaluate bundle code or scene HTML.
var bundleHeader = regexp.MustCompile(`(?s)^\s*/\*\s*@ds-bundle:\s*(\{.*?\})\s*\*/`)

func cardPrefix(dir *os.Root, file string, limit int64) []byte {
	if !cardFile(dir, file) {
		return nil
	}
	f, err := dir.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	b, _ := io.ReadAll(io.LimitReader(f, limit))
	return b
}

var sectionTag = regexp.MustCompile(`(?i)<section\b[^>]*>`)

func (h *Handler) motionCard(dir *os.Root, b []byte) (object, error) {
	var idx struct{ Order []string }
	if err := json.Unmarshal(b, &idx); err != nil {
		return nil, err
	}
	tags := map[string]string{}
	budget := maxIndex
	for _, id := range idx.Order {
		file := "scenes/" + id + ".html"
		if _, ok := tags[id]; ok || !sceneText.MatchString(file) {
			continue
		}
		if data := cardPrefix(dir, file, 4096); data != nil {
			tag := sectionTag.Find(data)
			budget -= len(tag)
			if budget < 0 {
				return nil, fs.ErrInvalid
			}
			tags[id] = string(tag)
		}
	}
	return h.projectSummary(string(b), tags)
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

// DsGlance has five required fields even without a cover or a usable token
// file. Keep optional style values absent rather than inventing a theme.
func systemGlance(dir *os.Root) object {
	themes := []string{}
	colors, styles, tokens := 0, 0, 0
	shadow := false
	var families map[string]json.RawMessage
	if json.Unmarshal(cardPrefix(dir, "tokens.json", maxIndex), &families) == nil {
		for key, raw := range families {
			var family struct {
				Themes []struct{ ID, Name string }
				Tokens []json.RawMessage
				Groups []struct{ Styles []json.RawMessage }
			}
			if json.Unmarshal(raw, &family) != nil {
				continue
			}
			switch key {
			case "color":
				seen := map[string]bool{}
				for _, theme := range family.Themes {
					id := strings.ToLower(theme.ID)
					if !themeID.MatchString(id) || seen[id] {
						continue
					}
					seen[id] = true
					if theme.Name == "" {
						theme.Name = id
					}
					themes = append(themes, theme.Name)
					if len(themes) == 8 {
						break
					}
				}
				colors = len(family.Tokens)
			case "type":
				for _, group := range family.Groups {
					styles += len(group.Styles)
				}
			case "name", "version", "meta", "$schema", "doc":
				continue
			default:
				tokens += len(family.Tokens)
				if key == "shadow" {
					shadow = len(family.Tokens) > 0
				}
			}
		}
	}
	return object{"themes": themes, "shadow": shadow, "colors": colors, "typeStyles": styles, "tokens": tokens}
}

var themeID = regexp.MustCompile(`^[a-z0-9][a-z0-9_.-]{0,63}$`)
