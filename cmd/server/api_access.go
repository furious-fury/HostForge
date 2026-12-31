package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/furious-fury/HostForge/internal/auth"
	githubapp "github.com/furious-fury/HostForge/internal/github/app"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

const (
	// signInPath is the page that a sign-in link opens, and the page where
	// GitHub sends people back.
	signInPath = "/login"

	loginCodeLifetime    = 15 * time.Minute
	githubSignInLifetime = 10 * time.Minute
	githubSignInCookie   = "hostforge_github_sign_in"

	signedSession      = "session"
	signedGitHubSignIn = "github-sign-in"

	maxUserAgentLength = 400

	minPasswordLength = 12
	maxPasswordLength = 200
	maxNameLength     = 60
)

func randomToken(size int) string {
	value := make([]byte, size)
	_, _ = rand.Read(value) // Never fails: crypto/rand stops the program instead.
	return hex.EncodeToString(value)
}

func hashLoginCode(code string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(code)))
	return hex.EncodeToString(sum[:])
}

// newLoginCode makes the secret part of a one-time sign-in link.
func newLoginCode(ctx context.Context, store *repository.Store) (string, error) {
	code := randomToken(16)
	return code, store.CreateLoginCode(ctx, hashLoginCode(code), time.Now().Add(loginCodeLifetime))
}

// requestOrigin is the address of the dashboard in the browser that asks. A
// browser sends it with every change, and a page cannot make it up.
func requestOrigin(r *http.Request) string {
	origin, err := url.Parse(strings.TrimSpace(r.Header.Get("Origin")))
	if err != nil || origin.Host == "" || (origin.Scheme != "https" && origin.Scheme != "http") {
		return ""
	}
	return origin.Scheme + "://" + origin.Host
}

func (s *server) handleSessionRoutes(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		s.handleSessionCreate(w, r)
	case http.MethodGet:
		s.handleSessionStatus(w, r)
	case http.MethodDelete:
		s.handleSessionDelete(w, r)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

// handleSessionCreate signs a browser in with the password or with the code of a
// one-time link. The admin secret works while there is no password and no
// GitHub account.
func (s *server) handleSessionCreate(w http.ResponseWriter, r *http.Request) {
	if !s.allowSignIn(w, r) {
		return
	}
	var in struct {
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	if in.Code != "" {
		s.startSession(w, r, "link", func(ctx context.Context, session repository.Session) error {
			return s.store.RedeemLoginCode(ctx, hashLoginCode(in.Code), session)
		})
		return
	}
	profile, err := s.store.GetOwnerProfile(r.Context())
	if err != nil {
		s.requestLog(r).Error("read the password failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_create_failed"})
		return
	}
	if in.Password != "" {
		matches := false
		if len(in.Password) <= maxPasswordLength {
			checked := false
			if matches, checked = s.passwordChecks.matches(r.Context(), profile.PasswordHash, strings.TrimSpace(in.Password)); !checked {
				s.requestLog(r).Warn("login rejected", "reason", "too_many_password_checks", "remote_ip", requestIP(r))
				writeJSON(w, http.StatusTooManyRequests, map[string]string{"status": "error", "error": "rate_limited"})
				return
			}
		}
		if !matches {
			s.requestLog(r).Warn("login rejected", "reason", "wrong_password", "remote_ip", requestIP(r))
			writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "wrong_password"})
			return
		}
		s.startSession(w, r, "password", s.store.CreateSession)
		return
	}
	if !auth.BearerMatches(r.Header.Get("Authorization"), s.cfg.APIToken) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "invalid_api_token"})
		return
	}
	if _, linked, err := s.owner(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_create_failed"})
		return
	} else if linked || profile.PasswordHash != "" {
		writeJSON(w, http.StatusForbidden, map[string]string{"status": "error", "error": "admin_secret_off"})
		return
	}
	s.startSession(w, r, "secret", s.store.CreateSession)
}

// passwordWait is how long a sign-in waits for its turn.
const passwordWait = 5 * time.Second

