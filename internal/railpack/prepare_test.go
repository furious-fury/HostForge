package railpack

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/builder"
	"github.com/furious-fury/HostForge/internal/docker"
)

type runCall struct {
	name string
	args []string
	dir  string
}

type fakeRunner struct {
	calls []runCall
	run   func(string, []string, string, io.Writer, io.Writer) error
}

func (f *fakeRunner) Run(_ context.Context, name string, args []string, dir string, stdout, stderr io.Writer) error {
	f.calls = append(f.calls, runCall{name: name, args: append([]string(nil), args...), dir: dir})
	return f.run(name, args, dir, stdout, stderr)
}

// newTestPlanner calls run in place of the container.
func newTestPlanner(run func(docker.BuildPlanJob) error) *Planner {
	return &Planner{run: func(_ context.Context, job docker.BuildPlanJob) error { return run(job) }}
}

// writePlan writes the two files of a good run.
func writePlan(job docker.BuildPlanJob, plan, info string) error {
	if err := os.WriteFile(filepath.Join(job.OutDir, "railpack-plan.json"), []byte(plan), 0o600); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(job.OutDir, "railpack-info.json"), []byte(info), 0o600)
}

func TestPrepare_WritesPlanAndInfoOutsideWorktree(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	artifacts := t.TempDir()
	var got docker.BuildPlanJob
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		got = job
		return writePlan(job, `{"steps":{}}`, `{"detectedProviders":["node"]}`)
	})

	preparation, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: worktree, ArtifactsDir: artifacts}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if preparation.Version != DefaultVersion || filepath.Dir(preparation.PlanPath) != artifacts || filepath.Dir(preparation.InfoPath) != artifacts {
		t.Fatalf("unexpected preparation: %+v", preparation)
	}
	if preparation.StackKind != "node" || preparation.StackLabel != "Node.js" {
		t.Fatalf("unexpected stack metadata: %+v", preparation)
	}
	want := docker.BuildPlanJob{Image: DefaultImage, SourceDir: worktree, OutDir: artifacts, Args: []string{
		"prepare", "/app", "--plan-out", "/out/railpack-plan.json", "--info-out", "/out/railpack-info.json",
	}}
	got.Output = nil
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got job %+v, want %+v", got, want)
	}
}

func TestStackFromInfoJSON_PrefersRecognisedLanguageProvider(t *testing.T) {
	t.Parallel()
	kind, label := StackFromInfoJSON([]byte(`{"detectedProviders":["npm", "Python"]}`))
	if kind != "python" || label != "Python" {
		t.Fatalf("got kind=%q label=%q", kind, label)
	}
}

func TestStackFromInfoJSON_UsesGenericFallbackForUnknownInfo(t *testing.T) {
	t.Parallel()
	kind, label := StackFromInfoJSON([]byte(`{"detectedProviders":["npm"]}`))
	if kind != "unknown" || label != "Unknown" {
		t.Fatalf("got kind=%q label=%q", kind, label)
	}
}

func TestStackFromInfoPathAndWorktree_RefinesViteProject(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	if err := os.WriteFile(filepath.Join(worktree, "package.json"), []byte(`{"devDependencies":{"vite":"^5.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	infoPath := filepath.Join(t.TempDir(), "railpack-info.json")
	if err := os.WriteFile(infoPath, []byte(`{"detectedProviders":["node"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	kind, label := StackFromInfoPathAndWorktree(infoPath, worktree)
	if kind != "node_vite" || label != "Node.js · Vite" {
		t.Fatalf("got kind=%q label=%q", kind, label)
	}
}

func TestPrepare_ClassifiesUnsupportedSource(t *testing.T) {
	t.Parallel()
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		_, _ = io.WriteString(job.Output, "No providers found for this repository\n")
		return errors.New("exit status 1")
	})
	_, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: t.TempDir(), ArtifactsDir: t.TempDir()}, nil)
	if !errors.Is(err, builder.ErrUnsupported) {
		t.Fatalf("got %v, want unsupported", err)
	}
}

func TestPrepare_RejectsArtifactsInsideWorktree(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	planner := newTestPlanner(func(docker.BuildPlanJob) error {
		t.Fatal("the container must not start")
		return nil
	})
	_, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: worktree, ArtifactsDir: filepath.Join(worktree, ".hostforge")}, nil)
	if err == nil {
		t.Fatal("expected an error")
	}
}

func TestPrepare_PassesServiceCommandOverrides(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	artifacts := t.TempDir()
	var args []string
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		args = job.Args
		return writePlan(job, `{"steps":{}}`, `{"detectedProviders":["node"]}`)
	})
	_, err := planner.Prepare(context.Background(), PrepareRequest{
		Worktree: worktree, ArtifactsDir: artifacts, Runtime: "bun",
		InstallCmd: "bun install --frozen-lockfile", BuildCmd: "bun run build", StartCmd: "bun run start",
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	wantTail := []string{"--env", "RAILPACK_INSTALL_CMD=bun install --frozen-lockfile", "--build-cmd", "bun run build", "--start-cmd", "bun run start", "--env", "RAILPACK_PACKAGES=bun"}
	if !reflect.DeepEqual(args[len(args)-len(wantTail):], wantTail) {
		t.Fatalf("override args=%q want suffix=%q", args, wantTail)
	}
}

func TestPrepare_UsesRedactedEnvironmentPlaceholders(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	artifacts := t.TempDir()
	var args []string
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		args = job.Args
		return writePlan(job, `{"steps":{}}`, `{"detectedProviders":["node"]}`)
	})
	_, err := planner.Prepare(context.Background(), PrepareRequest{
		Worktree: worktree, ArtifactsDir: artifacts, EnvironmentKeys: []string{"DATABASE_URL", "TOKEN"},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(args, " ")
	for _, expected := range []string{"DATABASE_URL=__HOSTFORGE_BUILD_SECRET__", "TOKEN=__HOSTFORGE_BUILD_SECRET__"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("missing %s in %s", expected, joined)
		}
	}
}

