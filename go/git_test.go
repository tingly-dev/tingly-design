package design

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// gitFixture is the guide doc under root/doc with a Git runner. root sits in a
// folder that is itself a repository with a commit, outside the projects folder,
// so every test also checks that a repository above the root is never used.
func gitFixture(t *testing.T, runner GitRunner) (h *Handler, root, dir string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	for _, k := range []string{"GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"} {
		t.Setenv(k, "Test")
	}
	for _, k := range []string{"GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"} {
		t.Setenv(k, "test@example.invalid")
	}
	outer := t.TempDir()
	gitIn(t, outer, "init", "-q")
	os.WriteFile(filepath.Join(outer, "outer.txt"), []byte("outer"), 0644)
	gitIn(t, outer, "add", "outer.txt")
	gitIn(t, outer, "commit", "-q", "-m", "outer")
	root = filepath.Join(outer, "projects")
	dir = filepath.Join(root, "doc")
	if err := os.CopyFS(dir, os.DirFS("../projects/tingly-design-guide-doc")); err != nil {
		t.Fatal(err)
	}
	h, err := NewHandler(Options{ProjectsDir: root, BasePath: "/td", Git: runner})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h, root, dir
}

func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

type gitStateReply struct {
	Repo    *string
	Branch  string
	Changes int
	Folder  string
}

type stagesReply struct {
	Repo   bool
	Stages []struct{ ID, At, Message string }
}

type planReply struct {
	OK, Dry bool
	Files   []struct {
		Path          string
		Before, After *string
	}
	Binary int
}

const gitAt = "/td/api/projects/doc/"

func TestGitOffWithoutRunner(t *testing.T) {
	h, _ := docFixture(t)
	check(t, request(h, "GET", "/td/api/health", "", ""), 200, `"git":false`)
	for _, r := range [][2]string{{"GET", "git"}, {"GET", "git/stages"}, {"POST", "commit"}, {"POST", "git/restore"}} {
		check(t, request(h, r[0], gitAt+r[1], `{}`, ""), 404, "notFound")
	}
}

