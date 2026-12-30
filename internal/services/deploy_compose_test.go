package services

import (
	"context"
	"errors"
	"testing"
	"testing/fstest"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
)

func TestImageOfAPartBelongsToItsDeployment(t *testing.T) {
	const image = "hostforge/0123456789abcdef:20261230t101112-aabbccdd"
	for _, tag := range []string{image, partImageRef(image, "web"), partImageRef(image, "my.web_1")} {
		if got := deployImageOf(tag); got != image {
			t.Errorf("deployImageOf(%q) = %q", tag, got)
		}
	}
}

func TestFindComposeFile(t *testing.T) {
	files := fstest.MapFS{
		"docker-compose.yml":  {Data: []byte("old")},
		"compose.yaml":        {Data: []byte("new")},
		"apps/shop/other.yml": {Data: []byte("x")},
	}
	if name, content, err := FindComposeFile(files.ReadFile, "", ""); err != nil || name != "compose.yaml" || string(content) != "new" {
		t.Errorf("found %s %q, %v", name, content, err)
	}
	if name, _, err := FindComposeFile(files.ReadFile, "apps/shop", "other.yml"); err != nil || name != "apps/shop/other.yml" {
		t.Errorf("found %s, %v", name, err)
	}
	// A chosen file that is not there is never replaced by another one.
	if _, _, err := FindComposeFile(files.ReadFile, "", "prod.yml"); !errors.Is(err, ErrNoComposeFile) {
		t.Errorf("error = %v", err)
	}
	if _, _, err := FindComposeFile(files.ReadFile, "apps/shop", ""); !errors.Is(err, ErrNoComposeFile) {
		t.Errorf("error = %v", err)
	}
}

// An app has a problem when one part is down, and the message names the part.
// A part that did its work is not a problem.
func TestWatchLooksAtEveryPart(t *testing.T) {
	test := newWatchTest(t)
	target, err := test.watch.store.ListActiveServiceMetricTargets(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"worker", "migrate"} {
		if _, err := test.watch.store.AttachContainer(t.Context(), repository.AttachContainerInput{DeploymentID: target[0].DeploymentID, DockerContainerID: part, Part: part}); err != nil {
			t.Fatal(err)
		}
	}
	worker := docker.AppRuntime{State: docker.AppCrashing, ExitCode: 2}
	test.watch.inspect = func(_ context.Context, id string) (docker.AppRuntime, error) {
		switch id {
		case "worker":
			return worker, nil
		case "migrate":
			return docker.AppRuntime{State: docker.AppFinished}, nil
		}
		return docker.AppRuntime{State: docker.AppRunning}, nil
	}
	test.pass(5 * time.Minute)
	worker = docker.AppRuntime{State: docker.AppRunning}
	test.pass(5 * time.Minute)
	test.wantEvents(AppHealthEvent, "failed: App keeps crashing This is about the part worker. It ended with exit code 2.", againEvent)

	parts, err := test.watch.store.ListDeploymentContainers(t.Context(), target[0].DeploymentID)
	if err != nil {
		t.Fatal(err)
	}
	if len(parts) != 3 || parts[2].Part != "migrate" || parts[2].Status != "FINISHED" || parts[1].Status != "RUNNING" {
		t.Errorf("parts = %+v", parts)
	}
}
