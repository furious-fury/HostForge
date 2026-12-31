package docker

import (
	"archive/tar"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/containerd/errdefs"
	"github.com/moby/moby/api/pkg/stdcopy"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/client"
)

const (
	appFilesType = "app-files"
	// appFilesImage has only an empty /tmp. The program comes from the server.
	// The name does not start with hostforge/, which is for images of apps.
	appFilesImage = "hostforge-app-files:1"
	appFilesPath  = "/hostforge"
)

// AppFilesJob runs the HostForge program on the volumes of an app. Only a
// container can read them: they belong to Docker, not to HostForge.
type AppFilesJob struct {
	// Name is the same for all jobs of an app, so a new job removes one that
	// HostForge did not see to its end.
	Name string
	// Program is the HostForge program on the server.
	Program string
	Args    []string
	Volumes []VolumeMount
	Labels  map[string]string
	// In is optional.
	In  io.Reader
	Out io.Writer
}

// RunAppFilesJob returns what the program wrote to its error output when it
// fails.
func RunAppFilesJob(ctx context.Context, cli *client.Client, job AppFilesJob) error {
	if err := ensureAppFilesImage(ctx, cli); err != nil {
		return err
	}
	if _, err := cli.ContainerRemove(ctx, job.Name, client.ContainerRemoveOptions{Force: true}); err != nil && !errdefs.IsNotFound(err) {
		return fmt.Errorf("remove an old file job: %w", err)
	}
	labels := map[string]string{ManagedLabel: "true", ResourceTypeLabel: appFilesType}
	for key, value := range job.Labels {
		labels[key] = value
	}
	mounts := append(volumeMounts(job.Volumes), mount.Mount{Type: mount.TypeBind, Source: job.Program, Target: appFilesPath, ReadOnly: true})
	created, err := cli.ContainerCreate(ctx, client.ContainerCreateOptions{
		Name: job.Name,
		Config: &container.Config{
			Image: appFilesImage, Entrypoint: []string{appFilesPath}, Cmd: job.Args, User: "0:0", Labels: labels,
			AttachStdin: job.In != nil, OpenStdin: job.In != nil, StdinOnce: job.In != nil, AttachStdout: true, AttachStderr: true,
		},
		HostConfig: &container.HostConfig{
			NetworkMode: "none",
			CapDrop:     []string{"ALL"},
			// The files belong to the user of the app, and must keep that owner.
			CapAdd:      []string{"CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID"},
			SecurityOpt: []string{"no-new-privileges"},
			Mounts:      mounts,
			// The output is the files. A log would keep a second copy of them.
			LogConfig: container.LogConfig{Type: "none"},
		},
	})
	if err != nil {
		return fmt.Errorf("create a file job: %w", err)
	}
	defer func() {
		_, _ = cli.ContainerRemove(context.WithoutCancel(ctx), created.ID, client.ContainerRemoveOptions{Force: true})
	}()
	attached, err := cli.ContainerAttach(ctx, created.ID, client.ContainerAttachOptions{Stream: true, Stdin: job.In != nil, Stdout: true, Stderr: true})
	if err != nil {
		return fmt.Errorf("attach to a file job: %w", err)
	}
	defer attached.Close()
	wait := cli.ContainerWait(ctx, created.ID, client.ContainerWaitOptions{Condition: container.WaitConditionNextExit})
	if _, err := cli.ContainerStart(ctx, created.ID, client.ContainerStartOptions{}); err != nil {
		return fmt.Errorf("start a file job: %w", err)
	}
	source := &sourceReader{reader: job.In}
	inputDone := make(chan error, 1)
	go func() {
		if job.In == nil {
			inputDone <- nil
			return
		}
		_, err := io.Copy(attached.Conn, source)
		if err == nil {
			err = attached.CloseWrite()
		}
		inputDone <- err
		if source.err != nil {
			// The rest does not come, so nobody needs to wait for the job. When
			// the job itself ended, its error output is still on the way.
			attached.Close()
		}
	}()
	out := job.Out
	if out == nil {
		out = io.Discard
	}
	var problem bytes.Buffer
	if _, err := stdcopy.StdCopy(out, &problem, attached.Reader); err != nil {
		attached.Close()
		// When the input broke, the output only says that the connection closed.
		if inputErr := <-inputDone; inputErr != nil {
			err = inputErr
		}
		return fmt.Errorf("copy files: %w", err)
	}
	select {
	case err := <-wait.Error:
		return fmt.Errorf("wait for a file job: %w", err)
	case result := <-wait.Result:
		if result.StatusCode != 0 {
			return fmt.Errorf("copy files: %s", lastLine(problem.String(), result.StatusCode))
		}
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := <-inputDone; err != nil {
		return fmt.Errorf("copy files: %w", err)
	}
	return nil
}

// sourceReader remembers why its reader stopped.
type sourceReader struct {
	reader io.Reader
	err    error
}

func (r *sourceReader) Read(value []byte) (int, error) {
	n, err := r.reader.Read(value)
	if err != nil && !errors.Is(err, io.EOF) {
		r.err = err
	}
	return n, err
}

func lastLine(output string, status int64) string {
	lines := strings.Split(strings.TrimSpace(output), "\n")
	if last := strings.TrimSpace(lines[len(lines)-1]); last != "" {
		return last
	}
	return fmt.Sprintf("the job ended with code %d", status)
}

func ensureAppFilesImage(ctx context.Context, cli *client.Client) error {
	_, err := cli.ImageInspect(ctx, appFilesImage)
	if err == nil {
		return nil
	}
	if !errdefs.IsNotFound(err) {
		return fmt.Errorf("inspect the image for file jobs: %w", err)
	}
	var root bytes.Buffer
	archive := tar.NewWriter(&root)
	if err := errors.Join(archive.WriteHeader(&tar.Header{Typeflag: tar.TypeDir, Name: "tmp/", Mode: 0o1777}), archive.Close()); err != nil {
		return err
	}
	imported, err := cli.ImageImport(ctx, client.ImageImportSource{Source: &root, SourceName: "-"}, appFilesImage, client.ImageImportOptions{})
	if err != nil {
		return fmt.Errorf("make the image for file jobs: %w", err)
	}
	defer imported.Close()
	if _, err := io.Copy(io.Discard, imported); err != nil {
		return fmt.Errorf("make the image for file jobs: %w", err)
	}
	return nil
}
