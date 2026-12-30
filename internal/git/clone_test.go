package git

// WorktreeDir is scope-keyed to close a real corruption path: two deploys
// sharing a repo+branch used to share a directory and run git clone,
// checkout, and pull concurrently in it. Callers pass the deploy's lock
// key as scope, so anything the queue does not already serialise gets its
// own worktree.

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	gogit "github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing/object"
)

func TestWorktreeDirDiffersByScope(t *testing.T) {
	a := WorktreeDir("svc:service-a:env-1", "https://github.com/acme/monorepo.git", "main")
	b := WorktreeDir("svc:service-b:env-1", "https://github.com/acme/monorepo.git", "main")
	if a == b {
		t.Fatalf("two services sharing a repo+branch produced the same worktree dir: %s", a)
	}
}

func TestWorktreeDirDiffersByEnvironmentWithinOneService(t *testing.T) {
	// One service deployed to two environments tracking the same branch —
	// lock_key is per (service, environment), so the worktree must be too,
	// or two environments that can legitimately deploy concurrently would
	// still share a checkout.
	staging := WorktreeDir("svc:service-a:staging", "https://github.com/acme/app.git", "main")
	production := WorktreeDir("svc:service-a:production", "https://github.com/acme/app.git", "main")
	if staging == production {
		t.Fatalf("two environments of one service produced the same worktree dir: %s", staging)
	}
}

func TestWorktreeDirStableForTheSameScope(t *testing.T) {
	first := WorktreeDir("svc:service-a:env-1", "https://github.com/acme/app.git", "main")
	second := WorktreeDir("svc:service-a:env-1", "https://github.com/acme/app.git", "main")
	if first != second {
		t.Fatalf("WorktreeDir is not deterministic: %s != %s", first, second)
	}
}

func TestWorktreeDirDiffersByBranchWithinOneScope(t *testing.T) {
	main := WorktreeDir("svc:service-a:env-1", "https://github.com/acme/app.git", "main")
	feature := WorktreeDir("svc:service-a:env-1", "https://github.com/acme/app.git", "feature-x")
	if main == feature {
		t.Fatalf("two branches within one scope produced the same worktree dir: %s", main)
	}
}

func TestHeadCommitReturnsTheFirstLineOfTheMessage(t *testing.T) {
	dir := t.TempDir()
	repo, err := gogit.PlainInit(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	worktree, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := worktree.Add("a.txt"); err != nil {
		t.Fatal(err)
	}
	want, err := worktree.Commit("feat: Add search\n\nWhy it matters.\n", &gogit.CommitOptions{
		Author: &object.Signature{Name: "test", Email: "test@example.com", When: time.Now()},
	})
	if err != nil {
		t.Fatal(err)
	}

	hash, subject, err := HeadCommit(dir)
	if err != nil {
		t.Fatal(err)
	}
	if hash != want.String() || subject != "feat: Add search" {
		t.Fatalf("HeadCommit = %q, %q", hash, subject)
	}
}

func TestCommitSubject(t *testing.T) {
	for name, test := range map[string]struct{ message, want string }{
		"empty":          {"", ""},
		"leading blanks": {"\n\n  Fix it  \nbody", "Fix it"},
		"windows line":   {"Fix it\r\nbody", "Fix it"},
		"bad bytes":      {"Fix \xff it", "Fix \uFFFD it"},
		"very long":      {strings.Repeat("é", 300), strings.Repeat("é", 200) + "…"},
	} {
		if got := commitSubject(test.message); got != test.want {
			t.Errorf("%s: commitSubject = %q, want %q", name, got, test.want)
		}
	}
}
