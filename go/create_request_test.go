package design

import (
	"fmt"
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

func TestBlankRequestSize(t *testing.T) {
	for _, tt := range []struct {
		body, code string
		sides      []int
	}{
		{`{"name":"p","size":[1080,1440]}`, "", []int{1080, 1440}},
		{`{"name":"p","kind":"motion","size":[1280.5,720.4]}`, "", []int{1281, 720}},
		{`{"name":"p","kind":"slides","size":[7680,1]}`, "", []int{7680, 1}},
		{`{"name":"p","size":[7681,100]}`, "badSize", nil},
		{`{"name":"p","size":[0.4,100]}`, "badSize", nil},
		{`{"name":"p","size":[100]}`, "badSize", nil},
		{`{"name":"p","kind":"docs","size":[800,600]}`, "sizeNotForKind", nil},
		{`{"name":"p","kind":"dashboard","size":[800,600]}`, "sizeNotForKind", nil},
		{`{"name":"p","kind":"design-system","size":[800,600]}`, "sizeNotForKind", nil},
		{`{"name":"p","kind":"docs"}`, "", nil},
	} {
		req, code := parseBlank(strings.NewReader(tt.body))
		if code != tt.code {
			t.Errorf("%s: got %q, want %q", tt.body, code, tt.code)
		}
		if code == "" && fmt.Sprint(req.Sides) != fmt.Sprint(tt.sides) {
			t.Errorf("%s: sides %v, want %v", tt.body, req.Sides, tt.sides)
		}
	}
}

func TestMotionFormatName(t *testing.T) {
	if motionFormatName(1080, 1920) != "tall" || motionFormatName(1280, 720) != "s1280x720" {
		t.Fatal(motionFormatName(1080, 1920), motionFormatName(1280, 720))
	}
}