func TestGitCommitStagesRestore(t *testing.T) {
	h, _, dir := gitFixture(t, CommandGit())
	check(t, request(h, "GET", "/td/api/health", "", ""), 200, `"git":true`)

	// the repository above the projects folder is not this project's: none yet
	st := decode[gitStateReply](t, request(h, "GET", gitAt+"git", "", "").Body.Bytes())
	if st.Repo != nil || st.Changes != 0 || st.Folder == "" {
		t.Fatalf("outside repository used: %+v", st)
	}
	check(t, request(h, "GET", gitAt+"git/stages", "", ""), 200, `"repo":false`)
	// without init nothing happens, the outer repository included
	check(t, request(h, "POST", gitAt+"commit", `{"message":"x"}`, ""), 200, "no git repository of its own")
	if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
		t.Fatal("commit without init made a repository")
	}
	// restore needs a repository
	check(t, request(h, "POST", gitAt+"git/restore", `{"stage":"abcd"}`, ""), 400, "notGitRepo")

	// local state the server keeps never goes in
	os.WriteFile(filepath.Join(dir, ".claude-session.json"), []byte("{}"), 0644)
	os.MkdirAll(filepath.Join(dir, "renders"), 0755)
	os.WriteFile(filepath.Join(dir, "renders/a.mp4"), []byte("v"), 0644)
	// a sub-project keeps its own history
	os.MkdirAll(filepath.Join(dir, "child"), 0755)
	os.WriteFile(filepath.Join(dir, "child/doc.json"), []byte(`{"title":"c","tabs":[]}`), 0644)

	check(t, request(h, "POST", gitAt+"commit", `{"message":"first","init":true}`, ""), 200, `"ok":true`)
	st = decode[gitStateReply](t, request(h, "GET", gitAt+"git", "", "").Body.Bytes())
	if st.Repo == nil || st.Changes != 0 || st.Branch == "" {
		t.Fatalf("after the first commit: %+v", st)
	}
	files := gitIn(t, dir, "ls-files")
	for _, local := range []string{".claude-session.json", "renders/a.mp4", "child/doc.json"} {
		if strings.Contains(files, local) {
			t.Fatalf("%s committed:\n%s", local, files)
		}
	}
	if !strings.Contains(files, "doc.json") || !strings.Contains(files, ".gitignore") {
		t.Fatalf("project files missing:\n%s", files)
	}
	if gitIn(t, filepath.Dir(filepath.Dir(dir)), "log", "--format=%s") != "outer" {
		t.Fatal("the outer repository changed")
	}
	check(t, request(h, "POST", gitAt+"commit", `{}`, ""), 200, "no changes to commit")

	tab := "tabs/overview.md"
	first, _ := os.ReadFile(filepath.Join(dir, tab))
	putFile(t, h, "doc", tab, "# Changed\n")
	os.MkdirAll(filepath.Join(dir, "uploads"), 0755)
	os.WriteFile(filepath.Join(dir, "uploads/new.png"), []byte("png"), 0644)
	if st = decode[gitStateReply](t, request(h, "GET", gitAt+"git", "", "").Body.Bytes()); st.Changes != 2 {
		t.Fatalf("changes: %+v", st)
	}
	check(t, request(h, "POST", gitAt+"commit", `{"message":"second"}`, ""), 200, "second")
	stages := decode[stagesReply](t, request(h, "GET", gitAt+"git/stages", "", "").Body.Bytes())
	if !stages.Repo || len(stages.Stages) != 2 || stages.Stages[0].Message != "second" || stages.Stages[1].Message != "first" || stages.Stages[1].At == "" {
		t.Fatalf("stages: %+v", stages)
	}
	old := stages.Stages[1].ID

	check(t, request(h, "POST", gitAt+"git/restore", `{"stage":"zz"}`, ""), 400, "badStage")
	check(t, request(h, "POST", gitAt+"git/restore", `{"stage":"0000000"}`, ""), 400, "badStage")

	// a dry run plans, writes nothing
	plan := decode[planReply](t, request(h, "POST", gitAt+"git/restore", `{"stage":"`+old+`","dry":true}`, "").Body.Bytes())
	if !plan.OK || !plan.Dry || len(plan.Files) != 1 || plan.Files[0].Path != tab || *plan.Files[0].Before != "# Changed\n" || *plan.Files[0].After != string(first) || plan.Binary != 1 {
		t.Fatalf("dry plan: %+v", plan)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, tab)); string(b) != "# Changed\n" {
		t.Fatal("dry run wrote")
	}

	// while the agent works on the project, no jump back
	h.agents.mu.Lock()
	h.agents.active["doc"]++
	h.agents.mu.Unlock()
	check(t, request(h, "POST", gitAt+"git/restore", `{"stage":"`+old+`"}`, ""), 409, "delegateRunning")
	h.agents.mu.Lock()
	h.agents.active["doc"]--
	h.agents.mu.Unlock()

	plan = decode[planReply](t, request(h, "POST", gitAt+"git/restore", `{"stage":"`+old+`"}`, "").Body.Bytes())
	if !plan.OK || plan.Dry || len(plan.Files) != 1 || plan.Binary != 1 {
		t.Fatalf("restore: %+v", plan)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, tab)); string(b) != string(first) {
		t.Fatalf("not restored: %q", b)
	}
	if _, err := os.Stat(filepath.Join(dir, "uploads/new.png")); !os.IsNotExist(err) {
		t.Fatal("a picture added since stayed")
	}
	// local state and sub-projects are left alone
	for _, kept := range []string{".claude-session.json", "renders/a.mp4", "child/doc.json"} {
		if _, err := os.Stat(filepath.Join(dir, kept)); err != nil {
			t.Fatalf("%s removed", kept)
		}
	}
	journal := request(h, "GET", gitAt+"journal", "", "").Body.String()
	if !strings.Contains(journal, "restored stage") || !strings.Contains(journal, "first") {
		t.Fatalf("journal: %s", journal)
	}
	// git history is untouched by a jump back
	if n := len(decode[stagesReply](t, request(h, "GET", gitAt+"git/stages", "", "").Body.Bytes()).Stages); n != 2 {
		t.Fatalf("stages after restore: %d", n)
	}
}

// A stage holding a symbolic link, or a path the backend never writes, writes
// neither: a jump back cannot plant a link out of the project.
func TestGitRestoreSkipsLinksAndHiddenPaths(t *testing.T) {
	h, _, dir := gitFixture(t, CommandGit())
	check(t, request(h, "POST", gitAt+"commit", `{"message":"first","init":true}`, ""), 200, `"ok":true`)
	os.MkdirAll(filepath.Join(dir, "uploads"), 0755)
	if err := os.Symlink("/etc/passwd", filepath.Join(dir, "uploads/link.png")); err != nil {
		t.Skip(err)
	}
	os.MkdirAll(filepath.Join(dir, "hidden"), 0755)
	os.WriteFile(filepath.Join(dir, "hidden/.secret"), []byte("s"), 0644)
	gitIn(t, dir, "add", "-f", "uploads/link.png", "hidden/.secret")
	gitIn(t, dir, "commit", "-q", "-m", "links")
	stage := gitIn(t, dir, "rev-parse", "HEAD")
	os.Remove(filepath.Join(dir, "uploads/link.png"))
	os.Remove(filepath.Join(dir, "hidden/.secret"))
	plan := decode[planReply](t, request(h, "POST", gitAt+"git/restore", `{"stage":"`+stage+`"}`, "").Body.Bytes())
	if plan.Binary != 0 || len(plan.Files) != 0 {
		t.Fatalf("plan: %+v", plan)
	}
	if _, err := os.Lstat(filepath.Join(dir, "uploads/link.png")); !os.IsNotExist(err) {
		t.Fatal("link restored")
	}
	if _, err := os.Lstat(filepath.Join(dir, "hidden/.secret")); !os.IsNotExist(err) {
		t.Fatal("hidden file restored")
	}
}

