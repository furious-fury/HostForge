package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

// A stuck command would block the next deploys of the app.
const preDeployTimeout = 10 * time.Minute

// runPreDeployCommand runs the command of the operator in the new version, with
// the same variables, networks, files and limits as the app.
func runPreDeployCommand(ctx context.Context, cfg *config.Config, store *repository.Store, dockerClient *mobyclient.Client, job DeployJob, env []string, volumes []docker.VolumeMount, out io.Writer) error {
	options, err := applicationContainerOptions(ctx, cfg, store, job, env, volumes)
	if err != nil {
		return err
	}
	options.ContainerName += "-command"
	options.Labels[docker.ResourceTypeLabel] = docker.DeployCommandType
	options.Command = job.Deployment.PreDeployCommand
	_, _ = fmt.Fprintf(out, "hostforge: running your command: %s\n", options.Command)

	ctx, cancel := context.WithTimeout(ctx, preDeployTimeout)
	defer cancel()
	state, err := docker.RunCommand(ctx, dockerClient, options, out)
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return fmt.Errorf("it did not end in %d minutes", int(preDeployTimeout.Minutes()))
	case ctx.Err() != nil:
		return errors.New("it was stopped before its end")
	case err != nil:
		return err
	case state.OutOfMemory:
		return errors.New("it ran out of memory")
	case state.ExitCode != 0:
		return fmt.Errorf("it ended with exit code %d", state.ExitCode)
	}
	_, _ = fmt.Fprint(out, "\nhostforge: the command ended without a problem\n")
	return nil
}
