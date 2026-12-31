package services

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestResolveServiceBuildDirectory(t *testing.T) {
	worktree := filepath.Join(t.TempDir(), "repo")
	got, err := ResolveServiceBuildDirectory(worktree, "apps/api")
	if err != nil {
		t.Fatal(err)
	}
	if got != filepath.Join(worktree, "apps", "api") {
		t.Fatalf("got %q", got)
	}
	absolute := "/tmp/api"
	if runtime.GOOS == "windows" {
		absolute = `C:\tmp\api`
	}
	for _, invalid := range []string{"../api", "../../etc", absolute} {
		if _, err := ResolveServiceBuildDirectory(worktree, invalid); err == nil || FirstPublicCode(err) != "invalid_root_directory" {
			t.Fatalf("expected invalid_root_directory for %q, got %v", invalid, err)
		}
	}
}

// The code of a repository can have a link in place of the root folder.
func TestCheckBuildDirectory(t *testing.T) {
	parent := t.TempDir()
	worktree := filepath.Join(parent, "repo")
	for _, dir := range []string{filepath.Join(worktree, "apps", "api"), filepath.Join(parent, "other")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(worktree, "file"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for name, target := range map[string]string{
		"inside":     filepath.Join("apps", "api"),
		"outside":    filepath.Join("..", "other"),
		"absolute":   filepath.Join(parent, "other"),
		"apps/loop":  filepath.Join("..", "outside"),
		"apps/twice": filepath.Join("..", "inside"),
	} {
		if err := os.Symlink(target, filepath.Join(worktree, name)); err != nil {
			t.Skipf("no links on this system: %v", err)
		}
	}
	for _, root := range []string{"", ".", "apps/api", " apps/api/ ", "inside", "apps/twice"} {
		if err := checkBuildDirectory(worktree, root); err != nil {
			t.Errorf("%q: %v", root, err)
		}
	}
	for _, root := range []string{"outside", "absolute", "apps/loop", "missing", "file", "../other"} {
		if err := checkBuildDirectory(worktree, root); FirstPublicCode(err) != "invalid_root_directory" {
			t.Errorf("%q: got %v", root, err)
		}
	}
}
