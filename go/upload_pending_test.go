package design

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPendingUploadDiscard(t *testing.T) {
	h, dir := assetFixture(t, "")
	exists := func(rel string) bool { _, err := os.Stat(filepath.Join(dir, rel)); return err == nil }
	// a new attachment is created and remembered; the same bytes again are not new
	check(t, request(h, "POST", prefix+"assets?name=a.txt&dir=uploads", "alpha", ""), 200, `"created":true`)
	check(t, request(h, "POST", prefix+"assets?name=a.txt&dir=uploads", "alpha", ""), 200, `"created":false`)
	rel := "uploads/a-8ed3f6ad.txt"
	if !exists(rel) {
		t.Fatal("upload missing")
	}
	// taken off unsent: removed once, then it is no longer pending
	check(t, request(h, "DELETE", prefix+"uploads?path="+rel, "", ""), 200, `"removed":true`)
	if exists(rel) {
		t.Fatal("discarded upload still there")
	}
	check(t, request(h, "DELETE", prefix+"uploads?path="+rel, "", ""), 200, `"removed":false`)
	// a file that was there before an upload is never discarded
	check(t, request(h, "DELETE", prefix+"uploads?path=uploads/site/main.js", "", ""), 400, "notAssetPath")
	check(t, request(h, "POST", prefix+"assets?name=b.txt&dir=uploads", "beta", ""), 200, `"created":true`)
	h.pending.sent("demo", []string{"uploads/b-f44e64e7.txt"})
	check(t, request(h, "DELETE", prefix+"uploads?path=uploads/b-f44e64e7.txt", "", ""), 200, `"removed":false`)
	if !exists("uploads/b-f44e64e7.txt") {
		t.Fatal("a sent upload was removed")
	}
	// one left unsent for a day is swept
	check(t, request(h, "POST", prefix+"assets?name=c.txt&dir=uploads", "gamma", ""), 200, `"created":true`)
	if !exists("uploads/c-be9d587d.txt") {
		t.Fatal("upload missing")
	}
	h.sweepPendingUploads(time.Now().Add(pendingUploadTTL + time.Minute))
	if exists("uploads/c-be9d587d.txt") {
		t.Fatal("an unsent upload outlived the TTL")
	}
}
