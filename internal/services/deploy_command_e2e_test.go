//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/services"
)

// TestPreDeployCommandEndToEnd runs commands that write to the storage of the
// app, so the app itself shows which of them ran, and how often.
func TestPreDeployCommandEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	folder, err := h.store.AddAppStorage(h.ctx, h.target.Service.ID, "/data")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := docker.RemoveAppVolume(context.Background(), h.docker, "hostforge-app-"+folder.ID+"-"+h.target.Environment.ID); err != nil {
			t.Errorf("clean up volume: %v", err)
		}
	})
	// Runs before the volume goes: Docker keeps one that a container still has.
	t.Cleanup(h.removeDockerResources)
	assertNote := func(d deployed, want string) {
		t.Helper()
		eventually(t, "the note "+want, func() error {
			got, err := getPath(d.container.HostPort, "/data/note")
			if got = strings.Join(strings.Fields(got), " "); err == nil && got != want {
				err = fmt.Errorf("note = %q", got)
			}
			return err
		})
	}
	steps := func(id string) string {
		t.Helper()
		rows, err := h.store.ListDeployStepsByDeployment(h.ctx, id, 50)
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			if row.Step == "pre_deploy" {
				return row.Status + row.ErrorCode
			}
		}
		return ""
	}
	assertLog := func(d models.Deployment, want ...string) {
		t.Helper()
		text, err := os.ReadFile(d.LogsPath)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range want {
			if !strings.Contains(string(text), line) {
				t.Errorf("the log has no %q:\n%s", line, text)
			}
		}
	}

	// It gets the variables of the app, and the shell expands them.
	h.target.Service.PreDeployCommand = `echo "port-$PORT" >> /data/note && echo "tables are ready"`
	firstCommit := h.commitVersion("v1")
	first := h.deploy()
	assertNote(first, "port-8080")
	assertLog(first.deployment, "hostforge: running your command: echo", "\ntables are ready\n", "the command ended without a problem")
	if got := steps(first.deployment.ID); got != "ok" {
		t.Errorf("step = %q", got)
	}
	h.assertOnlyContainer(first)

	if _, err := services.RestartServiceEnvironment(h.ctx, h.store, h.docker, h.target.Service.ID, h.target.Environment.ID); err != nil {
		t.Fatal(err)
	}
	assertNote(first, "port-8080")

	// A command that fails stops the deploy, and the old version comes back.
	h.target.Service.PreDeployCommand = "echo half >> /data/note; echo no such table >&2; exit 7"
	h.commitVersion("v2")
	failed := h.deployExpectingFailure("pre_deploy_failed")
	assertLog(failed, "\nno such table\n", "hostforge: the command failed: it ended with exit code 7")
	if got := steps(failed.ID); got != "failedpre_deploy_failed" {
		t.Errorf("step = %q", got)
	}
	assertNote(first, "port-8080 half")
	h.assertServing(first, "v1", firstCommit)
	h.assertOnlyContainer(first)

	// A cancel ends a command that still runs.
	h.target.Service.PreDeployCommand = "echo waiting; sleep 600; echo late >> /data/note"
	id := h.queueDeploy("manual", "")
	eventually(t, "the command to start", func() error {
		deployment, err := h.store.GetServiceDeployment(h.ctx, id)
		if err != nil {
			return err
		}
		if text, err := os.ReadFile(deployment.LogsPath); err != nil || !strings.Contains(string(text), "\nwaiting\n") {
			return fmt.Errorf("log = %q, %v", text, err)
		}
		return nil
	})
	// A cleanup at this moment leaves it alone.
	before, err := h.serviceContainerIDs(h.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := services.SweepOrphanedDeployContainers(h.ctx, slog.New(slog.NewTextHandler(io.Discard, nil)), h.store, h.docker); err != nil {
		t.Fatal(err)
	}
	if after, err := h.serviceContainerIDs(h.ctx); err != nil || !slices.Equal(after, before) {
		t.Errorf("a cleanup changed the containers from %v to %v, %v", before, after, err)
	}
	if _, err := h.store.CancelDeployment(h.ctx, id); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.RequestOperationCancellation(h.ctx, id); err != nil {
		t.Fatal(err)
	}
	if got := h.waitForDeploy(id); got.Status != models.DeploymentCancelled {
		t.Errorf("status = %s", got.Status)
	}
	assertNote(first, "port-8080 half")
	h.assertOnlyContainer(first)
	if cancelled, err := h.store.GetServiceDeployment(h.ctx, id); err != nil {
		t.Error(err)
	} else {
		assertLog(cancelled, "hostforge: the command failed: it was stopped before its end")
	}

	// A rollback does not run it.
	h.target.Service.PreDeployCommand = "exit 1"
	back := h.waitForDeploy(h.queueDeploy("rollback", firstCommit))
	if back.Status != models.DeploymentSuccess || steps(back.ID) != "" {
		t.Errorf("rollback = %s %s, step %q", back.Status, back.ErrorMessage, steps(back.ID))
	}
	assertNote(deployed{back, h.containerOf(back)}, "port-8080 half")
}

// A HostForge that ends in the middle leaves the command. The next start
// removes it, and nothing else.
func TestLeftDeployCommandEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	h.commitVersion("v1")
	app := h.deploy()
	left, err := docker.RunContainer(h.ctx, h.docker, docker.RunOptions{
		ImageRef: app.deployment.ImageRef, ContainerName: "hostforge-e2e-left-command-" + h.target.Service.ID, ContainerPort: 8080, Command: "sleep 600",
		Labels: map[string]string{docker.ManagedLabel: "true", docker.ResourceTypeLabel: docker.DeployCommandType, docker.ServiceIDLabel: h.target.Service.ID},
	})
	if err != nil {
		t.Fatal(err)
	}
	if runtime, err := docker.InspectApp(h.ctx, h.docker, left); err != nil || runtime.State != docker.AppRunning {
		t.Fatalf("command = %+v, %v", runtime, err)
	}
	if err := docker.RemoveDeployCommands(h.ctx, h.docker); err != nil {
		t.Fatal(err)
	}
	h.assertOnlyContainer(app)
}
