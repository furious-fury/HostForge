// Package updates knows if a newer HostForge release exists. It only looks:
// the operator installs a release with "sudo hostforge update".
package updates

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	latestURL = "https://api.github.com/repos/furious-fury/HostForge/releases/latest"
	notesURL  = "https://github.com/furious-fury/HostForge/releases/tag/"
	interval  = 6 * time.Hour
)

// Release is a published version that is newer than the running one.
type Release struct {
	Version string `json:"version"`
	URL     string `json:"url"`
}

// Checker asks GitHub for the newest release and keeps the answer in memory.
type Checker struct {
	log     *slog.Logger
	current string
	url     string

	mu    sync.Mutex
	newer *Release
}

// New returns a checker for a server that runs the version current.
func New(log *slog.Logger, current string) *Checker {
	return &Checker{log: log, current: current, url: latestURL}
}

// Start looks now and then every six hours, until ctx ends.
func (c *Checker) Start(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			if err := c.check(ctx); err != nil && ctx.Err() == nil {
				c.log.Info("could not look for a new HostForge release", "error", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

// Newer is the release to update to, or nil when there is none or it is not known.
func (c *Checker) Newer() *Release {
	if c == nil {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.newer
}

// check keeps the last answer when GitHub does not give a new one.
func (c *Checker) check(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostForge")
	res, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("GitHub answered %d", res.StatusCode)
	}
	var latest struct {
		TagName string `json:"tag_name"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&latest); err != nil {
		return err
	}
	tag, ok := parse(latest.TagName)
	if !ok {
		return fmt.Errorf("the newest release has an unknown version %q", latest.TagName)
	}
	current, ok := parse(c.current)
	if !ok {
		return fmt.Errorf("this server has an unknown version %q", c.current)
	}

	var newer *Release
	if isNewer(tag, current) {
		newer = &Release{Version: latest.TagName, URL: notesURL + latest.TagName}
	}
	c.mu.Lock()
	c.newer = newer
	c.mu.Unlock()
	return nil
}

// parse reads "v1.2.3" or "1.2.3". A version with a suffix, such as
// "1.2.3-rc1", is refused: HostForge does not publish those.
func parse(version string) ([3]int, bool) {
	var out [3]int
	parts := strings.Split(strings.TrimPrefix(version, "v"), ".")
	if len(parts) != len(out) {
		return out, false
	}
	for i, part := range parts {
		n, err := strconv.ParseUint(part, 10, 31)
		if err != nil {
			return out, false
		}
		out[i] = int(n)
	}
	return out, true
}

func isNewer(a, b [3]int) bool {
	for i := range a {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return false
}
