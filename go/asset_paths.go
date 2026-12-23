package design

import (
	"io/fs"
	"path"
	"regexp"
	"strings"
)

// Mirrors store/paths.ts, core/attachments.ts and core/dash.ts. These are
// content types for delivery, not the set of files a caller may create.
var mediaTypes = map[string]string{
	"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "svg": "image/svg+xml", "avif": "image/avif",
	"woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf", "otf": "font/otf", "ttc": "font/collection",
}

// A motion piece's sound (core/motionAudio.ts): `audio/<name>.<ext>`, one folder.
var audioTypes = map[string]string{
	"mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav", "ogg": "audio/ogg", "oga": "audio/ogg", "opus": "audio/ogg", "flac": "audio/flac",
}
var dataTypes = map[string]string{
	"csv": "text/csv; charset=utf-8", "tsv": "text/tab-separated-values; charset=utf-8", "tab": "text/tab-separated-values; charset=utf-8", "json": "application/json; charset=utf-8",
	"db": "application/vnd.sqlite3", "sqlite": "application/vnd.sqlite3", "sqlite3": "application/vnd.sqlite3",
}
var (
	mediaPath     = regexp.MustCompile(`^(?:ds/[A-Za-z0-9][A-Za-z0-9_-]{0,63}/)?(?:assets(?:/[A-Za-z0-9_][A-Za-z0-9_ -]{0,60})?|fonts)/[A-Za-z0-9_-][A-Za-z0-9_. -]{0,120}\.[A-Za-z0-9]+$`)
	audioPath     = regexp.MustCompile(`^audio/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}\.(?i:mp3|m4a|wav|oga|ogg|opus|flac)$`)
	dataPath      = regexp.MustCompile(`^data/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}\.[A-Za-z0-9]+$`)
	attachmentExt = regexp.MustCompile(`^(png|jpg|jpeg|gif|webp|pdf|txt|md|markdown|csv|tsv|json|html|htm|css|js|mjs|ts|tsx|jsx|svg|xml|yaml|yml|sql|log)$`)
	singleUpload  = regexp.MustCompile(`^uploads/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}$`)
	keptSegment   = regexp.MustCompile(`^[\p{L}\p{N}_][\p{L}\p{N}_. ()+-]{0,120}$`)
	pptxSource    = regexp.MustCompile(`^uploads/pptx-[a-f0-9]{32}/source\.pptx$`)
)

func assetExt(name string) string { return strings.TrimPrefix(strings.ToLower(path.Ext(name)), ".") }

func entryType(name string) string {
	ext := assetExt(name)
	if typ := mediaTypes[ext]; typ != "" {
		return typ
	}
	switch ext {
	case "ico":
		return "image/x-icon"
	case "pdf":
		return "application/pdf"
	case "pptx":
		return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	}
	return "text/plain; charset=utf-8"
}

func validEntry(name string) bool {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00") || strings.Contains(name, "..") {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if strings.HasPrefix(part, ".") || strings.EqualFold(part, nodeModulesDir) {
			return false
		}
	}
	return true
}

func keptPath(name string) bool {
	if !strings.HasPrefix(name, "uploads/") || strings.Count(name, "/") > 12 {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if !keptSegment.MatchString(part) {
			return false
		}
	}
	ext := assetExt(name)
	return attachmentExt.MatchString(ext) || mediaTypes[ext] != "" || ext == "ico" || pptxSource.MatchString(name)
}

// Empty means the file is not a raw resource, even when it is previewable.
func assetType(name string) string {
	if !validEntry(name) {
		return ""
	}
	ext := assetExt(name)
	switch {
	case dataPath.MatchString(name):
		return dataTypes[ext]
	case audioPath.MatchString(name):
		return audioTypes[ext]
	case mediaPath.MatchString(name):
		return mediaTypes[ext]
	case keptPath(name) || singleUpload.MatchString(name) && attachmentExt.MatchString(ext):
		return entryType(name)
	}
	return ""
}