// PlanJSON/InfoJSON exist because Adapter.Build deletes the artifacts
// directory before returning to any caller — the content has to be
// captured here, inside Prepare, or it's gone (ADR-0002 §15.6/§15.7).
func TestPrepare_CapturesPlanAndInfoJSON(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	artifacts := t.TempDir()
	const planBody = `{"steps":{},"deploy":{"startCommand":"npm start"}}`
	const infoBody = `{"detectedProviders":["node"],"resolvedPackages":{"node":{"resolvedVersion":"20.11.0"}}}`
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		return writePlan(job, planBody, infoBody)
	})

	preparation, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: worktree, ArtifactsDir: artifacts}, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Byte equality, not a parsed comparison: what's persisted must be
	// exactly what railpack wrote, not a re-serialization of it.
	if preparation.PlanJSON != planBody {
		t.Errorf("PlanJSON = %q, want %q", preparation.PlanJSON, planBody)
	}
	if preparation.InfoJSON != infoBody {
		t.Errorf("InfoJSON = %q, want %q", preparation.InfoJSON, infoBody)
	}
	if preparation.StackKind != "node" {
		t.Errorf("StackKind = %q, want node (must still work from the same read used for InfoJSON)", preparation.StackKind)
	}
}

// Oversize provenance must never fail a build or corrupt stack detection —
// it's captured on a best-effort basis. Truncating instead of omitting
// would be worse than omitting: truncated JSON is unparseable by anything
// that reads the stored column later.
func TestPrepare_OmitsOversizePlanJSON(t *testing.T) {
	t.Parallel()
	worktree := t.TempDir()
	artifacts := t.TempDir()
	oversizePlan := strings.Repeat("a", maxProvenanceJSONBytes+1)
	const infoBody = `{"detectedProviders":["go"]}`
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		return writePlan(job, oversizePlan, infoBody)
	})

	preparation, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: worktree, ArtifactsDir: artifacts}, nil)
	if err != nil {
		t.Fatalf("oversize provenance must not fail the build: %v", err)
	}
	if preparation.PlanJSON != "" {
		t.Errorf("PlanJSON = %d bytes, want omitted (empty), not truncated", len(preparation.PlanJSON))
	}
	if preparation.InfoJSON != infoBody {
		t.Errorf("InfoJSON = %q, want %q (under-cap file must still capture)", preparation.InfoJSON, infoBody)
	}
	if preparation.StackKind != "go" {
		t.Errorf("StackKind = %q, want go — oversize plan must not degrade stack detection", preparation.StackKind)
	}
}

// Code of the repository can write to the artifacts directory. A link there
// must not lead HostForge to a file of the server.
func TestPrepare_RefusesALinkAsThePlan(t *testing.T) {
	t.Parallel()
	private := filepath.Join(t.TempDir(), "hostforge.env")
	if err := os.WriteFile(private, []byte(`{"key":"private"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"railpack-plan.json", "railpack-info.json"} {
		planner := newTestPlanner(func(job docker.BuildPlanJob) error {
			if err := writePlan(job, "{}", "{}"); err != nil {
				return err
			}
			path := filepath.Join(job.OutDir, name)
			if err := os.Remove(path); err != nil {
				return err
			}
			if err := os.Symlink(private, path); err != nil {
				t.Skipf("no links on this system: %v", err)
			}
			return nil
		})
		preparation, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: t.TempDir(), ArtifactsDir: t.TempDir()}, nil)
		if err == nil {
			t.Errorf("%s: a link was read: %+v", name, preparation)
		}
	}
}

func TestPrepare_RefusesAHugePlan(t *testing.T) {
	t.Parallel()
	planner := newTestPlanner(func(job docker.BuildPlanJob) error {
		if err := writePlan(job, "{}", "{}"); err != nil {
			return err
		}
		return os.Truncate(filepath.Join(job.OutDir, "railpack-plan.json"), maxArtifactBytes+1)
	})
	if _, err := planner.Prepare(context.Background(), PrepareRequest{Worktree: t.TempDir(), ArtifactsDir: t.TempDir()}, nil); err == nil {
		t.Fatal("a huge plan was read")
	}
}

func TestRefineNodeStack_FollowsNoLinkOutOfTheCode(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	worktree := filepath.Join(dir, "app")
	if err := os.Mkdir(worktree, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(`{"dependencies":{"next":"1"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join("..", "package.json"), filepath.Join(worktree, "package.json")); err != nil {
		t.Skipf("no links on this system: %v", err)
	}
	if kind, label := refineNodeStack(worktree, "node", "Node.js"); kind != "node" || label != "Node.js" {
		t.Fatalf("got %s %s", kind, label)
	}
}