// passwordChecker checks one password at a time. A check is slow on purpose, and
// many at once from many addresses would take the processor from the apps. A
// limit on the number of tries of everybody together would lock the owner out.
type passwordChecker struct {
	once sync.Once
	turn chan struct{}
	// match is auth.PasswordMatches, except in tests.
	match func(hash, password string) bool
}

// matches returns checked = false when the password did not get its turn.
func (c *passwordChecker) matches(ctx context.Context, hash, password string) (matches, checked bool) {
	c.once.Do(func() {
		c.turn = make(chan struct{}, 1)
		if c.match == nil {
			c.match = auth.PasswordMatches
		}
	})
	ctx, cancel := context.WithTimeout(ctx, passwordWait)
	defer cancel()
	select {
	case c.turn <- struct{}{}:
		defer func() { <-c.turn }()
		return c.match(hash, password), true
	case <-ctx.Done():
		return false, false
	}
}

func (s *server) allowSignIn(w http.ResponseWriter, r *http.Request) bool {
	remoteIP := requestIP(r)
	if s.loginLimiter.Allow(remoteIP, time.Now().UTC()) {
		return true
	}
	s.requestLog(r).Warn("login rejected", "reason", "rate_limited", "remote_ip", remoteIP)
	writeJSON(w, http.StatusTooManyRequests, map[string]string{"status": "error", "error": "rate_limited"})
	return false
}

// startSession makes a session, lets save keep it, and answers the request.
func (s *server) startSession(w http.ResponseWriter, r *http.Request, method string, save func(context.Context, repository.Session) error) {
	settings, err := services.ServerSettings(r.Context(), s.store, s.cfg)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_create_failed"})
		return
	}
	ttl := time.Duration(settings.SessionTTLMinutes) * time.Minute
	now := time.Now().UTC()
	agent := r.UserAgent()
	if len(agent) > maxUserAgentLength {
		agent = agent[:maxUserAgentLength]
	}
	session := repository.Session{
		ID: randomToken(32), Method: method, IP: requestIP(r), UserAgent: strings.ToValidUTF8(agent, ""),
		CreatedAt: now, ExpiresAt: now.Add(ttl),
	}
	previous, hadSession := s.currentSession(r)
	if err := save(r.Context(), session); errors.Is(err, repository.ErrLoginCodeInvalid) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "login_code_invalid"})
		return
	} else if err != nil {
		s.requestLog(r).Error("session create failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_create_failed"})
		return
	}
	if hadSession {
		// This browser has the new one now.
		_ = s.store.DeleteSession(r.Context(), previous.ID)
	}
	if method == "link" {
		s.recordAccessEvent(r.Context(), "Sign-in link used", session.IP)
	}
	http.SetCookie(w, s.cookie(s.cfg.SessionCookieName, "/", auth.Sign(s.cfg.SessionSecret, signedSession, session.ID), ttl))
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "authenticated": true})
}

func (s *server) recordAccessEvent(ctx context.Context, message, detail string) {
	_ = s.store.RecordPlatformEvent(ctx, repository.PlatformEventInput{EventType: "access", Status: "updated", Actor: "operator", Message: message, Detail: detail})
}

func (s *server) handleSessionStatus(w http.ResponseWriter, r *http.Request) {
	_, ok := s.authenticateRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"status": "error", "authenticated": false, "error": "unauthorized"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "authenticated": true})
}

func (s *server) handleSessionDelete(w http.ResponseWriter, r *http.Request) {
	if session, ok := s.currentSession(r); ok {
		if err := s.store.DeleteSession(r.Context(), session.ID); err != nil && !errorsIsNoRows(err) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_delete_failed"})
			return
		}
	}
	http.SetCookie(w, s.cookie(s.cfg.SessionCookieName, "/", "", -1))
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "authenticated": false})
}

func (s *server) authenticateRequest(r *http.Request) (string, bool) {
	if auth.BearerMatches(r.Header.Get("Authorization"), s.cfg.APIToken) {
		return "bearer", true
	}
	if _, ok := s.currentSession(r); ok {
		return "session", true
	}
	return "", false
}

