package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestEventsRejectUnknownFilters(t *testing.T) {
	s := newAPITestServer(t)
	for path, code := range map[string]string{"/api/events?group=other": "invalid_group", "/api/events?result=maybe": "invalid_result"} {
		recorder := httptest.NewRecorder()
		s.handlePlatformEvents(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		assertAPIError(t, recorder, http.StatusBadRequest, code)
	}
}

func TestDeletedVariableEventHasItsName(t *testing.T) {
	s := newAPITestServer(t)
	ctx := context.Background()
	application, err := s.store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := s.store.ListApplicationEnvironments(ctx, application.ID)
	if err != nil {
		t.Fatal(err)
	}
	variable, err := s.store.UpsertEnvironmentVariable(ctx, application.ID, environments[0].ID, "", "API_KEY", []byte("sealed"), "x9f2")
	if err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	s.handleEnvironmentVariables(recorder, httptest.NewRequest(http.MethodDelete, "/", nil), application.ID, environments[0].ID, variable.ID)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
	}
	events, err := s.store.ListPlatformEvents(ctx, application.ID, "", "configuration", 10)
	if err != nil || len(events) != 1 || events[0].Detail != "API_KEY" {
		t.Fatalf("events=%+v err=%v", events, err)
	}
}
