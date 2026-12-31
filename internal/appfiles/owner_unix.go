//go:build unix

package appfiles

import (
	"io/fs"
	"os"
	"syscall"
)

func copyOwner(from fs.FileInfo, dir string) error {
	if owner, ok := from.Sys().(*syscall.Stat_t); ok && os.Geteuid() == 0 {
		if err := os.Chown(dir, int(owner.Uid), int(owner.Gid)); err != nil {
			return err
		}
	}
	return os.Chmod(dir, from.Mode())
}