// currentSession is the session in the cookie of the request.
func (s *server) currentSession(r *http.Request) (repository.Session, bool) {
	cookie, err := r.Cookie(s.cfg.SessionCookieName)
	if err != nil {
		return repository.Session{}, false
	}
	id, ok := auth.Verify(s.cfg.SessionSecret, signedSession, cookie.Value)
	if !ok {
		return repository.Session{}, false
	}
	session, err := s.store.UseSession(r.Context(), id, requestIP(r), time.Now().UTC())
	if err != nil && !errorsIsNoRows(err) {
		s.requestLog(r).Error("session lookup failed", "error", err)
	}
	return session, err == nil
}

// cookie makes a cookie that only this site gets. A lifetime below 0 removes it.
func (s *server) cookie(name, path, value string, lifetime time.Duration) *http.Cookie {
	cookie := &http.Cookie{
		Name: name, Value: value, Path: path,
		HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: s.cfg.SessionCookieSecure,
		MaxAge: int(lifetime.Seconds()), Expires: time.Now().UTC().Add(lifetime),
	}
	if lifetime < 0 {
		cookie.MaxAge, cookie.Expires = -1, time.Unix(0, 0).UTC()
	}
	return cookie
}

func (s *server) owner(ctx context.Context) (repository.OwnerAccount, bool, error) {
	owner, err := s.store.GetOwnerAccount(ctx)
	if errorsIsNoRows(err) {
		return owner, false, nil
	}
	return owner, err == nil, err
}

