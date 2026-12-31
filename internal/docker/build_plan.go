package docker

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/containerd/errdefs"
	"github.com/moby/moby/api/pkg/stdcopy"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/client"
)

const (
	// BuildPlanSource is where the container sees the code of the app.
	BuildPlanSource = "/app"
	// BuildPlanOut is the only folder of the server that the container writes to.
	BuildPlanOut = "/out"

	buildPlanType = "build-plan"
	// The name does not start with hostforge/, which is for images of apps.
	buildPlanRepository = "hostforge-railpack"

	buildPlanMemory  = 1 << 30
	buildPlanPids    = 512
	buildPlanTimeout = 10 * time.Minute
)

// Railpack downloads the program mise, about 200 MB, before its first plan.
// This runs it once on a project of HostForge and keeps mise in the image.
const prepareBuildPlanImage = `set -e
mkdir -p /tmp/app /mise
echo '{"scripts":{"start":"true"}}' > /tmp/app/package.json
/railpack prepare /tmp/app --plan-out /tmp/plan.json --info-out /tmp/info.json
mv /tmp/railpack/mise/mise-* /mise/
rm -rf /tmp/app /tmp/railpack /tmp/plan.json /tmp/info.json`

// Each plan gets an empty /tmp, where Railpack expects mise.
const runBuildPlan = `set -e
mkdir -p /tmp/railpack/mise
ln -s /mise/mise-* /tmp/railpack/mise/
exec /railpack "$@"`

// BuildPlanJob is one run of Railpack on the code of an app.
type BuildPlanJob struct {
	// Image is the Railpack image, pinned by its digest.
	Image     string
	SourceDir string
	OutDir    string
	// Args are for Railpack, with the paths of the container.
	Args   []string
	Output io.Writer
}

// RunBuildPlan runs Railpack in a container of its own. Railpack starts tools
// that read files of the repository, so nothing of the server is in reach: no
// Docker, no secrets, no rights, and only the folder for the result to write to.
// The caller must not trust the files in that folder.
func RunBuildPlan(ctx context.Context, cli *client.Client, job BuildPlanJob) error {
	image, err := ensureBuildPlanImage(ctx, cli, job.Image, job.Output)
	if err != nil {
		return err
	}
	pids := int64(buildPlanPids)
	id, err := runBuildPlanContainer(ctx, cli, &container.Config{
		Image: image, Entrypoint: []string{"/bin/sh", "-c", runBuildPlan, "railpack"}, Cmd: job.Args,
		// The result belongs to HostForge, so that it can read and delete it.
		User: fmt.Sprintf("%d:%d", os.Getuid(), os.Getgid()),
		Env:  []string{"HOME=/tmp"},
	}, &container.HostConfig{
		ReadonlyRootfs: true,
		Tmpfs:          map[string]string{"/tmp": "rw,exec,nosuid,nodev,size=512m,mode=1777"},
		Resources:      container.Resources{Memory: buildPlanMemory, MemorySwap: buildPlanMemory, PidsLimit: &pids},
		Mounts: []mount.Mount{
			{Type: mount.TypeBind, Source: job.SourceDir, Target: BuildPlanSource, ReadOnly: true},
			{Type: mount.TypeBind, Source: job.OutDir, Target: BuildPlanOut},
		},
	}, job.Output)
	removeBuildPlan(ctx, cli, id)
	return err
}

// RemoveBuildPlans removes the runs that HostForge did not see to their end.
// No deploy may run at that time.
func RemoveBuildPlans(ctx context.Context, cli *client.Client) error {
	return removeCommands(ctx, cli, ResourceTypeLabel+"="+buildPlanType)
}

func removeBuildPlan(ctx context.Context, cli *client.Client, id string) {
	if id != "" {
		_, _ = cli.ContainerRemove(context.WithoutCancel(ctx), id, client.ContainerRemoveOptions{Force: true})
	}
}

// buildPlanImageMu lets two first deploys make the image only once.
var buildPlanImageMu sync.Mutex

func buildPlanImage(railpackImage string) (string, error) {
	_, digest, found := strings.Cut(railpackImage, "@sha256:")
	if !found || len(digest) < 12 {
		return "", fmt.Errorf("the Railpack image %q has no digest", railpackImage)
	}
	return buildPlanRepository + ":" + digest[:12], nil
}

