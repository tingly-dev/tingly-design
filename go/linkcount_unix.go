//go:build unix

package design

import (
	"os"
	"syscall"
)

func singleLink(f *os.File, info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Nlink == 1
}
