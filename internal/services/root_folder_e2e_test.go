//go:build e2e

package services_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
)

// TestRootFolderEndToEnd deploys an app from a folder of its repository, then
// puts a link to the code of another app in place of that folder.
func TestRootFolderEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	fixture := os.DirFS("testdata/e2e-app")
	// The code of all apps is side by side in this folder.
	other := filepath.Join(h.cfg.WorktreesDir(), "other-app")
	if err := os.CopyFS(other, fixture); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(other, "version.txt"), []byte("private\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	service := h.target.Service
	if _, err := h.store.UpdateService(h.ctx, service.ID, repository.CreateServiceInput{RootDirectory: "web", GitHubInstallationID: service.GitHubInstallationID}); err != nil {
		t.Fatal(err)
	}

	real := filepath.Join(h.repoDir, "app")
	if err := os.CopyFS(real, fixture); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(h.repoDir, "web")
	if err := os.Symlink("app", link); err != nil {
		t.Fatal(err)
	}
	commit := h.commitFile("app/version.txt", "v1\n")
	good := h.deploy()
	h.assertServing(good, "v1", commit)

	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../other-app", link); err != nil {
		t.Fatal(err)
	}
	h.commitFile("app/version.txt", "v2\n")
	h.deployExpectingFailure("invalid_root_directory")
	h.assertServing(good, "v1", commit)
	h.assertOnlyContainer(good)
}
