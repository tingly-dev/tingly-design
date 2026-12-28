package design_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/tingly-dev/tingly-design/go/agentfake"
)

// The other work a project may consult (.design/folder-groups.md): saved by name, kept in Node's
// .references.json (absolute paths) so the standalone app reads the same file, and handed to a run
// as folders to read and never change.
func TestReferences(t *testing.T) {
	runner := &agentfake.Runner{}
	e := newAgentEnv(t, runner)
	root := filepath.Dir(e.dir)
	if err := os.CopyFS(filepath.Join(root, "deck"), os.DirFS("../projects/tingly-design-intro-slides")); err != nil {
		t.Fatal(err)
	}
	e.want("GET", "/api/health", "", 200, `"references":true`)
	e.want("GET", api+"references", "", 200, `{"references":[]}`)

	// by name: the project is listed under that name, no folder of the host's is shown
	text := e.want("PUT", api+"references", `{"paths":["deck"]}`, 200, `"state":"project"`)
	var got struct{ References []map[string]any }
	json.Unmarshal([]byte(text), &got)
	if len(got.References) != 1 || got.References[0]["name"] != "deck" || got.References[0]["path"] != "deck" || got.References[0]["kind"] != "slides" || got.References[0]["abs"] != nil {
		t.Fatalf("references %s", text)
	}
	e.want("GET", api+"references", "", 200, `"name":"deck"`)

	// the file is Node's: absolute paths
	b, err := os.ReadFile(filepath.Join(e.dir, ".references.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct{ Paths []string }
	json.Unmarshal(b, &file)
	real, _ := filepath.EvalSymlinks(root)
	if len(file.Paths) != 1 || file.Paths[0] != filepath.Join(real, "deck") {
		t.Fatalf("file %s", b)
	}

	// an absolute path into the projects folder is the same project
	e.want("PUT", api+"references", `{"paths":["`+filepath.Join(root, "deck")+`","deck"]}`, 200, `"name":"deck"`)

	// refusals, in the editor's words (codes it translates)
	e.want("PUT", api+"references", `{"paths":["demo"]}`, 400, "refSelf")
	e.want("PUT", api+"references", `{"paths":["nope"]}`, 404, `"params":{"name":"nope"}`)
	e.want("PUT", api+"references", `{"paths":["/elsewhere/deck"]}`, 404, "noProjectInFolder")
	e.want("PUT", api+"references", `{"paths":["../x"]}`, 400, "badProjectName")
	e.want("PUT", api+"references", `{"paths":[".trash"]}`, 400, "badProjectName")
	e.want("PUT", api+"references", `{"paths":"deck"}`, 400, "badRequest")
	e.want("PUT", "/api/projects/nope/references", `{"paths":[]}`, 404, "noProject")

	// what Node wrote and Go cannot open (a folder of projects elsewhere) is kept, not listed
	outside := t.TempDir()
	os.WriteFile(filepath.Join(e.dir, ".references.json"), []byte(`{"paths":["`+outside+`","`+filepath.Join(real, "deck")+`","`+filepath.Join(real, "gone")+`"]}`), 0o644)
	text = e.want("GET", api+"references", "", 200, `"name":"deck"`)
	if strings.Contains(text, outside) || !strings.Contains(text, `"path":"gone","state":"missing"`) {
		t.Fatalf("listed %s", text)
	}
	e.want("PUT", api+"references", `{"paths":["deck"]}`, 200, `"name":"deck"`)
	b, _ = os.ReadFile(filepath.Join(e.dir, ".references.json"))
	json.Unmarshal(b, &file)
	if !slices.Contains(file.Paths, outside) || slices.Contains(file.Paths, filepath.Join(real, "gone")) {
		t.Fatalf("kept %s", b)
	}

	// a run reads the referenced project and never changes it
	e.subscribe()
	id := e.start(`{"prompt":"look at the deck"}`)
	e.until(ended(id))
	runs := runner.Runs()
	run := runs[len(runs)-1]
	deck := filepath.Join(real, "deck")
	if !slices.Contains(run.AddDirs, deck) {
		t.Fatalf("add dirs %v", run.AddDirs)
	}
	if !strings.Contains(run.Prompt, "Reference folders.") || !strings.Contains(run.Prompt, deck+"/ (deck project)") {
		t.Fatalf("prompt %s", run.Prompt)
	}
	denied := false
	for _, d := range run.DisallowedTools {
		if strings.HasPrefix(d, "Edit(") && strings.Contains(d, deck) {
			denied = true
		}
	}
	if !denied || !slices.Contains(run.Scope.Read, deck) || !slices.Contains(run.Scope.Deny, deck) {
		t.Fatalf("deny %v scope %+v", run.DisallowedTools, run.Scope)
	}
}
