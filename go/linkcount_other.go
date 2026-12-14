//go:build !unix && !windows

package design

import "os"

// Do not duplicate files on platforms that cannot verify link counts.
func singleLink(*os.File, os.FileInfo) bool { return false }