// handleSignInMethods tells the sign-in page what to show. It is open to
// everyone, so it names nobody.
func (s *server) handleSignInMethods(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	_, linked, err := s.owner(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	profile, err := s.store.GetOwnerProfile(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	password := profile.PasswordHash != ""
	state, err := s.store.GetOnboardingState(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	known, err := s.store.HasGitHubSignInAddress(r.Context(), strings.TrimRight(r.URL.Query().Get("address"), "/")+signInPath)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{
		"github": linked, "password": password, "secret": !linked && !password,
		"github_knows_address": known, "setup_finished": !state.SetupFinishedAt.IsZero(),
	})
}

// githubTrip is what the browser keeps while somebody is on GitHub. The
// verifier proves to GitHub that the same browser comes back.
type githubTrip struct {
	State    string `json:"state"`
	Verifier string `json:"verifier"`
	Address  string `json:"address"`
	// Link says that this trip links the account, instead of signing in with it.
	Link    bool  `json:"link"`
	Expires int64 `json:"expires"`
}

func (s *server) gitHubSignInClient(ctx context.Context) (githubapp.SignIn, error) {
	app, err := s.store.GetGitHubAppSealed(ctx)
	if err != nil {
		return githubapp.SignIn{}, err
	}
	if s.envSealer == nil {
		return githubapp.SignIn{}, errors.New("the encryption key is not set")
	}
	secret, err := s.envSealer.Open(app.ClientSecretCT)
	if err != nil {
		return githubapp.SignIn{}, err
	}
	client := s.githubSignIn
	client.ClientID, client.ClientSecret = app.ClientID, string(secret)
	return client, nil
}

// handleGitHubSignInStart answers with the page on GitHub to open.
func (s *server) handleGitHubSignInStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	var in struct {
		Link          bool `json:"link"`
		ChooseAccount bool `json:"choose_account"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	origin := requestOrigin(r)
	if origin == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "origin_required"})
		return
	}
	if in.Link {
		if _, ok := s.currentSession(r); !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "unauthorized"})
			return
		}
	} else if _, linked, err := s.owner(r.Context()); err != nil || !linked {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "github_not_linked"})
		return
	}
	client, err := s.gitHubSignInClient(r.Context())
	if err != nil {
		if errorsIsNoRows(err) {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "github_not_connected"})
			return
		}
		s.requestLog(r).Error("github sign-in start failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "github_sign_in_failed"})
		return
	}
	trip := githubTrip{
		State: randomToken(16), Verifier: randomToken(32), Address: origin + signInPath, Link: in.Link,
		Expires: time.Now().Add(githubSignInLifetime).Unix(),
	}
	raw, err := json.Marshal(trip)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "github_sign_in_failed"})
		return
	}
	value := auth.Sign(s.cfg.SessionSecret, signedGitHubSignIn, base64.RawURLEncoding.EncodeToString(raw))
	http.SetCookie(w, s.cookie(githubSignInCookie, "/auth/github", value, githubSignInLifetime))
	challenge := sha256.Sum256([]byte(trip.Verifier))
	writeJSON(w, http.StatusOK, map[string]string{
		"url": client.AuthorizeURL(trip.Address, trip.State, base64.RawURLEncoding.EncodeToString(challenge[:]), in.ChooseAccount),
	})
}

func (s *server) readGitHubTrip(r *http.Request, state string) (githubTrip, bool) {
	var trip githubTrip
	cookie, err := r.Cookie(githubSignInCookie)
	if err != nil {
		return trip, false
	}
	value, ok := auth.Verify(s.cfg.SessionSecret, signedGitHubSignIn, cookie.Value)
	if !ok {
		return trip, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil || json.Unmarshal(raw, &trip) != nil {
		return trip, false
	}
	return trip, trip.State != "" && time.Now().Unix() < trip.Expires && subtle.ConstantTimeCompare([]byte(trip.State), []byte(state)) == 1
}

// handleGitHubSignInCallback ends the trip. The sign-in page sends the code
// that GitHub put in its address.
func (s *server) handleGitHubSignInCallback(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	if !s.allowSignIn(w, r) {
		return
	}
	var in struct {
		Code  string `json:"code"`
		State string `json:"state"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	trip, ok := s.readGitHubTrip(r, in.State)
	if !ok || strings.TrimSpace(in.Code) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "github_sign_in_expired"})
		return
	}
	http.SetCookie(w, s.cookie(githubSignInCookie, "/auth/github", "", -1))
	ctx := r.Context()
	client, err := s.gitHubSignInClient(ctx)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "github_not_connected"})
		return
	}
	user, err := client.Identify(ctx, strings.TrimSpace(in.Code), trip.Verifier, trip.Address)
	if errors.Is(err, githubapp.ErrSignInRefused) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "github_sign_in_expired"})
		return
	}
	if err != nil {
		s.requestLog(r).Error("github sign-in failed", "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "github_sign_in_failed"})
		return
	}
	// GitHub came back to this address, so it accepts it.
	if err := s.store.AddGitHubSignInAddress(ctx, trip.Address); err != nil {
		s.requestLog(r).Warn("remember the sign-in address failed", "error", err)
	}
	owner, linked, err := s.owner(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	if trip.Link {
		s.linkOwner(w, r, owner, linked, user)
		return
	}
	if !linked || owner.GitHubUserID != user.ID {
		s.requestLog(r).Warn("login rejected", "reason", "other_github_account", "github_login", user.Login, "remote_ip", requestIP(r))
		s.recordAccessEvent(ctx, "GitHub account refused", user.Login)
		writeJSON(w, http.StatusForbidden, map[string]string{"status": "error", "error": "github_account_refused", "message": user.Login})
		return
	}
	if owner.GitHubLogin != user.Login || owner.GitHubName != user.Name {
		if err := s.store.SetOwnerAccount(ctx, user.ID, user.Login, user.Name); err != nil {
			s.requestLog(r).Warn("update the name of the owner failed", "error", err)
		}
	}
	s.startSession(w, r, "github", s.store.CreateSession)
}

// linkOwner makes user the account that signs in. Only a browser that is
// signed in can do it. After a change, the browsers of the old account are out.
func (s *server) linkOwner(w http.ResponseWriter, r *http.Request, owner repository.OwnerAccount, linked bool, user githubapp.User) {
	session, ok := s.currentSession(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "unauthorized"})
		return
	}
	err := s.store.SetOwnerAccount(r.Context(), user.ID, user.Login, user.Name)
	if err == nil && linked && owner.GitHubUserID != user.ID {
		err = s.store.DeleteOtherSessions(r.Context(), session.ID)
	}
	if err != nil {
		s.requestLog(r).Error("link owner failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "github_sign_in_failed"})
		return
	}
	s.recordAccessEvent(r.Context(), "GitHub account linked", user.Login)
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "linked": true})
}

