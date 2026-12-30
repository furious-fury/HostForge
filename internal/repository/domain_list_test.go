package repository

import (
	"context"
	"testing"
)

func TestListDomainsShowsEveryProjectWithNames(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	if empty, err := store.ListDomains(ctx); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("without domains: %#v err=%v", empty, err)
	}

	var broken, working ServiceDomain
	for _, name := range []string{"Shop", "blog"} {
		app, err := store.CreateApplication(ctx, name, "")
		if err != nil {
			t.Fatal(err)
		}
		environments, err := store.ListApplicationEnvironments(ctx, app.ID)
		if err != nil {
			t.Fatal(err)
		}
		service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
		if err != nil {
			t.Fatal(err)
		}
		for _, environment := range environments {
			domain, err := store.CreateServiceDomain(ctx, app.ID, environment.ID, service.ID, environment.Slug+"."+app.ID+".example.com")
			if err != nil {
				t.Fatal(err)
			}
			if name == "blog" && environment.Slug == "production" {
				broken = domain
			}
			if name == "Shop" && environment.Slug == "staging" {
				working = domain
			}
		}
	}
	if err := store.SetDomainPublishState(ctx, broken.ID, "invalid", "bad name"); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateDomainSSLStatus(ctx, working.ID, "ACTIVE"); err != nil {
		t.Fatal(err)
	}

	domains, err := store.ListDomains(ctx)
	if err != nil || len(domains) != 4 {
		t.Fatalf("want four domains: %+v err=%v", domains, err)
	}
	first, last := domains[0], domains[3]
	if first.ID != broken.ID || first.ApplicationName != "blog" || first.EnvironmentName != "Production" || first.ServiceName != "web" {
		t.Errorf("wrong names: %+v", first)
	}
	if first.ServiceID != broken.ServiceID || first.EnvironmentID != broken.EnvironmentID || first.ApplicationID != broken.ApplicationID || first.Kind != "custom" {
		t.Errorf("wrong ids: %+v", first)
	}
	if first.PublishState != "invalid" || first.PublishError != "bad name" {
		t.Errorf("wrong publish state: %+v", first)
	}
	if last.ID != working.ID || last.ApplicationName != "Shop" || last.EnvironmentName != "Staging" || last.SSLStatus != "ACTIVE" || last.URL != "https://"+working.DomainName {
		t.Errorf("wrong last domain: %+v", last)
	}
}
