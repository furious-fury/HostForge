package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/furious-fury/HostForge/internal/compose"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/models"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

// partFinished is the status of a part that did its work and ended.
const partFinished = "FINISHED"

// appPart is one container of an app that runs with Docker Compose.
type appPart struct {
	Name    string             `json:"name"`
	Public  bool               `json:"public"`
	Status  string             `json:"status"`
	Runtime *docker.AppRuntime `json:"runtime,omitempty"`
}

// addPartStates adds every part. The app is as healthy as its worst part.
func (s *server) addPartStates(ctx context.Context, current map[string]any, deploymentID string) {
	containers, err := s.store.ListDeploymentContainers(ctx, deploymentID)
	if err != nil {
		s.log.Warn("read app parts failed", "deployment_id", deploymentID, "error", err)
		return
	}
	parts := make([]appPart, 0, len(containers))
	worst := -1
	for _, container := range containers {
		part := appPart{Name: container.Part, Public: container.HostPort > 0, Status: container.Status, Runtime: s.appRuntime(ctx, container.DockerContainerID)}
		parts = append(parts, part)
		if part.Runtime != nil && (worst < 0 || partTrouble(part.Runtime.State) > partTrouble(parts[worst].Runtime.State)) {
			worst = len(parts) - 1
		}
	}
	current["parts"] = parts
	if worst >= 0 {
		current["runtime"] = *parts[worst].Runtime
		if partTrouble(parts[worst].Runtime.State) > partTrouble(docker.AppRunning) {
			current["part_down"] = parts[worst].Name
		}
	}
}

func partTrouble(state docker.AppState) int {
	return slices.Index([]docker.AppState{docker.AppFinished, docker.AppRunning, docker.AppStopped, docker.AppCrashing, docker.AppMissing}, state)
}

// appRuntime is nil when Docker does not answer.
func (s *server) appRuntime(ctx context.Context, containerID string) *docker.AppRuntime {
	if s.dockerClient == nil {
		return nil
	}
	runtime, err := docker.InspectApp(ctx, s.dockerClient, containerID)
	if err != nil {
		s.log.Warn("inspect app container failed", "container_id", containerID, "error", err)
		return nil
	}
	return &runtime
}

// logContainers returns the containers whose log to show. An empty part means
// the whole app.
func (s *server) logContainers(ctx context.Context, deploymentID, part string) ([]models.Container, error) {
	containers, err := s.store.ListDeploymentContainers(ctx, deploymentID)
	if err == nil && part != "" {
		containers = slices.DeleteFunc(containers, func(container models.Container) bool { return container.Part != part })
	}
	if err == nil && len(containers) == 0 {
		err = sql.ErrNoRows
	}
	return containers, err
}

const (
	appLogTail = "200"
	// partLogRetry is how long the log of a part waits after the part ended,
	// before it looks if Docker started the part again.
	partLogRetry = 2 * time.Second
)

