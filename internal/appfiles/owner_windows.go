package appfiles

import (
	"io/fs"
	"os"
)

func copyOwner(from fs.FileInfo, dir string) error { return os.Chmod(dir, from.Mode()) }
