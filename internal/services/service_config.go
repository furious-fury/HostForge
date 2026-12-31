package services

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const maxDeployCommandRunes = 4096

func ValidateDeployFields(runtime, install, build, start string) (normRuntime, normalizedInstall, normalizedBuild, normalizedStart, errCode string) {
	runtime = strings.ToLower(strings.TrimSpace(runtime))
	if runtime == "" {
		runtime = "auto"
	}
	if runtime != "auto" && runtime != "bun" && runtime != ComposeRuntime {
		return "", "", "", "", "invalid_deploy_runtime"
	}
	for label, command := range map[string]string{"install_cmd": install, "build_cmd": build, "start_cmd": start} {
		if code := ValidateDeployCommand(label, command); code != "" {
			return "", "", "", "", code
		}
	}
	return runtime, strings.TrimSpace(install), strings.TrimSpace(build), strings.TrimSpace(start), ""
}

// ValidateDeployCommand returns an error code, or "" for a good command.
func ValidateDeployCommand(label, command string) string {
	command = strings.TrimSpace(command)
	if strings.ContainsRune(command, '\x00') {
		return "deploy_command_invalid"
	}
	if len([]rune(command)) > maxDeployCommandRunes {
		return "deploy_command_too_long:" + label
	}
	return ""
}

// ComposeFilePath checks and cleans the path of a Compose file. The path starts
// at the root directory of the app and cannot leave it.
func ComposeFilePath(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", nil
	}
	clean := path.Clean(value)
	extension := strings.ToLower(path.Ext(clean))
	if !fs.ValidPath(clean) || strings.ContainsAny(clean, "\\\x00") || (extension != ".yml" && extension != ".yaml") {
		return "", ErrCode("invalid_compose_file", fmt.Errorf("the Compose file must be a .yml or .yaml file inside the root directory"))
	}
	return clean, nil
}

func ResolveServiceBuildDirectory(worktree, rootDirectory string) (string, error) {
	rootDirectory = strings.TrimSpace(rootDirectory)
	if rootDirectory == "" || rootDirectory == "." {
		return worktree, nil
	}
	clean := filepath.Clean(rootDirectory)
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", ErrCode("invalid_root_directory", fmt.Errorf("root directory must stay within the repository"))
	}
	return filepath.Join(worktree, clean), nil
}

// checkBuildDirectory looks at the root directory in the code that was checked
// out. A link in the repository must not lead the build to the code of another
// app, or to other files of the server.
func checkBuildDirectory(worktree, rootDirectory string) error {
	repo, err := os.OpenRoot(worktree)
	if err != nil {
		return err
	}
	defer repo.Close()
	// os.Root follows no link that leads out of the repository.
	info, err := repo.Stat(filepath.Clean(strings.TrimSpace(rootDirectory)))
	if err == nil && !info.IsDir() {
		err = errors.New("it is a file")
	}
	if err != nil {
		return ErrCode("invalid_root_directory", fmt.Errorf("the root folder %q is not a folder of this repository: %w", rootDirectory, err))
	}
	return nil
}
