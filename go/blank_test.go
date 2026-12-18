package design

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

func TestBlankFiles(t *testing.T) {
	for kind, paths := range map[string]string{
		"design": "canvas.json Main.dc.html", "slides": "deck.json deck.css slides/cover.html", "motion": "motion.json scenes/title.html", "docs": "doc.json tabs/main.md", "dashboard": "dash.json files/index.html", "design-system": "design-system.json manifest.json tokens.json tokens.css README.md api/tokens.md",
	} {
		t.Run(kind, func(t *testing.T) {
			title := `My <test> " & */ $&`
			for _, lang := range []string{"en", "zh"} {
				files := blankFiles(kind, "test", title, lang, []int{640, 480})
				names := strings.Fields(paths)
				if len(files) != len(names) {
					t.Fatal(files)
				}
				for _, path := range names {
					text := files[path]
					if text == "" || strings.Contains(text, "BlankSeed") {
						t.Fatal(path)
					}
					if strings.HasSuffix(path, ".json") && !json.Valid([]byte(text)) {
						t.Fatal(text)
					}
					if strings.HasSuffix(path, ".html") && strings.Contains(text, "<test>") {
						t.Fatal(text)
					}
				}
				var index object
				if json.Unmarshal([]byte(files[names[0]]), &index) != nil || index["title"] != title {
					t.Fatal(index)
				}
				if kind == "design-system" && strings.Contains(files["tokens.css"], "*/ $&") {
					t.Fatal("comment injection")
				}
				if kind == "motion" && !strings.Contains(files[names[0]], "s640x480") {
					t.Fatal(index)
				}
			}
		})
	}
}

// node --import tsx go/script/blank.mjs --check compares live Node output.
func TestNodeBlanks(t *testing.T) {
	root := os.Getenv("TD_BLANK_REFERENCE")
	if root == "" {
		t.Skip("requires Node reference projects")
	}
	stamp := regexp.MustCompile(`\d{4}-\d\d-\d\dT[\d:.]+Z`)
	for kind := range seeds {
		for _, ref := range []struct {
			name, title, lang string
			size              []int
		}{{kind + "-en", "BlankSeed", "en", nil}, {kind, "R&D <Demo> 42", "zh", []int{720, 1280}}} {
			for rel, text := range blankFiles(kind, ref.name, ref.title, ref.lang, ref.size) {
				b, err := os.ReadFile(filepath.Join(root, ref.name, rel))
				if err != nil {
					t.Fatal(err)
				}
				normalize := func(s string) any {
					s = stamp.ReplaceAllString(s, "at")
					if strings.HasSuffix(rel, ".json") {
						var v any
						if err := json.Unmarshal([]byte(s), &v); err != nil {
							t.Fatal(err)
						}
						return v
					}
					return s
				}
				if !reflect.DeepEqual(normalize(string(b)), normalize(text)) {
					t.Errorf("%s/%s differs from Node", ref.name, rel)
				}
			}
		}
	}
}

func TestPublishBlank(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err := publishBlank(root, "new", map[string]string{"../outside": "invalid"}); err == nil {
		t.Fatal("bad path")
	}
	if list, e := fs.ReadDir(root.FS(), "."); e != nil || len(list) != 0 {
		t.Fatal(list, e)
	}
	if err := root.Mkdir("empty", 0700); err != nil {
		t.Fatal(err)
	}
	if err := root.Symlink("empty", "alias"); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile(".links.json", []byte(`{"linked":"/elsewhere"}`), 0600); err != nil {
		t.Fatal(err)
	}
	files := blankFiles("docs", "new", "Title", "en", nil)
	for _, name := range []string{"empty", "alias", "linked", ".trash", "../bad"} {
		if err := publishBlank(root, name, files); err == nil {
			t.Fatal(name)
		}
	}
	if err := publishBlank(root, "new", files); err != nil {
		t.Fatal(err)
	}
	if err := publishBlank(root, "new", files); !errors.Is(err, fs.ErrExist) {
		t.Fatal(err)
	}
	for path, text := range files {
		if b, e := root.ReadFile("new/" + path); e != nil || string(b) != text {
			t.Fatal(path, e)
		}
	}
}
