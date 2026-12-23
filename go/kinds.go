package design

import (
	_ "embed"
	"encoding/json"
	"os"
	"regexp"
	"strings"
)

// The names behind "which files are the project's", read from the one list in
// core (projectFiles.ts, generated into project_rules.json): the index file of
// each kind, the order they are checked in, the folders a sub-project cannot
// have, and the two folders no walk takes. A symlink or a directory named like
// an index is not a project marker.
//
//go:embed project_rules.json
var projectRulesJSON []byte

var projectRules = func() (r struct {
	NodeModules   string            `json:"nodeModules"`
	Renders       string            `json:"renders"`
	SubReserved   []string          `json:"subReserved"`
	IndexPriority []string          `json:"indexPriority"`
	IndexFiles    map[string]string `json:"indexFiles"`
}) {
	if err := json.Unmarshal(projectRulesJSON, &r); err != nil {
		panic("project_rules.json: " + err.Error())
	}
	return r
}()

var (
	nodeModulesDir = projectRules.NodeModules
	rendersDir     = projectRules.Renders
	indexPriority  = projectRules.IndexPriority
	indexByKind    = projectRules.IndexFiles
	// a folder name a sub-project cannot have (core isSubSkipped)
	subReserved = func() map[string]bool {
		m := map[string]bool{}
		for _, n := range projectRules.SubReserved {
			m[n] = true
		}
		return m
	}()
)

// isNodeModules matches the dependency folder without regard to case (core isNodeModulesName):
// on macOS and Windows Node_Modules is the same folder.
func isNodeModules(name string) bool { return strings.EqualFold(name, nodeModulesDir) }

// isRootRenders is the one place renders/ is the project's local output: at the project root, by
// that exact name (core isProjectFilePath, purpose "share"). uploads/renders/x.png is a picture.
func isRootRenders(rel string) bool {
	first, _, _ := strings.Cut(rel, "/")
	return first == rendersDir
}

// isNestedFolder is core isNestedProjectFolder: name holds an index file and is not one of the
// project's own folders (data/doc.json is a dashboard's data). has tells whether a file exists in it.
func isNestedFolder(name string, has func(index string) bool) bool {
	if strings.HasPrefix(name, ".") || subReserved[name] {
		return false
	}
	for _, index := range indexByKind {
		if has(index) {
			return true
		}
	}
	return false
}

func projectKind(dir *os.Root) string {
	for _, kind := range indexPriority {
		if info, err := dir.Lstat(indexByKind[kind]); err == nil && info.Mode().IsRegular() {
			return kind
		}
	}
	return ""
}

// Subset of store/paths.ts safeRel: a project may only store its own kind's
// text and its supported embeds. Binary assets never use the text write path.
var (
	slideText     = regexp.MustCompile(`^(slides|layouts)/[A-Za-z0-9_-]{1,64}\.html$`)
	sceneText     = regexp.MustCompile(`^scenes/[a-z0-9][a-z0-9-]{0,63}\.html$`)
	scoreText     = regexp.MustCompile(`^scores/[A-Za-z0-9_-][A-Za-z0-9_-]{0,63}\.score\.json$`)
	docTab        = regexp.MustCompile(`^tabs/[A-Za-z0-9_-]{1,64}\.md$`)
	datasetText   = regexp.MustCompile(`^datasets/[A-Za-z0-9_-]{1,64}\.json$`)
	dashPage      = regexp.MustCompile(`^files/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(html|css|js|json|md|txt)$`)
	linkedDash    = regexp.MustCompile(`^uploads/linked/[a-z0-9]{1,16}/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.dash\.json$`)
	installedText = regexp.MustCompile(`^ds/[a-z0-9][a-z0-9_-]{0,63}/(tokens\.json|README\.md)$`)
	systemDoc     = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,80}\.md$`)
	componentText = regexp.MustCompile(`^components/([A-Za-z_$][A-Za-z0-9_$]*)/(preview\.html|README\.md|[A-Za-z_$][A-Za-z0-9_$]*\.d\.ts)$`)
	systemBundle  = regexp.MustCompile(`^components/(bundle\.js|bundle\.css|index\.d\.ts|lib/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}\.js)$`)
	assetDoc      = regexp.MustCompile(`^assets/[A-Za-z0-9_][A-Za-z0-9_ -]{0,60}/README\.md$`)
	// what the page generates for readers of the original layout: manifest.json and the api/ cards
	apiCard = regexp.MustCompile(`^api/((tokens|icons)\.md|(components|assets)/[A-Za-z0-9_$][A-Za-z0-9_$ -]{0,80}\.md)$`)
)

func tracked(kind, name string) bool {
	if name == "" || strings.Contains(name, "..") {
		return false
	}
	if name == indexByKind[kind] {
		return true
	}
	// an adopted work's copy and values by key, any kind (core contentStore.ts CONTENT_FILE)
	if name == "content.json" {
		return true
	}
	switch kind {
	case "design":
		return boardName.MatchString(name) || installedText.MatchString(name)
	case "slides":
		return name == "deck.css" || slideText.MatchString(name) || installedText.MatchString(name) || linkedDash.MatchString(name) || embeddedBoard(name)
	case "motion":
		return sceneText.MatchString(name) || scoreText.MatchString(name) || embeddedBoard(name)
	case "docs":
		return name == "comments.json" || docTab.MatchString(name) || installedText.MatchString(name)
	case "dashboard":
		return datasetText.MatchString(name) || len(name) <= len("files/")+64 && dashPage.MatchString(name)
	case "design-system":
		return name == "tokens.json" || name == "tokens.css" || name == "manifest.json" || apiCard.MatchString(name) || systemDoc.MatchString(name) || componentText.MatchString(name) || systemBundle.MatchString(name) || assetDoc.MatchString(name)
	}
	return false
}

func embeddedBoard(name string) bool {
	return strings.HasPrefix(name, "uploads/") && boardName.MatchString(name)
}