// The projects folder may itself be a repository, one that may already hold
// the project (committed before projects kept their own): it is never used.
// The project reads as having none, names the repository around it, and its
// first confirmed commit makes its own; the outer history and index stay.
func TestGitRepositoryAtTheRootIsLeftAlone(t *testing.T) {
	h, root, dir := gitFixture(t, CommandGit())
	gitIn(t, root, "init", "-q")
	os.WriteFile(filepath.Join(root, "beside.txt"), []byte("b"), 0644)
	gitIn(t, root, "add", "-A")
	gitIn(t, root, "commit", "-q", "-m", "outer holds the project")
	os.WriteFile(filepath.Join(root, "beside.txt"), []byte("b2"), 0644)
	gitIn(t, root, "add", "beside.txt")
	before := gitIn(t, root, "log", "--format=%H")
	st := decode[struct {
		gitStateReply
		Outer *string
	}](t, request(h, "GET", gitAt+"git", "", "").Body.Bytes())
	if st.Repo != nil || st.Outer == nil || st.Changes != 0 {
		t.Fatalf("root repository used: %+v outer %v", st.gitStateReply, st.Outer)
	}
	check(t, request(h, "GET", gitAt+"git/stages", "", ""), 200, `"repo":false`)
	check(t, request(h, "POST", gitAt+"commit", `{"message":"doc only"}`, ""), 200, "no git repository of its own")
	check(t, request(h, "POST", gitAt+"commit", `{"message":"own","init":true}`, ""), 200, `"ok":true`)
	if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
		t.Fatal("the project got no repository of its own")
	}
	if gitIn(t, root, "log", "--format=%H") != before || gitIn(t, root, "diff", "--cached", "--name-only") != "beside.txt" {
		t.Fatal("the outer repository changed")
	}
	if log := gitIn(t, dir, "log", "--format=%s"); log != "own" {
		t.Fatalf("own history: %q", log)
	}
}

// A .git file pointing at another repository (a worktree, a moved git folder)
// is not the project's own; init refuses rather than reinitialise that one.
func TestGitRefusesGitdirOutside(t *testing.T) {
	h, root, dir := gitFixture(t, CommandGit())
	other := filepath.Join(filepath.Dir(root), "other")
	os.MkdirAll(other, 0755)
	gitIn(t, other, "init", "-q")
	os.WriteFile(filepath.Join(dir, ".git"), []byte("gitdir: "+filepath.Join(other, ".git")+"\n"), 0644)
	st := decode[gitStateReply](t, request(h, "GET", gitAt+"git", "", "").Body.Bytes())
	if st.Repo != nil {
		t.Fatalf("outside git folder used: %+v", st)
	}
	check(t, request(h, "POST", gitAt+"commit", `{"init":true}`, ""), 200, "belongs to another repository")
	if n := gitIn(t, other, "rev-list", "--all", "--count"); n != "0" {
		t.Fatalf("other repository got commits: %s", n)
	}
}

// A project that is a symbolic link in the projects folder uses the repository
// of its real folder when that folder is one, never one around it.
func TestGitSymlinkedProject(t *testing.T) {
	h, root, _ := gitFixture(t, CommandGit())
	code := filepath.Join(filepath.Dir(root), "code")
	target := filepath.Join(code, "design")
	if err := os.CopyFS(target, os.DirFS("../projects/tingly-design-guide-doc")); err != nil {
		t.Fatal(err)
	}
	gitIn(t, code, "init", "-q")
	if err := os.Symlink(target, filepath.Join(root, "linked")); err != nil {
		t.Skip(err)
	}
	at := "/td/api/projects/linked/"
	if st := decode[gitStateReply](t, request(h, "GET", at+"git", "", "").Body.Bytes()); st.Repo != nil {
		t.Fatalf("code repository used: %+v", st)
	}
	check(t, request(h, "POST", at+"commit", `{"message":"linked own","init":true}`, ""), 200, `"ok":true`)
	if gitIn(t, target, "log", "--format=%s") != "linked own" {
		t.Fatal("no repository in the real folder")
	}
	if n, _ := exec.Command("git", "-C", code, "rev-list", "--all", "--count").Output(); strings.TrimSpace(string(n)) != "0" {
		t.Fatalf("code repository got commits: %s", n)
	}
	if st := decode[gitStateReply](t, request(h, "GET", at+"git", "", "").Body.Bytes()); st.Repo == nil {
		t.Fatalf("own repository of the real folder not used: %+v", st)
	}
}

// A runner that fails reports git's words, not success.
func TestGitFailureReported(t *testing.T) {
	var real = CommandGit()
	failing := GitFunc(func(ctx context.Context, dir string, args ...string) ([]byte, error) {
		for _, a := range args {
			if a == "commit" {
				return nil, &gitError{"fatal: Unable to create index.lock: File exists."}
			}
		}
		return real.Git(ctx, dir, args...)
	})
	h, _, _ := gitFixture(t, failing)
	w := request(h, "POST", gitAt+"commit", `{"message":"x","init":true}`, "")
	check(t, w, 500, "index.lock")
	var r struct{ OK bool }
	json.Unmarshal(w.Body.Bytes(), &r)
	if r.OK {
		t.Fatal("failure reported as ok")
	}
}
