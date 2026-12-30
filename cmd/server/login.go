package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/netip"
	"strconv"
	"strings"

	"github.com/furious-fury/HostForge/internal/auth"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
)

// runLogin prints a one-time link that signs in to the dashboard. Whoever can
// run it owns the server, so it needs nothing else. It works beside a running
// HostForge, and also when that one does not start.
//
// The installer adds -new-server. A server that nobody can sign in to yet then
// gets its first password, and the command prints that in place of a link.
func runLogin(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("login", flag.ContinueOnError)
	fs.SetOutput(stderr)
	dataDir := fs.String("data-dir", "", "data directory (overrides "+config.DataDirEnv+")")
	newServer := fs.Bool("new-server", false, "make the first password, if nobody can sign in yet")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	cfg, err := config.Load(*dataDir)
	if err != nil {
		fmt.Fprintf(stderr, "error: config: %v\n", err)
		return 1
	}
	ctx := context.Background()
	db, err := database.OpenSQLite(ctx, cfg.DBPath())
	if err != nil {
		fmt.Fprintf(stderr, "error: open the HostForge database: %v\n", err)
		return 1
	}
	defer db.Close()
	store := repository.New(db)
	state, err := store.GetOnboardingState(ctx)
	if err != nil {
		fmt.Fprintf(stderr, "error: %v\n", err)
		return 1
	}
	address, public := loginAddress(cfg, state)
	if *newServer {
		password, err := firstPassword(ctx, store, state)
		if err != nil {
			fmt.Fprintf(stderr, "error: %v\n", err)
			return 1
		}
		if password != "" {
			fmt.Fprintf(stdout, "\nOpen HostForge and sign in:\n\n  Address:   %s\n  Password:  %s\n\nKeep the password. HostForge cannot show it again.\n", address, password)
			return 0
		}
	}
	code, err := newLoginCode(ctx, store)
	if err != nil {
		fmt.Fprintf(stderr, "error: %v\n", err)
		return 1
	}
	fmt.Fprintf(stdout, "\nOpen this link to sign in to HostForge:\n\n  %s%s#%s\n\nIt works once, for 15 minutes. It signs out every other browser.\n", address, signInPath, code)
	if !public {
		fmt.Fprintf(stdout, "\nIf you open HostForge on another address, put this after that address:\n\n  %s#%s\n", signInPath, code)
	}
	return 0
}

// firstPassword makes a password for a new server. It returns nothing when the
// server has a way to sign in already, such as after an install over kept data.
func firstPassword(ctx context.Context, store *repository.Store, state models.OnboardingState) (string, error) {
	profile, err := store.GetOwnerProfile(ctx)
	if err != nil || profile.PasswordHash != "" || !state.SetupFinishedAt.IsZero() {
		return "", err
	}
	if _, err := store.GetOwnerAccount(ctx); !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	password := auth.NewPassword()
	hash, err := auth.HashPassword(password)
	if err != nil {
		return "", err
	}
	return password, store.SetOwnerPassword(ctx, hash, "")
}

// loginAddress is where the dashboard answers now. It is not public when
// HostForge does not manage the address itself, and then it is a guess.
func loginAddress(cfg *config.Config, state models.OnboardingState) (address string, public bool) {
	if host, _ := dashboardAddress(cfg, state); host != "" {
		return "https://" + host, true
	}
	if ip, err := netip.ParseAddr(strings.TrimSpace(cfg.BootstrapPublicIP)); cfg.BootstrapEnabled && err == nil {
		host := ip.String()
		if ip.Is6() {
			host = "[" + host + "]"
		}
		if cfg.BootstrapHTTPSPort != 443 {
			host += ":" + strconv.Itoa(cfg.BootstrapHTTPSPort)
		}
		return "https://" + host, true
	}
	host, port, err := net.SplitHostPort(cfg.ListenAddr)
	if err != nil {
		return "http://localhost:8080", false
	}
	if ip, err := netip.ParseAddr(host); host == "" || err == nil && (ip.IsLoopback() || ip.IsUnspecified()) {
		host = "localhost"
	}
	return "http://" + net.JoinHostPort(host, port), false
}
