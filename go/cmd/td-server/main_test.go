package main

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestProjectsDirDiagnostic(t *testing.T) {
	t.Setenv("DC_BASE_PATH", "")
	for _, dir := range []string{"", filepath.Join(t.TempDir(), "missing")} {
		t.Setenv("DC_PROJECTS", dir)
		err := run("invalid-address", false, false)
		if err == nil || !strings.Contains(err.Error(), "DC_PROJECTS") || !strings.Contains(err.Error(), dir) {
			t.Errorf("DC_PROJECTS=%q: got %v", dir, err)
		}
	}
}
