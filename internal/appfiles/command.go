package appfiles

import (
	"fmt"
	"io"
	"os"
	"strings"
)

// Command is the first argument that makes the HostForge program copy files
// instead of run the server.
const Command = "app-files"

// Args builds the arguments for Main.
func Args(action string, folders []Folder) []string {
	args := []string{Command, action}
	for _, folder := range folders {
		args = append(args, folder.Path+"="+folder.Dir)
	}
	return args
}

// Main does one action on the folders that args name. args starts after
// Command.
func Main(args []string) int {
	if err := run(args, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

func run(args []string, in io.Reader, out io.Writer) error {
	if len(args) < 2 {
		return fmt.Errorf("an action and at least one folder are required")
	}
	var folders []Folder
	for _, arg := range args[1:] {
		path, dir, found := strings.Cut(arg, "=")
		if !found || path == "" || dir == "" {
			return fmt.Errorf("invalid folder %q", arg)
		}
		folders = append(folders, Folder{Path: path, Dir: dir})
	}
	switch args[0] {
	case "pack":
		return Pack(out, folders)
	case "unpack":
		return Unpack(in, folders)
	case "swap":
		return Swap(folders)
	case "clean":
		return Clean(folders)
	}
	return fmt.Errorf("unknown action %q", args[0])
}