// streamAppLog follows the log of an app. With more than one container, every
// line starts with the name of its part.
func (s *server) streamAppLog(ctx context.Context, containers []models.Container, out io.Writer) error {
	follow := func(ctx context.Context, container models.Container, since string, out io.Writer) error {
		options := docker.LogStreamOptions{Follow: true, Tail: appLogTail, ShowStdout: true, ShowStderr: true}
		if since != "" {
			options.Tail, options.Since = "all", since
		}
		return docker.StreamContainerLogs(ctx, s.dockerClient, container.DockerContainerID, options, out)
	}
	if len(containers) == 1 {
		return follow(ctx, containers[0], "", out)
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	width := 0
	for _, container := range containers {
		width = max(width, len(container.Part))
	}
	var group sync.WaitGroup
	failed := make(chan error, len(containers))
	for _, container := range containers {
		group.Go(func() {
			lines := &prefixWriter{prefix: fmt.Sprintf("%-*s | ", width, container.Part), out: out}
			for since := ""; ctx.Err() == nil; {
				err := follow(ctx, container, since, lines)
				if flushErr := lines.Flush(); flushErr != nil {
					// Nobody reads any more.
					failed <- flushErr
					cancel()
					return
				}
				if docker.IsNotFound(err) || container.Status == partFinished {
					return
				}
				if err != nil {
					failed <- err
					cancel()
					return
				}
				now := time.Now()
				since = fmt.Sprintf("%d.%09d", now.Unix(), now.Nanosecond())
				select {
				case <-ctx.Done():
				case <-time.After(partLogRetry):
				}
			}
		})
	}
	group.Wait()
	close(failed)
	return <-failed
}

// maxLogLine is how much of a line without an end waits for the rest.
const maxLogLine = 16 << 10

// prefixWriter writes whole lines, so the lines of two parts never mix.
type prefixWriter struct {
	prefix string
	out    io.Writer
	rest   []byte
}

func (w *prefixWriter) Write(p []byte) (int, error) {
	w.rest = append(w.rest, p...)
	end := bytes.LastIndexByte(w.rest, '\n') + 1
	if end == 0 && len(w.rest) < maxLogLine {
		return len(p), nil
	}
	if end == 0 {
		return len(p), w.Flush()
	}
	lines := w.rest[:end]
	var text strings.Builder
	for line := range bytes.Lines(lines) {
		text.WriteString(w.prefix)
		text.Write(line)
	}
	w.rest = append([]byte(nil), w.rest[end:]...)
	_, err := io.WriteString(w.out, text.String())
	return len(p), err
}

// Flush writes a last line that has no end.
func (w *prefixWriter) Flush() error {
	if len(w.rest) == 0 {
		return nil
	}
	line := w.prefix + string(w.rest) + "\n"
	w.rest = nil
	_, err := io.WriteString(w.out, line)
	return err
}

// composePreview says what HostForge would run, before anything runs.
type composePreview struct {
	// File is empty when the folder has no Compose file.
	File       string               `json:"file"`
	Parts      []composePreviewPart `json:"parts"`
	PublicPart string               `json:"public_part"`
	// Needs are the variables that the file uses and that have no value in it.
	Needs    []string         `json:"needs"`
	Problems compose.Problems `json:"problems"`
}

type composePreviewPart struct {
	Name string `json:"name"`
	// Image is empty for a part that comes from the code.
	Image string `json:"image"`
	// Keeps are the folders that stay after a deploy.
	Keeps []string `json:"keeps"`
	Ports []int    `json:"ports"`
	// Ends is set for a part that does its work and stops, such as a migration.
	Ends bool `json:"ends"`
}

func (s *server) handleRepositoryCompose(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	query := r.URL.Query()
	branch, folder := strings.TrimSpace(query.Get("branch")), query.Get("root_directory")
	installationID, _ := strconv.ParseInt(query.Get("installation_id"), 10, 64)
	if branch == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "missing_branch"})
		return
	}
	if _, err := platformservices.ResolveServiceBuildDirectory("/repository", folder); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_root_directory"})
		return
	}
	file, err := platformservices.ComposeFilePath(query.Get("compose_file"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_compose_file"})
		return
	}
	owner, repo, ok := githubRepository(w, query.Get("repo_url"))
	if !ok || !s.validateGitHubInstallation(w, r, installationID) {
		return
	}
	github, ok := s.githubRepositoryAPI(w, r)
	if !ok {
		return
	}
	preview, err := previewCompose(r.Context(), folder, file, func(name string) ([]byte, error) {
		return github.ReadFile(r.Context(), installationID, owner, repo, branch, name)
	})
	if err != nil {
		s.requestLog(r).Error("read compose file failed", "installation_id", installationID, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "compose_file_read_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"compose": preview})
}

func previewCompose(ctx context.Context, folder, file string, readFile func(string) ([]byte, error)) (composePreview, error) {
	preview := composePreview{Parts: []composePreviewPart{}, Needs: []string{}, Problems: compose.Problems{}}
	name, content, err := platformservices.FindComposeFile(readFile, folder, file)
	if errors.Is(err, platformservices.ErrNoComposeFile) {
		return preview, nil
	}
	if err != nil {
		return preview, err
	}
	preview.File = name
	app, err := compose.Load(ctx, name, content, compose.Options{ReadFile: readFile, Preview: true})
	if problems := (compose.Problems{}); errors.As(err, &problems) {
		preview.Problems = problems
		return preview, nil
	}
	if err != nil {
		return preview, err
	}
	preview.PublicPart, _ = app.Suggest()
	preview.Needs = append(preview.Needs, app.Needs...)
	for _, part := range app.Parts {
		item := composePreviewPart{Name: part.Name, Keeps: []string{}, Ports: append([]int{}, part.Ports...), Ends: part.Awaited || part.Restart == "no"}
		if part.Build == nil {
			item.Image = part.Image
		}
		keeps := map[string]bool{}
		for _, mount := range part.Mounts {
			if mount.Volume != "" {
				keeps[mount.Path] = true
			}
		}
		item.Keeps = append(item.Keeps, slices.Sorted(maps.Keys(keeps))...)
		preview.Parts = append(preview.Parts, item)
	}
	return preview, nil
}
