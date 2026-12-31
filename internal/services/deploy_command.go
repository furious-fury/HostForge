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
	_, err = runAppCommand(ctx, dockerClient, options, preDeployTimeout, out)
	return err
}

var errCommandTimeout = errors.New("it took too long")

// runAppCommand runs a command of the operator to its end. An error says why it
// did not end well.
func runAppCommand(ctx context.Context, dockerClient *mobyclient.Client, options docker.RunOptions, timeout time.Duration, out io.Writer) (docker.AppRuntime, error) {
	_, _ = fmt.Fprintf(out, "hostforge: running your command: %s\n", options.Command)
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	state, err := docker.RunCommand(ctx, dockerClient, options, out)
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return state, fmt.Errorf("%w: the limit is %d min", errCommandTimeout, int(timeout.Minutes()))
	case ctx.Err() != nil:
		return state, errors.New("it was stopped before its end")
	case err != nil:
		return state, err
	case state.OutOfMemory:
		return state, errors.New("it ran out of memory")
	case state.ExitCode != 0:
		return state, fmt.Errorf("it ended with exit code %d", state.ExitCode)
	}
	_, _ = fmt.Fprint(out, "\nhostforge: the command ended without a problem\n")
	return state, nil
}
