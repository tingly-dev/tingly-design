package design

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// Check serialized types, not just Go slice lengths: null is not a JS array.
func TestCoverlessCardDTO(t *testing.T) {
	root := t.TempDir()
	for kind := range indexByKind {
		dir := filepath.Join(root, kind)
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, indexByKind[kind]), []byte(`{}`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	h, err := NewHandler(Options{ProjectsDir: root})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	var cards []struct {
		Kind    string
		Preview object
	}
	w := request(h, "GET", "/api/projects", "", "")
	check(t, w, 200, "")
	if err := json.Unmarshal(w.Body.Bytes(), &cards); err != nil || len(cards) != 6 {
		t.Fatal(err, len(cards))
	}
	for _, card := range cards {
		p := card.Preview
		if p["kind"] != card.Kind {
			t.Fatal(card.Kind, p)
		}
		for _, field := range map[string][]string{"design": {"boards"}, "docs": {"tabs"}, "dashboard": {"datasets"}, "motion": {"formats"}, "design-system": {"components", "colors", "fonts", "hosted"}}[card.Kind] {
			if _, ok := p[field].([]any); !ok {
				t.Errorf("%s.%s is not an array", card.Kind, field)
			}
		}
		if card.Kind == "design-system" {
			g, _ := p["glance"].(object)
			themes, _ := g["themes"].([]any)
			if p["cover"] != false || themes == nil || len(themes) != 0 || g["shadow"] != false || g["colors"] != float64(0) || g["typeStyles"] != float64(0) || g["tokens"] != float64(0) {
				t.Fatalf("blank system: %+v", p)
			}
		}
	}
}
