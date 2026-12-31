package railpack

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/furious-fury/HostForge/internal/builder"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/moby/moby/client"
)

// The Railpack that makes the plan and the one that builds it are the same
// image. Change both values together, and only here: a server gets a new
// Railpack with a new HostForge.
const (
	DefaultVersion = "v0.46.2"
	DefaultImage   = "ghcr.io/railwayapp/railpack-frontend@sha256:89ecf01c32063c9b554e775e6dd47e35bc27f8645edb00350d6ed1caf0585a0a"
)

// PrepareRequest describes where a plan is generated. ArtifactsDir must be
// outside Worktree so generated plan/info files never become source context.
type PrepareRequest struct {
	Worktree        string
	ArtifactsDir    string
	Runtime         string
	InstallCmd      string
	BuildCmd        string
	StartCmd        string
	EnvironmentKeys []string
}

// Preparation is the non-secret metadata a future BuildKit adapter needs to
// invoke the Railpack frontend and persist build provenance.
//
// PlanJSON and InfoJSON are the raw file contents, captured here because
// Adapter.Build deletes the artifacts directory (defer os.RemoveAll) before
// returning to any caller that might otherwise re-open these files. Capped
// at maxProvenanceJSONBytes each; over the cap the field is left empty
// (never truncated — truncated JSON is unparseable) and a warning is logged
// by the caller. Missing or unreadable is also left empty, never an error:
// provenance capture must never fail a build.
type Preparation struct {
	Version    string
	PlanPath   string
	InfoPath   string
	StackKind  string
	StackLabel string
	PlanJSON   string
	InfoJSON   string
}

// maxProvenanceJSONBytes bounds how much of railpack-plan.json/railpack-info.json
// is persisted per deployment. Real plans observed in Railpack's own test corpus
// run 3-15 KB; this is roughly 17x that, wide enough for legitimate variance
// while still bounding a deployments row that is never pruned.
const maxProvenanceJSONBytes = 256 * 1024

// maxArtifactBytes keeps a hostile repository from filling the memory of
// HostForge with a huge plan.
const maxArtifactBytes = 16 << 20

// commandRunner exists to keep CLI execution isolated and fully testable.
type commandRunner interface {
	Run(context.Context, string, []string, string, io.Writer, io.Writer) error
}

type execRunner struct{}

func (execRunner) Run(ctx context.Context, name string, args []string, dir string, stdout, stderr io.Writer) error {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	return cmd.Run()
}

// Planner makes the build plan of an app with Railpack.
type Planner struct {
	run func(context.Context, docker.BuildPlanJob) error
}

// NewPlanner creates a planner that runs Railpack in a container.
func NewPlanner(dockerClient *client.Client) *Planner {
	return &Planner{run: func(ctx context.Context, job docker.BuildPlanJob) error {
		return docker.RunBuildPlan(ctx, dockerClient, job)
	}}
}

