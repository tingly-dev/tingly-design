package design

import (
	"encoding/json"
	"io"
)

type blankRequest struct {
	Name  string `json:"name"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
	// Size is the request's size as sent; Sides is it rounded and checked (sizes.go).
	Size  []float64 `json:"size"`
	Sides []int     `json:"-"`
	Git   bool      `json:"git"`
	// Template is a starter template of the kind (core templates.ts), written instead of the blank seed.
	Template string `json:"template"`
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
	if req.Size != nil {
		sides, ok := validSize(req.Size)
		if !ok {
			return req, "badSize"
		}
		if !takesSize(req.Kind) {
			return req, "sizeNotForKind"
		}
		req.Sides = sides
	}
	return req, ""
}
