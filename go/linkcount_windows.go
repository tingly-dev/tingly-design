package design

import (
	"os"
	"syscall"
)

func singleLink(f *os.File, info os.FileInfo) bool {
	var stat syscall.ByHandleFileInformation
	return syscall.GetFileInformationByHandle(syscall.Handle(f.Fd()), &stat) == nil && stat.NumberOfLinks == 1
}
