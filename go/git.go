package design

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// GitRunner runs the git command line for a project's Git routes: commit,
// stages and jumping back to one (.design/go-git.md). Git returns git's standard
// output; an error carries git's own message. The host chooses the binary and
// its environment (CommandGit is one); the handler decides which repository a
// project may use and which arguments are run.
type GitRunner interface {
	Git(ctx context.Context, dir string, args ...string) ([]byte, error)
}

// GitFunc adapts a function to GitRunner.
type GitFunc func(ctx context.Context, dir string, args ...string) ([]byte, error)

func (f GitFunc) Git(ctx context.Context, dir string, args ...string) ([]byte, error) {
	return f(ctx, dir, args...)
}

type gitError struct{ msg string }

func (e *gitError) Error() string { return e.msg }

// Variables that would point git at another repository than the folder's own.
var gitRedirects = []string{"GIT_DIR=", "GIT_WORK_TREE=", "GIT_INDEX_FILE=", "GIT_COMMON_DIR=", "GIT_OBJECT_DIRECTORY=", "GIT_ALTERNATE_OBJECT_DIRECTORIES=", "GIT_NAMESPACE="}

// CommandGit runs the git found on PATH: never prompting, in the C locale, with
// a minute per command and without the variables that redirect a repository.
func CommandGit() GitRunner {
	return GitFunc(func(ctx context.Context, dir string, args ...string) ([]byte, error) {
		ctx, cancel := context.WithTimeout(ctx, time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = dir
		env := []string{}
		for _, kv := range os.Environ() {
			if !slicesHasPrefix(gitRedirects, kv) {
				env = append(env, kv)
			}
		}
		cmd.Env = append(env, "LC_ALL=C", "LANGUAGE=C", "GIT_TERMINAL_PROMPT=0")
		var out, errb bytes.Buffer
		cmd.Stdout, cmd.Stderr = &out, &errb
		if err := cmd.Run(); err != nil {
			msg := strings.TrimSpace(errb.String())
			if msg == "" {
				msg = err.Error()
			}
			return nil, &gitError{msg}
		}
		return out.Bytes(), nil
	})
}

func slicesHasPrefix(prefixes []string, s string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// What the server keeps beside a project's files for this machine only (core's
// GIT_LOCAL, the list Node's git.ts uses): never committed, never touched by a
// jump back.
var gitLocal = sync.OnceValue(func() []string {
	var list []string
	if err := runCore("gitLocal", nil, &list, 2*time.Second); err != nil || len(list) == 0 {
		panic("core gitLocal: " + fmt.Sprint(err))
	}
	return list
})

var stageID = regexp.MustCompile(`^[0-9a-f]{4,40}$`)

const commitMessageMax = 4 << 10

// git runs one command in dir. Hooks and fsmonitor never run: both name
// programs inside the repository, which an agent working in the project could
// have written. Nothing here reaches a remote, so no credential is ever asked.
func (h *Handler) git(ctx context.Context, dir string, args ...string) ([]byte, error) {
	return h.gitRun.Git(ctx, dir, append([]string{"-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + os.DevNull, "-c", "core.quotePath=false"}, args...)...)
}

func (h *Handler) gitText(ctx context.Context, dir string, args ...string) (string, error) {
	b, err := h.git(ctx, dir, args...)
	return strings.TrimSpace(string(b)), err
}

func realPath(p string) string {
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return real
	}
	return filepath.Clean(p)
}

type projectRepo struct {
	Repo  *string `json:"repo"`
	Outer *string `json:"outer"`
}

// findRepo is the project's own repository or none, by core's projectRepo
// (the rule Node runs): only a repository whose top is the project's folder
// and whose git folder lies inside it. One around it (the projects folder, a
// home folder kept in git, a code repository) or a .git file pointing
// elsewhere is never used; Outer names it so the commit dialog can say it is
// left alone.
func (h *Handler) findRepo(ctx context.Context, abs string) projectRepo {
	own := realPath(abs)
	var found any
	if out, err := h.gitText(ctx, abs, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"); err == nil {
		if lines := strings.Split(out, "\n"); len(lines) == 2 {
			found = object{"top": realPath(lines[0]), "gitDir": realPath(lines[1])}
		}
	}
	var r projectRepo
	if runCore("projectRepo", object{"project": own, "found": found}, &r, 2*time.Second) != nil {
		return projectRepo{}
	}
	return r
}

// repoOf is the project's own repository, or "" (findRepo).
func (h *Handler) repoOf(ctx context.Context, abs string) string {
	if r := h.findRepo(ctx, abs); r.Repo != nil {
		return *r.Repo
	}
	return ""
}

// subProjects are the folders directly in the project that are projects of
// their own (.design/sub-projects.md): never part of its commits or stages.
func subProjects(abs string) []string {
	entries, err := os.ReadDir(abs)
	if err != nil {
		return nil
	}
	out := []string{}
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		if isNestedFolder(e.Name(), func(index string) bool {
			info, err := os.Lstat(filepath.Join(abs, e.Name(), index))
			return err == nil && info.Mode().IsRegular()
		}) {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out
}

// here is "." and the pathspecs that leave the sub-projects out.
func here(abs string) []string {
	out := []string{"."}
	for _, n := range subProjects(abs) {
		out = append(out, ":(exclude)"+n)
	}
	return out
}

func localSpecs() []string {
	out := []string{}
	for _, f := range gitLocal() {
		out = append(out, ":(exclude)"+strings.TrimSuffix(f, "/"))
	}
	return out
}

func isLocal(rel string) bool {
	for _, f := range gitLocal() {
		if strings.HasSuffix(f, "/") && strings.HasPrefix(rel, f) || rel == f {
			return true
		}
	}
	return false
}

func (h *Handler) registerGit(mux *http.ServeMux) {
	for _, route := range []string{
		"GET /api/projects/{p}/git", "POST /api/projects/{p}/commit",
		"GET /api/projects/{p}/git/stages", "POST /api/projects/{p}/git/restore",
	} {
		mux.HandleFunc(route, h.serveGit)
	}
}

func (h *Handler) serveGit(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("p")
	dir, state, err := h.openProject(name)
	if err != nil {
		fail(w, 404, "noProject")
		return
	}
	defer h.releaseProject(dir)
	abs := h.projectPath(h.gitRoot, name)
	lang := requestLanguage(r)
	ctx := r.Context()
	switch r.Pattern {
	case "GET /api/projects/{p}/git":
		reply(w, 200, h.gitState(ctx, abs))
	case "GET /api/projects/{p}/git/stages":
		repo := h.repoOf(ctx, abs) != ""
		stages := []object{}
		if repo {
			stages = h.listStages(ctx, abs)
		}
		reply(w, 200, object{"repo": repo, "stages": stages})
	case "POST /api/projects/{p}/commit":
		var body struct {
			Message string `json:"message"`
			Init    bool   `json:"init"`
		}
		json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body)
		if h.repoOf(ctx, abs) == "" {
			if !body.Init {
				reply(w, 200, object{"ok": false, "output": errorText(lang, "notGitRepo", object{"dir": showPath(abs)})})
				return
			}
			// a .git here that is not the project's own (a worktree, a moved git folder): git init would reinitialise that repository
			if _, err := dir.Lstat(".git"); err == nil {
				reply(w, 200, object{"ok": false, "output": errorText(lang, "foreignGit", object{"dir": showPath(abs)})})
				return
			}
			if err := h.initRepo(ctx, dir, abs); err != nil {
				reply(w, 500, object{"ok": false, "output": err.Error()})
				return
			}
		}
		message := strings.TrimSpace(body.Message)
		if message == "" {
			message = "design(" + name + "): update"
		}
		if len(message) > commitMessageMax {
			message = message[:commitMessageMax]
		}
		out, err := h.commitFolder(ctx, abs, message)
		switch {
		case err != nil:
			reply(w, 500, object{"ok": false, "output": strings.TrimSpace(err.Error())})
		case out == "":
			reply(w, 200, object{"ok": false, "output": errorText(lang, "nothingToCommit", nil)})
		default:
			reply(w, 200, object{"ok": true, "output": out})
		}
	case "POST /api/projects/{p}/git/restore":
		var body struct {
			Stage string `json:"stage"`
			Dry   bool   `json:"dry"`
		}
		json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body)
		if !stageID.MatchString(body.Stage) {
			fail(w, 400, "badStage")
			return
		}
		if h.agentBusy(name) {
			fail(w, 409, "delegateRunning")
			return
		}
		if h.repoOf(ctx, abs) == "" {
			fail(w, 400, "notGitRepo")
			return
		}
		state.mu.Lock()
		result, status := h.restoreStage(ctx, dir, state, abs, body.Stage, body.Dry)
		state.mu.Unlock()
		if status != 200 {
			fail(w, status, result["error"].(string))
			return
		}
		if !body.Dry && (len(result["files"].([]object)) > 0 || result["binary"].(int) > 0) {
			h.noteWrite(name)
		}
		reply(w, 200, result)
	}
}

func (h *Handler) gitState(ctx context.Context, abs string) object {
	state := object{"repo": nil, "outer": nil, "branch": "", "changes": 0, "folder": showPath(abs)}
	found := h.findRepo(ctx, abs)
	if found.Repo == nil {
		if found.Outer != nil {
			state["outer"] = showPath(*found.Outer)
		}
		return state
	}
	state["repo"] = showPath(*found.Repo)
	// symbolic-ref also names the branch of a repository with no commit yet
	state["branch"], _ = h.gitText(ctx, abs, "symbolic-ref", "--short", "-q", "HEAD")
	args := append([]string{"status", "--porcelain", "-z", "--untracked-files=all", "--"}, here(abs)...)
	if out, err := h.git(ctx, abs, append(args, localSpecs()...)...); err == nil {
		n := 0
		for _, rec := range strings.Split(string(out), "\x00") {
			// a rename's record is followed by its old path
			if len(rec) > 3 && rec[2] == ' ' {
				n++
			}
		}
		state["changes"] = n
	}
	return state
}

func (h *Handler) listStages(ctx context.Context, abs string) []object {
	out, err := h.gitText(ctx, abs, append([]string{"log", "-n", "50", "--format=%h%x1f%cI%x1f%s", "--"}, here(abs)...)...)
	stages := []object{}
	if err != nil || out == "" {
		return stages // a repository with no commit yet
	}
	for _, line := range strings.Split(out, "\n") {
		parts := strings.SplitN(line, "\x1f", 3)
		for len(parts) < 3 {
			parts = append(parts, "")
		}
		stages = append(stages, object{"id": parts[0], "at": parts[1], "message": parts[2]})
	}
	return stages
}

// initRepo gives the project a repository of its own in its folder.
func (h *Handler) initRepo(ctx context.Context, dir *os.Root, abs string) error {
	if _, err := h.git(ctx, abs, "init", "-q"); err != nil {
		return err
	}
	// so a commit made in a terminal leaves them out too
	if f, err := dir.OpenFile(".gitignore", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644); err == nil {
		io.WriteString(f, strings.Join(gitLocal(), "\n")+"\n")
		f.Close()
	}
	if h.repoOf(ctx, abs) == "" {
		return errors.New("git init made no repository this project may use")
	}
	return nil
}

// commitFolder commits the project's folder only: "" when there was nothing
// to commit, else git's first line.
func (h *Handler) commitFolder(ctx context.Context, abs, message string) (string, error) {
	only := here(abs)
	// exclude pathspecs on add fail when .gitignore also names the file: add all, then take the local files back out
	if _, err := h.git(ctx, abs, append([]string{"add", "-A", "--"}, only...)...); err != nil {
		return "", err
	}
	locals := []string{}
	for _, f := range gitLocal() {
		locals = append(locals, strings.TrimSuffix(f, "/"))
	}
	if staged, _ := h.git(ctx, abs, append([]string{"diff", "--cached", "--name-only", "-z", "--relative", "--no-ext-diff", "--diff-filter=A", "--"}, locals...)...); len(staged) > 0 {
		paths := strings.Split(strings.TrimRight(string(staged), "\x00"), "\x00")
		if _, err := h.git(ctx, abs, append([]string{"rm", "--cached", "-q", "--"}, paths...)...); err != nil {
			return "", err
		}
	}
	if stat, err := h.gitText(ctx, abs, append([]string{"diff", "--cached", "--stat", "--no-ext-diff", "--"}, only...)...); err != nil || stat == "" {
		return "", err
	}
	// the pathspec keeps whatever else is staged in a repository this folder shares with other work out of the commit
	if _, err := h.git(ctx, abs, append([]string{"commit", "-q", "-m", message, "--"}, only...)...); err != nil {
		return "", err
	}
	out, err := h.gitText(ctx, abs, "log", "-1", "--format=%h %s")
	first, _, _ := strings.Cut(out, "\n")
	return first, err
}

// gitPathOK says whether a jump back may write or remove rel: what the
// backend itself would keep (a version's files), outside sub-projects and
// local state.
func gitPathOK(dir *os.Root, subs []string, rel string) bool {
	if !validEntry(rel) || isLocal(rel) || checkPath(dir, rel) != nil {
		return false
	}
	for _, s := range subs {
		if strings.HasPrefix(rel, s+"/") {
			return false
		}
	}
	return true
}

// restoreStage writes a stage's files over the project and removes what
// appeared since, as one new change (.design/project-stages.md); git history
// is untouched. With dry it only says what would happen. The caller holds the
// session lock.
func (h *Handler) restoreStage(ctx context.Context, dir *os.Root, s *session, abs, stage string, dry bool) (object, int) {
	full, err := h.gitText(ctx, abs, "rev-parse", "--verify", "--quiet", stage+"^{commit}")
	if err != nil || full == "" {
		return object{"error": "badStage"}, 400
	}
	tree, err := h.git(ctx, abs, "ls-tree", "-r", "-z", full, "--", ".")
	if err != nil {
		return object{"error": "badStage"}, 400
	}
	now, err := h.git(ctx, abs, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".")
	if err != nil {
		return object{"error": "readFailed"}, 500
	}
	subs := subProjects(abs)
	kind := projectKind(dir)
	type blob struct{ rel, oid string }
	var blobs []blob
	inStage := map[string]bool{}
	for _, rec := range strings.Split(string(tree), "\x00") {
		meta, rel, ok := strings.Cut(rec, "\t")
		if !ok {
			continue
		}
		f := strings.Fields(meta) // mode type object
		// regular files only: a symbolic link or a submodule is never written
		if len(f) != 3 || f[1] != "blob" || f[0] != "100644" && f[0] != "100755" || !gitPathOK(dir, subs, rel) {
			continue
		}
		inStage[rel] = true
		blobs = append(blobs, blob{rel, f[2]})
	}
	// read every file first, so a failure cannot half-restore
	type write struct {
		rel  string
		data []byte
	}
	var writes []write
	for _, b := range blobs {
		data, err := h.git(ctx, abs, "cat-file", "blob", b.oid)
		if err != nil || len(data) > versionFileMax {
			return object{"error": "readFailed"}, 500
		}
		if disk, err := read(dir, b.rel, versionFileMax); err == nil && bytes.Equal(disk, data) {
			continue
		}
		writes = append(writes, write{b.rel, data})
	}
	var removes []string
	for _, rel := range strings.Split(string(now), "\x00") {
		if rel == "" || inStage[rel] || rel == indexByKind[kind] || !gitPathOK(dir, subs, rel) {
			continue
		}
		if info, err := dir.Lstat(rel); err == nil && info.Mode().IsRegular() {
			removes = append(removes, rel)
		}
	}
	sort.Strings(removes)
	if !dry {
		s.detachReplaced(dir)
	}
	files := []object{}
	binary := 0
	for _, wr := range writes {
		if !tracked(kind, wr.rel) {
			binary++
			if !dry {
				if err := replace(dir, wr.rel, string(wr.data)); err != nil {
					return object{"error": "writeFailed"}, 500
				}
				s.publish(object{"type": "assets", "path": wr.rel})
			}
			continue
		}
		var before any
		if cur, err := current(dir, wr.rel); err == nil && cur != nil {
			before = cur.Content
		}
		text := string(wr.data)
		files = append(files, object{"path": wr.rel, "before": before, "after": text})
		if dry {
			continue
		}
		tabSnapshot(dir, wr.rel, before, text)
		if err := replace(dir, wr.rel, text); err != nil {
			return object{"error": "writeFailed"}, 500
		}
		v := version(wr.data)
		if s.watch != nil {
			s.watch.versions[wr.rel] = v
		}
		s.publish(object{"type": "file", "path": wr.rel, "content": text, "version": v, "actor": "human"})
	}
	for _, rel := range removes {
		if !tracked(kind, rel) {
			binary++
			if !dry {
				dir.Remove(rel)
				s.publish(object{"type": "assets", "path": rel})
			}
			continue
		}
		var before any
		if cur, err := current(dir, rel); err == nil && cur != nil {
			before = cur.Content
		}
		files = append(files, object{"path": rel, "before": before, "after": nil})
		if dry {
			continue
		}
		if err := dir.Remove(rel); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return object{"error": "writeFailed"}, 500
		}
		if s.watch != nil {
			delete(s.watch.versions, rel)
		}
		s.publish(object{"type": "delete", "path": rel, "actor": "human"})
	}
	if !dry && (len(files) > 0 || binary > 0) {
		s.publish(object{"type": "entries"})
		subject, _ := h.gitText(ctx, abs, "log", "-1", "--format=%s", full)
		short := stage
		summary := "restored stage " + short
		if subject != "" {
			summary += ": " + subject
		}
		entry := newEntry("human", short, summary, "")
		if saveJournal(dir, []journalEntry{entry}) == nil {
			s.publish(object{"type": "journal", "entry": entry})
		}
	}
	return object{"ok": true, "dry": dry, "files": files, "binary": binary}, 200
}

// errorText is the person's words for an error key, from the editor's own
// locale bundle (packages/i18n errors area).
func errorText(lang, key string, vars object) string {
	var text string
	if runCore("errorText", object{"lang": lang, "key": key, "vars": vars}, &text, 2*time.Second) != nil || text == "" {
		return key
	}
	return text
}