type apiSession struct {
	ID         string `json:"id"`
	Method     string `json:"method"`
	IP         string `json:"ip"`
	UserAgent  string `json:"user_agent"`
	CreatedAt  string `json:"created_at"`
	LastSeenAt string `json:"last_seen_at"`
	Current    bool   `json:"current"`
}

// handleAccess serves /api/access: who signs in, and where.
func (s *server) handleAccess(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/access"), "/")
	id, isSession := strings.CutPrefix(path, "sessions/")
	switch {
	case path == "" && r.Method == http.MethodGet:
		s.handleAccessGet(w, r)
	case path == "link" && r.Method == http.MethodPost:
		// For the browser that asks: the dashboard gets another address, and a
		// session does not go along to it.
		code, err := newLoginCode(r.Context(), s.store)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "login_code_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"code": code})
	case path == "name" && r.Method == http.MethodPut:
		s.handleOwnerName(w, r)
	case path == "password" && r.Method == http.MethodPut:
		s.handleOwnerPassword(w, r)
	case path == "sessions" && r.Method == http.MethodDelete:
		current, _ := s.currentSession(r)
		if err := s.store.DeleteOtherSessions(r.Context(), current.ID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_delete_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case isSession && r.Method == http.MethodDelete:
		if err := s.store.DeleteSession(r.Context(), id); err != nil && !errorsIsNoRows(err) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "session_delete_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case path == "" || path == "link" || path == "name" || path == "password" || path == "sessions" || isSession:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "route_not_found"})
	}
}

func (s *server) handleAccessGet(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	owner, linked, err := s.owner(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	stored, err := s.store.ListSessions(ctx, time.Now().UTC())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	current, _ := s.currentSession(r)
	sessions := make([]apiSession, 0, len(stored))
	for _, session := range stored {
		sessions = append(sessions, apiSession{
			ID: session.ID, Method: session.Method, IP: session.IP, UserAgent: session.UserAgent,
			CreatedAt: formatTime(session.CreatedAt), LastSeenAt: formatTime(session.LastSeenAt), Current: session.ID == current.ID,
		})
	}
	profile, err := s.store.GetOwnerProfile(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "access_lookup_failed"})
		return
	}
	body := map[string]any{"name": profile.Name, "account": nil, "password_set_at": nil, "sessions": sessions}
	if profile.PasswordHash != "" {
		body["password_set_at"] = formatTime(profile.PasswordSetAt)
	}
	if linked {
		body["account"] = map[string]string{"login": owner.GitHubLogin, "name": owner.GitHubName, "linked_at": formatTime(owner.LinkedAt)}
	}
	writeJSON(w, http.StatusOK, body)
}

func (s *server) handleOwnerName(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	name := strings.TrimSpace(in.Name)
	if utf8.RuneCountInString(name) > maxNameLength || strings.ContainsFunc(name, unicode.IsControl) {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": "invalid_name"})
		return
	}
	if err := s.store.SetOwnerName(r.Context(), name); err != nil {
		s.requestLog(r).Error("save the name failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "name_save_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// handleOwnerPassword does not ask for the old password: somebody who came in
// with GitHub or a link from the server can have forgotten it.
func (s *server) handleOwnerPassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	password := strings.TrimSpace(in.Password)
	if utf8.RuneCountInString(password) < minPasswordLength || len(password) > maxPasswordLength {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": "invalid_password"})
		return
	}
	current, _ := s.currentSession(r)
	hash, err := auth.HashPassword(password)
	if err == nil {
		err = s.store.SetOwnerPassword(r.Context(), hash, current.ID)
	}
	if err != nil {
		s.requestLog(r).Error("save the password failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "password_save_failed"})
		return
	}
	s.recordAccessEvent(r.Context(), "Password changed", "")
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
