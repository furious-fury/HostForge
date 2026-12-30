package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

const ownedSharedNetwork = `{"Id":"shared","Name":"hostforge-shared","Labels":{"dev.hostforge.managed":"true","dev.hostforge.resource-type":"shared-network"}}`

// A database from before the shared network keeps the host in its URL, and
// containers that are on the network, or are not apps or databases, stay as
// they are.
func TestJoinSharedNetworkAddsOnlyMissingAppsAndDatabases(t *testing.T) {
	var connected []string
	cli := newDockerHTTPTestClient(t, func(request *http.Request) (*http.Response, error) {
		path := request.URL.Path
		inspect := func(networks string) (*http.Response, error) {
			return dockerResponse(request, http.StatusOK, `{"Id":"x","Config":{"Labels":{"dev.hostforge.managed":"true"}},"NetworkSettings":{"Networks":{`+networks+`}}}`), nil
		}
		switch {
		case strings.HasSuffix(path, "/networks/hostforge-shared"):
			return dockerResponse(request, http.StatusOK, ownedSharedNetwork), nil
		case strings.HasSuffix(path, "/containers/json"):
			return dockerResponse(request, http.StatusOK, `[
				{"Id":"old-db","Labels":{"dev.hostforge.resource-type":"database-container","dev.hostforge.environment-id":"env-1"}},
				{"Id":"new-app","Labels":{"dev.hostforge.resource-type":"application-container","dev.hostforge.environment-id":"env-1"}},
				{"Id":"gateway","Labels":{"dev.hostforge.resource-type":"database-gateway"}}]`), nil
		case strings.HasSuffix(path, "/containers/old-db/json"):
			return inspect(`"hostforge-env-env-1":{"Aliases":["orders-db"]}`)
		case strings.HasSuffix(path, "/containers/new-app/json"):
			return inspect(`"hostforge-env-env-1":{},"hostforge-shared":{}`)
		case strings.HasSuffix(path, "/networks/shared/connect"):
			var body struct {
				Container      string
				EndpointConfig struct{ Aliases []string }
			}
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
				t.Fatal(err)
			}
			connected = append(connected, body.Container+"="+strings.Join(body.EndpointConfig.Aliases, ","))
			return dockerResponse(request, http.StatusOK, ""), nil
		}
		t.Fatalf("unexpected request %s %s", request.Method, path)
		return nil, nil
	})
	joined, err := JoinSharedNetwork(context.Background(), cli)
	if err != nil || joined != 1 || strings.Join(connected, " ") != "old-db=orders-db" {
		t.Fatalf("joined=%d connected=%v err=%v", joined, connected, err)
	}
}

func TestEnsureSharedNetworkRefusesAForeignNetwork(t *testing.T) {
	cli := newDockerHTTPTestClient(t, func(request *http.Request) (*http.Response, error) {
		return dockerResponse(request, http.StatusOK, `{"Id":"other","Name":"hostforge-shared","Labels":{}}`), nil
	})
	if _, err := EnsureSharedNetwork(context.Background(), cli); err == nil {
		t.Fatal("a network without HostForge labels must be refused")
	}
}
