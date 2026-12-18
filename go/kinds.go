package design

import (
	"os"
	"regexp"
	"strings"
)

// Keep in sync with core's INDEX_PRIORITY and INDEX_FILE. A symlink or a
// directory named like an index is not a project marker.
var indexPriority = []string{"slides", "dashboard", "docs", "motion", "design", "design-system"}
var indexByKind = map[string]string{
	"design": "canvas.json", "slides": "deck.json", "docs": "doc.json",
	"motion": "motion.json", "dashboard": "dash.json", "design-system": "design-system.json",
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
		return sceneText.MatchString(name) || embeddedBoard(name)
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
