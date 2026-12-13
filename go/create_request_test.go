package design

import (
	"strings"
	"testing"
)

func TestBlankRequestGit(t *testing.T) {
	for _, tt := range []struct{ body, code string }{
		{`{"name":"plain"}`, ""},
		{`{"name":"plain","git":false}`, ""},
		{`{"name":"plain","git":true}`, "unsupportedGit"},
	} {
		req, code := parseBlank(strings.NewReader(tt.body))
		if code != tt.code {
			t.Errorf("%s: got %q, want %q", tt.body, code, tt.code)
		}
		if code == "" && (req.Name != "plain" || req.Title != "plain" || req.Kind != "design") {
			t.Errorf("%s: %+v", tt.body, req)
		}
	}
}
