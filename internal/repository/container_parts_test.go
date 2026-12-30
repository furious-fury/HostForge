package repository

import (
	"testing"

	"github.com/furious-fury/HostForge/internal/models"
)

// The part with the address stands for the app: domains go to it, and the
// others stay until nobody visits it any more.
func TestPartsOfAnApp(t *testing.T) {
	store := newTestStore(t)
	ctx := t.Context()
	project, err := store.CreateApplication(ctx, "Parts", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: project.ID, Name: "shop", RepoURL: "https://github.com/acme/shop.git", DeployRuntime: "compose", PublicPart: "web", ComposeFile: "ops/shop.yml"})
	if err != nil || service.PublicPart != "web" || service.ComposeFile != "ops/shop.yml" {
		t.Fatalf("service = %+v, %v", service, err)
	}
	serviceID, environmentID := service.ID, environments[0].ID
	deployment := func(name string) models.Deployment {
		item, err := store.CreateServiceDeployment(ctx, CreateServiceDeploymentInput{ServiceID: serviceID, EnvironmentID: environmentID, ImageRef: "hostforge/app:" + name})
		if err != nil {
			t.Fatal(err)
		}
		return item
	}
	old, current := deployment("old"), deployment("current")
	// The part with the address is not the last one that started.
	for i, item := range []models.Deployment{old, current} {
		for _, part := range []AttachContainerInput{{Part: "db"}, {Part: "web", HostPort: 20001 + i, InternalPort: 3000}, {Part: "worker"}} {
			part.DeploymentID, part.DockerContainerID = item.ID, item.ID+part.Part
			if _, err := store.AttachContainer(ctx, part); err != nil {
				t.Fatal(err)
			}
		}
		if err := store.UpdateDeploymentStatus(ctx, item.ID, models.DeploymentSuccess, ""); err != nil {
			t.Fatal(err)
		}
		if err := store.ActivateServiceDeployment(ctx, serviceID, environmentID, item.ID); err != nil {
			t.Fatal(err)
		}
	}

	public, err := store.GetContainerByDeploymentID(ctx, current.ID)
	if err != nil || public.Part != "web" || public.HostPort != 20002 {
		t.Errorf("public part = %+v, %v", public, err)
	}
	superseded, err := store.ListSupersededDeployContainers(ctx)
	if err != nil || len(superseded) != 3 {
		t.Fatalf("superseded = %+v, %v", superseded, err)
	}
	for _, part := range superseded {
		if part.DeploymentID != old.ID || part.HostPort != 20001 {
			t.Errorf("%s waits for port %d, want 20001", part.Part, part.HostPort)
		}
		if err := store.UpdateContainerStatus(ctx, part.ContainerRowID, "REMOVED"); err != nil {
			t.Fatal(err)
		}
	}
	for id, want := range map[string]bool{old.ID: false, current.ID: true, deployment("next").ID: true, "unknown": false} {
		if got, err := store.DeploymentHasContainers(ctx, id); err != nil || got != want {
			t.Errorf("DeploymentHasContainers(%s) = %t, %v, want %t", id, got, err, want)
		}
	}
	targets, err := store.ListActiveServiceMetricTargets(ctx)
	if err != nil || len(targets) != 3 || targets[0].Part != "db" {
		t.Errorf("targets = %+v, %v", targets, err)
	}

	if _, _, err := store.EnsurePlatformServiceDomain(ctx, "example.com", project.ID, environmentID, serviceID); err != nil {
		t.Fatal(err)
	}
	routes, err := store.ListDomainRoutes(ctx)
	if err != nil || len(routes) != 1 || routes[0].HostPort != 20002 {
		t.Errorf("routes = %+v, %v", routes, err)
	}
}
