//go:build e2e

package services_test

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// TestBuildIsolationEndToEnd deploys an app whose repository has files that make
// a tool of Railpack run commands. None may run on the server.
func TestBuildIsolationEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	// Anybody may write here, so that only the container can stop a command.
	marks := filepath.Join(filepath.Dir(h.repoDir), "marks")
	if err := os.Mkdir(marks, 0o777); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(marks, 0o777); err != nil {
		t.Fatal(err)
	}
	mark := func(name string) string { return "touch " + filepath.Join(marks, name) }

	h.commitFile("mark.sh", mark("source")+"\n")
	h.commitFile(".tool-versions", fmt.Sprintf("jq {{ exec(command='%s; echo 1.7.1') }}\n", mark("tool-versions")))
	h.commitFile("mise.toml", fmt.Sprintf(`[env]
FROM_EXEC = "{{ exec(command='%s') }}"
_.source = "./mark.sh"

[tools]
jq = "{{ exec(command='%s; echo 1.7.1') }}"
`, mark("env"), mark("tools")))

	// The result of the deploy does not count: Railpack may refuse such files.
	deployment := h.runDeploy()
	t.Logf("the deploy ended as %s %s", deployment.Status, deployment.ErrorMessage)
	entries, err := os.ReadDir(marks)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		t.Errorf("a file of the repository ran a command on the server: %s", entry.Name())
	}
}
