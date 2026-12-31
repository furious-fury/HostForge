package git

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// remote is a repository that stands in for GitHub.
type remote struct {
	t   *testing.T
	dir string
}

func newRemote(t *testing.T) remote {
	r := remote{t, t.TempDir()}
	r.git("init", "-q", "-b", "main")
	// GitHub gives a single commit to who asks for it.
	r.git("config", "uploadpack.allowAnySHA1InWant", "true")
	return r
}

func (r remote) git(args ...string) string {
	r.t.Helper()
	command := exec.Command("git", append([]string{"-C", r.dir, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"}, args...)...)
	out, err := command.CombinedOutput()
	if err != nil {
		r.t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// commit saves a file with this text and returns the commit.
func (r remote) commit(name, text string) string {
	r.t.Helper()
	if err := os.WriteFile(filepath.Join(r.dir, name), []byte(text), 0o644); err != nil {
		r.t.Fatal(err)
	}
	r.git("add", "-A")
	r.git("commit", "-q", "-m", text)
	return r.git("rev-parse", "HEAD")
}

// deploy gets a branch like a deploy does, and checks that the folder has
// exactly this commit.
func (r remote) deploy(dir, branch, commit string) {
	r.t.Helper()
	if err := CloneOrUpdate(r.t.Context(), r.dir, branch, dir, AuthOptions{}); err != nil {
		r.t.Fatal(err)
	}
	r.expect(dir, commit)
}

func (r remote) expect(dir, commit string) {
	r.t.Helper()
	hash, _, err := HeadCommit(dir)
	if err != nil || hash != commit {
		r.t.Fatalf("the folder has commit %s (%v), want %s", hash, err, commit)
	}
	want := strings.Fields(r.git("ls-tree", "--name-only", commit))
	entries, err := os.ReadDir(dir)
	if err != nil {
		r.t.Fatal(err)
	}
	var got []string
	for _, entry := range entries {
		if entry.Name() != ".git" {
			got = append(got, entry.Name())
		}
	}
	if strings.Join(got, " ") != strings.Join(want, " ") {
		r.t.Fatalf("the folder has %v, want %v", got, want)
	}
}

func TestCloneOrUpdate_FollowsAForcePush(t *testing.T) {
	r, dir := newRemote(t), filepath.Join(t.TempDir(), "code")
	first := r.commit("app.txt", "one")
	r.deploy(dir, "main", r.commit("old.txt", "two"))

	r.git("reset", "-q", "--hard", first)
	r.deploy(dir, "main", r.commit("new.txt", "another two"))
	r.deploy(dir, "main", r.commit("app.txt", "three"))

	// Back to an older commit, with nothing new.
	r.git("reset", "-q", "--hard", first)
	r.deploy(dir, "main", first)
	if text, err := os.ReadFile(filepath.Join(dir, "app.txt")); err != nil || string(text) != "one" {
		t.Fatalf("app.txt is %q, %v", text, err)
	}
}

func TestCloneOrUpdate_AfterALinkToAnAbsolutePath(t *testing.T) {
	r, dir := newRemote(t), filepath.Join(t.TempDir(), "code")
	if err := os.Symlink("/etc/hostname", filepath.Join(r.dir, "link")); err != nil {
		t.Skip("this computer cannot make links")
	}
	r.deploy(dir, "main", r.commit("app.txt", "one"))
	r.deploy(dir, "main", r.commit("app.txt", "two"))
}

func TestCheckoutCommit_GetsAVersionThatLeftTheBranch(t *testing.T) {
	r := newRemote(t)
	first := r.commit("app.txt", "one")
	replaced := r.commit("app.txt", "two")
	r.git("reset", "-q", "--hard", first)
	newest := r.commit("app.txt", "another two")
	r.git("branch", "release", first)

	for name, branch := range map[string]string{"after a force push": "main", "after a change of the branch": "release"} {
		t.Run(name, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "code")
			if err := CloneOrUpdate(t.Context(), r.dir, branch, dir, AuthOptions{}); err != nil {
				t.Fatal(err)
			}
			if err := CheckoutCommit(t.Context(), r.dir, dir, replaced, AuthOptions{}); err != nil {
				t.Fatal(err)
			}
			r.expect(dir, replaced)
			// The next deploy is on the branch again.
			r.deploy(dir, branch, map[string]string{"main": newest, "release": first}[branch])
		})
	}

	dir := filepath.Join(t.TempDir(), "code")
	r.deploy(dir, "main", newest)
	if err := CheckoutCommit(t.Context(), r.dir, dir, strings.Repeat("ab", 20), AuthOptions{}); err == nil {
		t.Fatal("a commit that does not exist was accepted")
	}
	r.expect(dir, newest)
}
