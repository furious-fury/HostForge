package docker

import (
	"context"
	"errors"
	"fmt"
	"io"

	"github.com/moby/moby/client"
)

const (
	// DeployCommandType labels the container of a command that runs before a
	// deploy goes live. It is not a version of the app.
	DeployCommandType = "deploy-command"
	// ScheduledJobType labels the container of a job that an app runs at fixed
	// times.
	ScheduledJobType = "scheduled-job"
)

// RunCommand runs opts.Command to its end, sends its output to out and removes
// its container. The state says how it ended.
func RunCommand(ctx context.Context, cli *client.Client, opts RunOptions, out io.Writer) (state AppRuntime, err error) {
	containerID, err := RunContainer(ctx, cli, opts)
	if err != nil {
		return AppRuntime{}, err
	}
	defer func() {
		// It can still run, and it can write to the files of the app.
		if removeErr := StopAndRemove(context.WithoutCancel(ctx), cli, containerID); removeErr != nil {
			err = errors.Join(err, removeErr)
		}
	}()
	// Docker closes the output when the command ends.
	if err := StreamContainerLogs(ctx, cli, containerID, LogStreamOptions{Follow: true, Tail: "all"}, out); err != nil {
		return AppRuntime{}, err
	}
	wait := cli.ContainerWait(ctx, containerID, client.ContainerWaitOptions{})
	select {
	case err := <-wait.Error:
		return AppRuntime{}, fmt.Errorf("wait for the command: %w", err)
	case <-wait.Result:
	}
	return InspectApp(ctx, cli, containerID)
}

// RemoveDeployCommands removes the commands that HostForge did not see to
// their end. No deploy may run at that time.
func RemoveDeployCommands(ctx context.Context, cli *client.Client) error {
	return removeCommands(ctx, cli, ResourceTypeLabel+"="+DeployCommandType)
}

// RemoveScheduledJobs stops and removes the jobs of one app, or of all apps
// when serviceID is empty.
func RemoveScheduledJobs(ctx context.Context, cli *client.Client, serviceID string) error {
	labels := []string{ResourceTypeLabel + "=" + ScheduledJobType}
	if serviceID != "" {
		labels = append(labels, ServiceIDLabel+"="+serviceID)
	}
	return removeCommands(ctx, cli, labels...)
}

func removeCommands(ctx context.Context, cli *client.Client, labels ...string) error {
	listed, err := cli.ContainerList(ctx, client.ContainerListOptions{
		All: true, Filters: make(client.Filters).Add("label", append(labels, ManagedLabel+"=true")...),
	})
	if err != nil {
		return fmt.Errorf("list commands: %w", err)
	}
	var failures []error
	for _, item := range listed.Items {
		failures = append(failures, StopAndRemove(ctx, cli, item.ID))
	}
	return errors.Join(failures...)
}
