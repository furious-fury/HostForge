package docker

import (
	"context"
	"fmt"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/containerd/errdefs"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/network"
	"github.com/moby/moby/client"
)

const appNetworkType = "app-network"

// partCapabilities are what the official images need to prepare their folder
// and then change to their own user. None of them reaches the server.
var partCapabilities = []string{"CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "NET_BIND_SERVICE", "SETGID", "SETUID"}

// PartOptions describes one container of a Docker Compose app.
type PartOptions struct {
	ImageRef, ContainerName string
	Labels                  map[string]string
	// NetworkName is the private network of the app. The other parts reach
	// this one there by its Aliases.
	NetworkName string
	Aliases     []string
	// HostPort sends the traffic of the address to ContainerPort. 0 opens
	// nothing on the server.
	HostPort, ContainerPort int

	// A nil Command or Entrypoint leaves the choice to the image.
	Command, Entrypoint []string
	Env                 []string
	WorkingDir, User    string
	Volumes             []VolumeMount
	Tmpfs               []string
	Health              *container.HealthConfig
	Restart             container.RestartPolicy
	Init, TTY, ReadOnly bool
	ShmBytes            int64
	StopSignal          string
	StopSeconds         int
	// DropCapabilities are the ones that this part gives up. "ALL" is all.
	DropCapabilities []string

	MemoryLimitBytes int64
	CPULimitMillis   int
	PidsLimit        int64
	MaxLogBytes      int64
}

// RunPart creates and starts one part. It also joins the shared network, so
// that the part reaches the databases of HostForge.
func RunPart(ctx context.Context, cli *client.Client, opts PartOptions) (string, error) {
	config := &container.Config{
		Image: opts.ImageRef, Labels: opts.Labels, Env: opts.Env, Cmd: opts.Command, Entrypoint: opts.Entrypoint,
		WorkingDir: opts.WorkingDir, User: opts.User, Tty: opts.TTY, Healthcheck: opts.Health, StopSignal: opts.StopSignal,
	}
	if opts.StopSeconds > 0 {
		config.StopTimeout = &opts.StopSeconds
	}
	host := &container.HostConfig{
		RestartPolicy: opts.Restart,
		Resources:     container.Resources{Memory: opts.MemoryLimitBytes, NanoCPUs: int64(opts.CPULimitMillis) * 1_000_000},
		LogConfig:     logLimit(opts.MaxLogBytes),
		Mounts:        volumeMounts(opts.Volumes),
		CapDrop:       []string{"ALL"},
		SecurityOpt:   []string{"no-new-privileges"},
		Init:          &opts.Init, ReadonlyRootfs: opts.ReadOnly, ShmSize: opts.ShmBytes,
	}
	if opts.PidsLimit > 0 {
		host.Resources.PidsLimit = &opts.PidsLimit
	}
	if !slices.Contains(opts.DropCapabilities, "ALL") {
		for _, name := range partCapabilities {
			if !slices.Contains(opts.DropCapabilities, name) {
				host.CapAdd = append(host.CapAdd, name)
			}
		}
	}
	if len(opts.Tmpfs) > 0 {
		host.Tmpfs = map[string]string{}
		for _, entry := range opts.Tmpfs {
			path, options, _ := strings.Cut(entry, ":")
			host.Tmpfs[path] = options
		}
	}
	if opts.HostPort > 0 {
		port, err := network.ParsePort(strconv.Itoa(opts.ContainerPort) + "/tcp")
		if err != nil {
			return "", fmt.Errorf("container port format: %w", err)
		}
		config.ExposedPorts = network.PortSet{port: struct{}{}}
		host.PortBindings = network.PortMap{port: {{HostIP: netip.MustParseAddr("127.0.0.1"), HostPort: strconv.Itoa(opts.HostPort)}}}
	}

	created, err := cli.ContainerCreate(ctx, client.ContainerCreateOptions{
		Name: opts.ContainerName, Config: config, HostConfig: host,
		NetworkingConfig: &network.NetworkingConfig{EndpointsConfig: map[string]*network.EndpointSettings{
			opts.NetworkName: {Aliases: opts.Aliases},
		}},
	})
	if err != nil {
		return "", fmt.Errorf("create container: %w", err)
	}
	err = joinSharedNetwork(ctx, cli, created.ID, nil)
	if err == nil {
		_, err = cli.ContainerStart(ctx, created.ID, client.ContainerStartOptions{})
	}
	if err != nil {
		// Nothing knows this container yet, so nothing else would remove it.
		_, _ = cli.ContainerRemove(context.WithoutCancel(ctx), created.ID, client.ContainerRemoveOptions{Force: true, RemoveVolumes: true})
		return "", fmt.Errorf("start container %s: %w", shortID(created.ID), err)
	}
	return created.ID, nil
}

// StopAndRemovePart also removes the volumes without a name. No other
// container can use those again.
func StopAndRemovePart(ctx context.Context, cli *client.Client, containerID string) error {
	if _, err := cli.ContainerStop(ctx, containerID, client.ContainerStopOptions{}); err != nil && !errdefs.IsNotFound(err) {
		return fmt.Errorf("stop container %s: %w", shortID(containerID), err)
	}
	if _, err := cli.ContainerRemove(ctx, containerID, client.ContainerRemoveOptions{Force: true, RemoveVolumes: true}); err != nil && !errdefs.IsNotFound(err) {
		return fmt.Errorf("remove container %s: %w", shortID(containerID), err)
	}
	return nil
}

// KeepRunning makes Docker start a container again whenever it ends, also after
// a restart of the server.
func KeepRunning(ctx context.Context, cli *client.Client, containerID string) error {
	if _, err := cli.ContainerUpdate(ctx, containerID, client.ContainerUpdateOptions{RestartPolicy: &container.RestartPolicy{Name: container.RestartPolicyUnlessStopped}}); err != nil {
		return fmt.Errorf("set restart policy of container %s: %w", shortID(containerID), err)
	}
	return nil
}

// PartState is what a part that waits for another one needs to know.
type PartState struct {
	AppRuntime
	// Health is "", "starting", "healthy" or "unhealthy". It is empty when the
	// container has no health check.
	Health string
	// UpFor is how long it runs since its last start.
	UpFor time.Duration
}

func InspectPart(ctx context.Context, cli *client.Client, containerID string) (PartState, error) {
	result, err := cli.ContainerInspect(ctx, containerID, client.ContainerInspectOptions{})
	if IsNotFound(err) {
		return PartState{AppRuntime: AppRuntime{State: AppMissing}}, nil
	}
	if err != nil {
		return PartState{}, err
	}
	now := time.Now()
	state := PartState{AppRuntime: inspectedRuntime(result.Container, now)}
	if current := result.Container.State; current != nil && current.Status == container.StateRunning {
		if startedAt, err := time.Parse(time.RFC3339Nano, current.StartedAt); err == nil {
			state.UpFor = now.Sub(startedAt)
		}
	}
	if current := result.Container.State; current != nil && current.Health != nil && current.Health.Status != container.NoHealthcheck {
		state.Health = string(current.Health.Status)
	}
	return state, nil
}

// PullLatest gets the newest image for a name. When that fails, an image that
// the server already has is good enough, and usedOld is the reason.
func PullLatest(ctx context.Context, cli *client.Client, imageRef string) (usedOld, err error) {
	response, err := cli.ImagePull(ctx, imageRef, client.ImagePullOptions{})
	if err == nil {
		err = response.Wait(ctx)
	}
	if err == nil {
		return nil, nil
	}
	err = fmt.Errorf("pull image %s: %w", imageRef, err)
	if ctx.Err() != nil {
		return nil, err
	}
	if _, inspectErr := cli.ImageInspect(ctx, imageRef); inspectErr != nil {
		return nil, err
	}
	return err, nil
}

// AppNetworkName is the private network of one deployment. Two versions of an
// app each have their own, so a name such as "db" is never the other version.
func AppNetworkName(deploymentID string) string { return "hostforge-app-" + deploymentID }

func CreateAppNetwork(ctx context.Context, cli *client.Client, applicationID, environmentID, deploymentID string) error {
	if _, err := cli.NetworkCreate(ctx, AppNetworkName(deploymentID), client.NetworkCreateOptions{
		Driver: "bridge",
		Labels: map[string]string{
			ManagedLabel: "true", ResourceTypeLabel: appNetworkType, DeploymentIDLabel: deploymentID,
			ApplicationIDLabel: applicationID, EnvironmentIDLabel: environmentID,
		},
	}); err != nil {
		return fmt.Errorf("create app network: %w", err)
	}
	return nil
}

// AppNetworks returns the deployments that have a private network.
func AppNetworks(ctx context.Context, cli *client.Client) ([]string, error) {
	listed, err := cli.NetworkList(ctx, client.NetworkListOptions{
		Filters: make(client.Filters).Add("label", ManagedLabel+"=true").Add("label", ResourceTypeLabel+"="+appNetworkType),
	})
	if err != nil {
		return nil, fmt.Errorf("list app networks: %w", err)
	}
	var deployments []string
	for _, item := range listed.Items {
		if id := item.Labels[DeploymentIDLabel]; id != "" && item.Name == AppNetworkName(id) {
			deployments = append(deployments, id)
		}
	}
	return deployments, nil
}

func RemoveAppNetwork(ctx context.Context, cli *client.Client, deploymentID string) error {
	if _, err := cli.NetworkRemove(ctx, AppNetworkName(deploymentID), client.NetworkRemoveOptions{}); err != nil && !errdefs.IsNotFound(err) {
		return fmt.Errorf("remove app network: %w", err)
	}
	return nil
}