func ensureBuildPlanImage(ctx context.Context, cli *client.Client, railpackImage string, out io.Writer) (string, error) {
	name, err := buildPlanImage(railpackImage)
	if err != nil {
		return "", err
	}
	buildPlanImageMu.Lock()
	defer buildPlanImageMu.Unlock()
	_, err = cli.ImageInspect(ctx, name)
	if err == nil {
		return name, nil
	}
	if !errdefs.IsNotFound(err) {
		return "", fmt.Errorf("inspect the Railpack image: %w", err)
	}
	_, _ = io.WriteString(out, "Getting Railpack ready. This happens once after an install or an update.\n")
	if err := PullImage(ctx, cli, railpackImage); err != nil {
		return "", err
	}
	var output bytes.Buffer
	id, err := runBuildPlanContainer(ctx, cli, &container.Config{
		Image: railpackImage, Entrypoint: []string{"/bin/sh", "-c", prepareBuildPlanImage},
	}, &container.HostConfig{}, &output)
	defer removeBuildPlan(ctx, cli, id)
	if err != nil {
		return "", fmt.Errorf("get Railpack ready: %w: %s", err, strings.TrimSpace(output.String()))
	}
	if _, err := cli.ContainerCommit(ctx, id, client.ContainerCommitOptions{Reference: name}); err != nil {
		return "", fmt.Errorf("save the Railpack image: %w", err)
	}
	removeOldBuildPlanImages(ctx, cli, name)
	return name, nil
}

func removeOldBuildPlanImages(ctx context.Context, cli *client.Client, current string) {
	images, err := ListImagesByRepoPrefix(ctx, cli, buildPlanRepository+":")
	if err != nil {
		return
	}
	for _, image := range images {
		for _, tag := range image.RepoTags {
			if tag != current {
				_, _ = cli.ImageRemove(ctx, tag, client.ImageRemoveOptions{PruneChildren: true})
			}
		}
	}
}

// runBuildPlanContainer waits for the end of the container and leaves it for
// the caller to remove.
func runBuildPlanContainer(ctx context.Context, cli *client.Client, config *container.Config, host *container.HostConfig, out io.Writer) (id string, err error) {
	ctx, cancel := context.WithTimeout(ctx, buildPlanTimeout)
	defer cancel()
	config.Labels = map[string]string{ManagedLabel: "true", ResourceTypeLabel: buildPlanType}
	config.AttachStdout, config.AttachStderr = true, true
	host.CapDrop = []string{"ALL"}
	host.SecurityOpt = []string{"no-new-privileges"}
	host.LogConfig = container.LogConfig{Type: "none"}
	created, err := cli.ContainerCreate(ctx, client.ContainerCreateOptions{Config: config, HostConfig: host})
	if err != nil {
		return "", fmt.Errorf("create the Railpack container: %w", err)
	}
	attached, err := cli.ContainerAttach(ctx, created.ID, client.ContainerAttachOptions{Stream: true, Stdout: true, Stderr: true})
	if err != nil {
		return created.ID, fmt.Errorf("attach to the Railpack container: %w", err)
	}
	defer attached.Close()
	// Only a closed connection ends the read below.
	defer context.AfterFunc(ctx, attached.Close)()
	wait := cli.ContainerWait(ctx, created.ID, client.ContainerWaitOptions{Condition: container.WaitConditionNextExit})
	if _, err := cli.ContainerStart(ctx, created.ID, client.ContainerStartOptions{}); err != nil {
		return created.ID, fmt.Errorf("start the Railpack container: %w", err)
	}
	if _, err := stdcopy.StdCopy(out, out, attached.Reader); err != nil {
		return created.ID, errors.Join(ctx.Err(), fmt.Errorf("read the output of Railpack: %w", err))
	}
	select {
	case err := <-wait.Error:
		return created.ID, fmt.Errorf("wait for Railpack: %w", err)
	case result := <-wait.Result:
		if result.StatusCode != 0 {
			return created.ID, fmt.Errorf("railpack ended with code %d", result.StatusCode)
		}
	}
	return created.ID, nil
}
