package services

import (
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
)

// The deployment keeps the command it runs, so a later change of the settings
// does not change what its page says.
func TestDeploymentKeepsItsCommand(t *testing.T) {
	ctx := t.Context()
	cfg, store, target := buildTestDeployTarget(t, "command")
	target.Service.PreDeployCommand = "npx prisma migrate deploy"
	for _, test := range []struct{ trigger, runtime, want string }{
		{"manual", "auto", "npx prisma migrate deploy"},
		{"webhook", "bun", "npx prisma migrate deploy"},
		{"redeploy", "auto", "npx prisma migrate deploy"},
		{"rollback", "auto", ""},
		{"manual", ComposeRuntime, ""},
	} {
		target.Service.DeployRuntime = test.runtime
		job, err := PrepareServiceDeploy(ctx, cfg, store, target, test.trigger, "operator", "", "")
		if err != nil {
			t.Fatal(err)
		}
		saved, err := store.GetServiceDeployment(ctx, job.Deployment.ID)
		if err != nil || saved.PreDeployCommand != test.want {
			t.Errorf("%s %s: command = %q, %v", test.trigger, test.runtime, saved.PreDeployCommand, err)
		}
		listed, _, err := store.ListServiceDeploymentsFiltered(ctx, repository.ServiceDeploymentFilter{ServiceID: target.Service.ID})
		if err != nil || len(listed) == 0 {
			t.Fatalf("list = %d, %v", len(listed), err)
		}
	}
}