// Prepare runs `railpack prepare` on the source tree and checks the plan that it
// leaves in the artifacts directory. No environment values or credentials are
// supplied here; the build gets them as BuildKit secrets.
func (p *Planner) Prepare(ctx context.Context, request PrepareRequest, out io.Writer) (Preparation, error) {
	if err := ctx.Err(); err != nil {
		return Preparation{}, err
	}
	if p == nil || p.run == nil {
		return Preparation{}, errors.New("railpack planner is not configured")
	}
	if err := validateRequest(request); err != nil {
		return Preparation{}, err
	}
	if err := os.MkdirAll(request.ArtifactsDir, 0o700); err != nil {
		return Preparation{}, fmt.Errorf("create railpack artifacts directory: %w", err)
	}

	const planName, infoName = "railpack-plan.json", "railpack-info.json"
	planPath := filepath.Join(request.ArtifactsDir, planName)
	infoPath := filepath.Join(request.ArtifactsDir, infoName)
	args := []string{"prepare", docker.BuildPlanSource, "--plan-out", docker.BuildPlanOut + "/" + planName, "--info-out", docker.BuildPlanOut + "/" + infoName}
	for _, key := range request.EnvironmentKeys {
		key = strings.TrimSpace(key)
		if key != "" {
			args = append(args, "--env", key+"=__HOSTFORGE_BUILD_SECRET__")
		}
	}
	if command := strings.TrimSpace(request.InstallCmd); command != "" {
		args = append(args, "--env", "RAILPACK_INSTALL_CMD="+command)
	}
	if command := strings.TrimSpace(request.BuildCmd); command != "" {
		args = append(args, "--build-cmd", command)
	}
	if command := strings.TrimSpace(request.StartCmd); command != "" {
		args = append(args, "--start-cmd", command)
	}
	if strings.EqualFold(strings.TrimSpace(request.Runtime), "bun") {
		args = append(args, "--env", "RAILPACK_PACKAGES=bun")
	}
	var output bytes.Buffer
	if err := p.run(ctx, docker.BuildPlanJob{
		Image: DefaultImage, SourceDir: request.Worktree, OutDir: request.ArtifactsDir, Args: args,
		Output: io.MultiWriter(&output, writerOrDiscard(out)),
	}); err != nil {
		return Preparation{}, classifyPrepareError(err, output.String())
	}
	for _, path := range []string{planPath, infoPath} {
		if err := checkArtifact(path); err != nil {
			return Preparation{}, err
		}
	}

	// Read the info file once. StackFromInfoPathAndWorktree/StackFromInfoPath
	// would each re-read it from disk; reusing the bytes already captured here
	// for provenance avoids reading the same file twice per build.
	infoRaw, infoJSON := readProvenanceJSON(infoPath)
	_, planJSON := readProvenanceJSON(planPath)
	stackKind, stackLabel := "unknown", "Unknown"
	if infoRaw != nil {
		stackKind, stackLabel = StackFromInfoJSON(infoRaw)
	}
	if stackKind == "node" {
		stackKind, stackLabel = refineNodeStack(request.Worktree, stackKind, stackLabel)
	}
	return Preparation{
		Version:    DefaultVersion,
		PlanPath:   planPath,
		InfoPath:   infoPath,
		StackKind:  stackKind,
		StackLabel: stackLabel,
		PlanJSON:   planJSON,
		InfoJSON:   infoJSON,
	}, nil
}

// checkArtifact refuses a link: code of the repository can have made it, and it
// would lead HostForge to a file of the server.
func checkArtifact(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return fmt.Errorf("railpack prepare did not write %s: %w", filepath.Base(path), err)
	}
	if !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > maxArtifactBytes {
		return fmt.Errorf("railpack prepare wrote an invalid %s", filepath.Base(path))
	}
	return nil
}

// readProvenanceJSON reads path for persistence, not detection. raw is the
// full file content, used by the caller for stack detection regardless of
// size (matching the pre-existing, uncapped StackFromInfoPath behavior);
// nil means the read failed. capped is raw as a string, or empty if raw
// exceeds maxProvenanceJSONBytes or the read failed — never truncated,
// since truncated JSON is unparseable by any future consumer of the stored
// column.
func readProvenanceJSON(path string) (raw []byte, capped string) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, ""
	}
	if len(raw) > maxProvenanceJSONBytes {
		return raw, ""
	}
	return raw, string(raw)
}

// StackFromInfoPath derives the stable UI stack fields from Railpack's
// serialized build result. An unrecognised or malformed info file is a normal
// compatibility case across Railpack releases, so it deliberately returns the
// generic fallback rather than failing a build.
func StackFromInfoPath(path string) (string, string) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return "unknown", "Unknown"
	}
	return StackFromInfoJSON(raw)
}

// StackFromInfoPathAndWorktree augments Railpack's provider result with a
// framework classification from the checked-out source. Railpack identifies
// Node as the provider for Vite, Next.js, and similar frameworks; package.json
// supplies the extra signal required to select their existing UI icons.
func StackFromInfoPathAndWorktree(path, worktree string) (string, string) {
	kind, label := StackFromInfoPath(path)
	if kind != "node" {
		return kind, label
	}
	return refineNodeStack(worktree, kind, label)
}

// StackFromInfoJSON maps Railpack detectedProviders to the icon slugs used by
// the management UI. Railpack may report auxiliary providers (for example a
// package manager) alongside the language provider, so known language names
// take precedence over their original order.
func StackFromInfoJSON(raw []byte) (string, string) {
	var info struct {
		DetectedProviders []string `json:"detectedProviders"`
	}
	if err := json.Unmarshal(raw, &info); err != nil {
		return "unknown", "Unknown"
	}
	for _, provider := range info.DetectedProviders {
		if kind, label, ok := stackForProvider(provider); ok {
			return kind, label
		}
	}
	return "unknown", "Unknown"
}

