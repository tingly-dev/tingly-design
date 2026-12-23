package design

import (
	"fmt"
	"runtime"
	"testing"
	"time"
)

// R9 (.design/architecture-review-2026-12.md): what the embedded core.js costs.
// TestCoreCost prints one cold start (compile, first VM, first call) and a
// per-call time for the version functions; run with -run TestCoreCost -v.
func TestCoreCost(t *testing.T) {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	t0 := time.Now()
	coreProgram()
	compile := time.Since(t0)
	t1 := time.Now()
	var ok bool
	if err := runCore("sameFiles", object{"a": versionFiles{}, "b": versionFiles{}}, &ok, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	first := time.Since(t1)
	runtime.GC()
	runtime.ReadMemStats(&after)
	files := versionFiles{}
	for i := 0; i < 300; i++ {
		files[fmt.Sprintf("slides/s%03d.html", i)] = versionFile{fmt.Sprintf("%064d", i), int64(i * 100)}
	}
	per := func(fn string, in any, n int) time.Duration {
		var out any
		s := time.Now()
		for i := 0; i < n; i++ {
			if err := runCore(fn, in, &out, 3*time.Second); err != nil {
				t.Fatal(err)
			}
		}
		return time.Since(s) / time.Duration(n)
	}
	metas := make([]versionMeta, 40)
	for i := range metas {
		metas[i] = versionMeta{ID: fmt.Sprintf("2026-12-%02dT00-00-00-000Z", i%28+1), At: fmt.Sprintf("2026-12-%02dT00:00:00.000Z", i%28+1), Trigger: "auto"}
	}
	t.Logf("core.js %d KB: compile %v, first VM + first call %v, heap after %+d KB", len(coreSource)/1024, compile, first, (int64(after.HeapAlloc)-int64(before.HeapAlloc))/1024)
	t.Logf("per call (warm pool): sameFiles(300) %v, versionDiff(300) %v, pruneVersions(40) %v",
		per("sameFiles", object{"a": files, "b": files}, 200),
		per("versionDiff", object{"target": files, "current": files}, 200),
		per("pruneVersions", object{"versions": metas, "now": time.Now().UnixMilli(), "keep": 30, "days": 30}, 200))
}
