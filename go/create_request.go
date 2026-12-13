package design

import (
	"encoding/json"
	"io"
)

type blankRequest struct {
	Name  string `json:"name"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
	Size  []int  `json:"size"`
	Git   bool   `json:"git"`
}

// Reject unsupported options rather than silently creating a different project.
func decodeLifecycle(body io.Reader, dst any) bool {
	const limit = 64 << 10
	limited := &io.LimitedReader{R: body, N: limit + 1}
	decoder := json.NewDecoder(limited)
	decoder.DisallowUnknownFields()
	return decoder.Decode(dst) == nil && decoder.Decode(new(any)) == io.EOF && limited.N > 0
}

func parseBlank(body io.Reader) (blankRequest, string) {
	var req blankRequest
	if !decodeLifecycle(body, &req) {
		return req, "badRequest"
	}
	if req.Git {
		return req, "unsupportedGit"
	}
	if !projectName.MatchString(req.Name) {
		return req, "badProjectName"
	}
	if req.Title == "" {
		req.Title = req.Name
	}
	if req.Kind == "" {
		req.Kind = "design"
	}
	if seeds[req.Kind] == nil {
		return req, "badKind"
	}
	if size := req.Size; size != nil && (len(size) != 2 || min(size[0], size[1]) < 1 || max(size[0], size[1]) > 7680) {
		return req, "badSize"
	}
	return req, ""
}
