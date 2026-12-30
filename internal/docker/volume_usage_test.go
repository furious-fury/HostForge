package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/moby/moby/client"
)

// Docker lists the size of each volume only for a verbose request.
func TestManagedVolumeUsageReadsTheSizeOfEachDatabaseVolume(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/system/df") {
			http.NotFound(w, r)
			return
		}
		usage := map[string]any{"TotalCount": 2, "TotalSize": 4096}
		if r.URL.Query().Get("verbose") == "1" {
			usage["Items"] = []map[string]any{
				{"Name": "orders", "Labels": map[string]string{ManagedLabel: "true", ResourceTypeLabel: "database-volume"}, "UsageData": map[string]int64{"Size": 1536, "RefCount": 1}},
				{"Name": "other", "UsageData": map[string]int64{"Size": 2560, "RefCount": 1}},
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"VolumeUsage": usage})
	}))
	defer server.Close()
	dockerClient, err := client.New(client.WithHost(server.URL), client.WithAPIVersion("1.52"))
	if err != nil {
		t.Fatal(err)
	}
	usage, err := ManagedVolumeUsage(context.Background(), dockerClient)
	if err != nil {
		t.Fatal(err)
	}
	if len(usage) != 1 || usage["orders"] != 1536 {
		t.Fatalf("usage = %v, want only orders with 1536 bytes", usage)
	}
}