func stackForProvider(provider string) (string, string, bool) {
	normalized := strings.ToLower(strings.TrimSpace(provider))
	switch normalized {
	case "node", "nodejs", "node.js":
		return "node", "Node.js", true
	case "python":
		return "python", "Python", true
	case "go", "golang":
		return "go", "Go", true
	case "php":
		return "php", "PHP", true
	case "java":
		return "java", "Java", true
	case "ruby":
		return "ruby", "Ruby", true
	case "deno":
		return "deno", "Deno", true
	case "rust":
		return "rust", "Rust", true
	case "elixir":
		return "elixir", "Elixir", true
	case "staticfile", "static", "html":
		return "staticfile", "Static site", true
	default:
		return "", "", false
	}
}

type packageJSON struct {
	Dependencies    map[string]json.RawMessage `json:"dependencies"`
	DevDependencies map[string]json.RawMessage `json:"devDependencies"`
}

func refineNodeStack(worktree, fallbackKind, fallbackLabel string) (string, string) {
	// The file can be a link. os.Root follows none that leads out of the code.
	code, err := os.OpenRoot(worktree)
	if err != nil {
		return fallbackKind, fallbackLabel
	}
	defer code.Close()
	raw, err := code.ReadFile("package.json")
	if err != nil {
		return fallbackKind, fallbackLabel
	}
	var pkg packageJSON
	if err := json.Unmarshal(raw, &pkg); err != nil {
		return fallbackKind, fallbackLabel
	}
	hasDependency := func(name string) bool {
		_, inDependencies := pkg.Dependencies[name]
		_, inDevDependencies := pkg.DevDependencies[name]
		return inDependencies || inDevDependencies
	}
	switch {
	case hasDependency("next"):
		return "node_next", "Node.js · Next.js"
	case hasDependency("@remix-run/react") || hasDependency("@remix-run/node") || hasDependency("remix"):
		return "node_remix", "Node.js · Remix"
	case hasDependency("nuxt") || hasDependency("@nuxt/schema"):
		return "node_nuxt", "Node.js · Nuxt"
	case hasDependency("@sveltejs/kit"):
		return "node_svelte", "Node.js · SvelteKit"
	case hasDependency("astro"):
		return "node_astro", "Node.js · Astro"
	case hasDependency("vite"):
		return "node_vite", "Node.js · Vite"
	case hasDependency("react-scripts") || hasDependency("craco"):
		return "node_cra", "Node.js · Create React App"
	default:
		return fallbackKind, fallbackLabel
	}
}

func validateRequest(request PrepareRequest) error {
	worktree := strings.TrimSpace(request.Worktree)
	artifacts := strings.TrimSpace(request.ArtifactsDir)
	if worktree == "" || artifacts == "" {
		return errors.New("railpack worktree and artifacts directory are required")
	}
	worktreeInfo, err := os.Stat(worktree)
	if err != nil {
		return fmt.Errorf("stat railpack worktree: %w", err)
	}
	if !worktreeInfo.IsDir() {
		return errors.New("railpack worktree must be a directory")
	}
	worktreeAbs, err := filepath.Abs(worktree)
	if err != nil {
		return fmt.Errorf("resolve railpack worktree: %w", err)
	}
	artifactsAbs, err := filepath.Abs(artifacts)
	if err != nil {
		return fmt.Errorf("resolve railpack artifacts directory: %w", err)
	}
	rel, err := filepath.Rel(worktreeAbs, artifactsAbs)
	if err != nil {
		return fmt.Errorf("compare railpack paths: %w", err)
	}
	if rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))) {
		return errors.New("railpack artifacts directory must be outside the worktree")
	}
	return nil
}

func classifyPrepareError(err error, output string) error {
	lower := strings.ToLower(output)
	for _, marker := range []string{"no providers found", "could not detect a provider", "unsupported project"} {
		if strings.Contains(lower, marker) {
			return fmt.Errorf("railpack prepare: %w: %v", builder.ErrUnsupported, err)
		}
	}
	return fmt.Errorf("railpack prepare: %w", err)
}

func normalizeVersion(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	if value == "" {
		return ""
	}
	if !strings.HasPrefix(value, "v") {
		value = "v" + value
	}
	return value
}

func writerOrDiscard(writer io.Writer) io.Writer {
	if writer == nil {
		return io.Discard
	}
	return writer
}
