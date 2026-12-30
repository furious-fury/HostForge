package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/auth"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
)

const testDashboard = "https://forge.example.com"

// accessTest is a server with its sign-in routes, and a GitHub where the
// account in login is the one that signs in.
type accessTest struct {
	*testing.T
	server *server
	mux    *http.ServeMux
	github struct {
		id    int64
		login string
	}
}

func newAccessTest(t *testing.T) *accessTest {
	t.Helper()
	s := newAPITestServer(t)
	s.cfg = &config.Config{APIToken: "correct-token", SessionSecret: "0123456789abcdef", SessionCookieName: "hf_session", SessionTTLMinutes: 60}
	s.loginLimiter = newFixedWindowLimiter(100, time.Minute)
	test := &accessTest{T: t, server: s, mux: http.NewServeMux()}
	test.github.id, test.github.login = 42, "octo"

	challenges := map[string]string{}
	github := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/login/oauth/access_token":
			code := r.FormValue("code")
			if challenges[code] != "" || !strings.HasPrefix(code, "code-") || r.FormValue("client_secret") != "app-secret" || r.FormValue("redirect_uri") != testDashboard+"/login" {
				_, _ = w.Write([]byte(`{"error":"bad_verification_code"}`))
				return
			}
			challenges[code] = "used"
			_, _ = w.Write([]byte(`{"access_token":"ghu_one"}`))
		case "/user":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": test.github.id, "login": test.github.login, "name": "Octo Cat"})
		}
	}))
	t.Cleanup(github.Close)
	s.githubSignIn.WebBase, s.githubSignIn.APIBase = github.URL, github.URL

	test.mux.HandleFunc("/auth/session", s.withRequestContext(s.handleSessionRoutes))
	test.mux.HandleFunc("/auth/methods", s.withRequestContext(s.handleSignInMethods))
	test.mux.HandleFunc("/auth/github", s.withRequestContext(s.handleGitHubSignInStart))
	test.mux.HandleFunc("/auth/github/callback", s.withRequestContext(s.handleGitHubSignInCallback))
	test.mux.HandleFunc("/api/access", s.withRequestContext(s.requireManagementAuth(s.handleAccess)))
	test.mux.HandleFunc("/api/access/", s.withRequestContext(s.requireManagementAuth(s.handleAccess)))
	return test
}

func (t *accessTest) connectGitHub() {
	t.Helper()
	sealed, err := t.server.envSealer.Seal([]byte("app-secret"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := t.server.store.UpsertGitHubApp(t.Context(), repository.UpsertGitHubAppInput{AppID: 7, Slug: "forge", ClientID: "Iv1.app", ClientSecretCT: sealed, PrivateKeyCT: []byte("key")}); err != nil {
		t.Fatal(err)
	}
}

// browser keeps its cookies between calls.
type browser struct {
	*accessTest
	cookies map[string]*http.Cookie
}

func (t *accessTest) browser() *browser {
	return &browser{accessTest: t, cookies: map[string]*http.Cookie{}}
}

func (b *browser) call(method, path, body, token string) *httptest.ResponseRecorder {
	b.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Origin", testDashboard)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	for _, cookie := range b.cookies {
		request.AddCookie(cookie)
	}
	recorder := httptest.NewRecorder()
	b.mux.ServeHTTP(recorder, request)
	for _, cookie := range recorder.Result().Cookies() {
		if !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
			b.Fatalf("cookie %s can be read by a page or another site", cookie.Name)
		}
		b.cookies[cookie.Name] = cookie
		if cookie.MaxAge < 0 {
			delete(b.cookies, cookie.Name)
		}
	}
	return recorder
}

func (b *browser) want(status int, method, path, body, token string) *httptest.ResponseRecorder {
	b.Helper()
	recorder := b.call(method, path, body, token)
	if recorder.Code != status {
		b.Fatalf("%s %s: status=%d want=%d body=%s", method, path, recorder.Code, status, recorder.Body)
	}
	return recorder
}

func (b *browser) signedIn() bool {
	b.Helper()
	return b.call(http.MethodGet, "/auth/session", "", "").Code == http.StatusOK
}

// startTrip goes to GitHub and returns the state that GitHub sends back.
func (b *browser) startTrip(body string) string {
	b.Helper()
	var start struct{ URL string }
	if err := json.Unmarshal(b.want(http.StatusOK, http.MethodPost, "/auth/github", body, "").Body.Bytes(), &start); err != nil {
		b.Fatal(err)
	}
	page, err := url.Parse(start.URL)
	if err != nil || page.Query().Get("redirect_uri") != testDashboard+"/login" || page.Query().Get("state") == "" {
		b.Fatalf("url=%s err=%v", start.URL, err)
	}
	return page.Query().Get("state")
}

func (b *browser) linkGitHub() {
	b.Helper()
	if !b.signedIn() {
		b.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	}
	state := b.startTrip(`{"link":true}`)
	b.want(http.StatusOK, http.MethodPost, "/auth/github/callback", `{"code":"code-`+state+`","state":"`+state+`"}`, "")
}

func errorCode(recorder *httptest.ResponseRecorder) string {
	var body struct{ Error string }
	_ = json.Unmarshal(recorder.Body.Bytes(), &body)
	return body.Error
}

func TestSignOutEndsTheSessionItself(t *testing.T) {
	test := newAccessTest(t)
	browser := test.browser()
	browser.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	if !browser.signedIn() {
		t.Fatal("the admin secret must sign in while no GitHub account is linked")
	}
	kept := *browser.cookies["hf_session"]
	browser.want(http.StatusOK, http.MethodDelete, "/auth/session", "", "")

	// Somebody who copied the cookie before must be out too.
	browser.cookies["hf_session"] = &kept
	if browser.signedIn() {
		t.Fatal("a copied cookie still works after signing out")
	}
}

func TestSessionCookieNeedsItsSignatureAndEnds(t *testing.T) {
	test := newAccessTest(t)
	browser := test.browser()
	browser.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	cookie := browser.cookies["hf_session"]
	id, _, _ := strings.Cut(cookie.Value, ".")
	browser.cookies["hf_session"] = &http.Cookie{Name: "hf_session", Value: id}
	if browser.signedIn() {
		t.Fatal("an id without a signature signed in")
	}
	browser.cookies["hf_session"] = cookie
	if _, err := test.server.store.UseSession(t.Context(), id, "", time.Now().Add(2*time.Hour)); !errorsIsNoRows(err) {
		t.Fatalf("err=%v, want no session after its time", err)
	}
}

func TestSignInLinkWorksOnceAndEndsOtherSessions(t *testing.T) {
	test := newAccessTest(t)
	old, lockedOut, thief := test.browser(), test.browser(), test.browser()
	old.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")

	first, err := newLoginCode(t.Context(), test.server.store)
	if err != nil {
		t.Fatal(err)
	}
	code, err := newLoginCode(t.Context(), test.server.store)
	if err != nil {
		t.Fatal(err)
	}
	for name, wrong := range map[string]string{"made up": "abc", "replaced by a newer link": first} {
		if recorder := thief.want(http.StatusUnauthorized, http.MethodPost, "/auth/session", `{"code":"`+wrong+`"}`, ""); errorCode(recorder) != "login_code_invalid" {
			t.Fatalf("%s: body=%s", name, recorder.Body)
		}
	}
	if !old.signedIn() {
		t.Fatal("a wrong code must not sign anybody out")
	}

	lockedOut.want(http.StatusOK, http.MethodPost, "/auth/session", `{"code":"`+code+`"}`, "")
	if !lockedOut.signedIn() || old.signedIn() {
		t.Fatal("a link must sign in one browser and sign out the others")
	}
	thief.want(http.StatusUnauthorized, http.MethodPost, "/auth/session", `{"code":"`+code+`"}`, "")

	if err := test.server.store.CreateLoginCode(t.Context(), hashLoginCode("late"), time.Now().Add(-time.Second)); err != nil {
		t.Fatal(err)
	}
	thief.want(http.StatusUnauthorized, http.MethodPost, "/auth/session", `{"code":"late"}`, "")
}

func TestGitHubAccountSignsInAndEndsTheAdminSecret(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	owner := test.browser()
	if recorder := owner.want(http.StatusConflict, http.MethodPost, "/auth/github", `{}`, ""); errorCode(recorder) != "github_not_linked" {
		t.Fatalf("body=%s", recorder.Body)
	}
	owner.linkGitHub()

	stranger := test.browser()
	if recorder := stranger.want(http.StatusForbidden, http.MethodPost, "/auth/session", "", "correct-token"); errorCode(recorder) != "admin_secret_off" {
		t.Fatalf("body=%s", recorder.Body)
	}
	// Scripts keep working.
	stranger.want(http.StatusOK, http.MethodGet, "/api/access", "", "correct-token")

	phone := test.browser()
	state := phone.startTrip(`{}`)
	body := `{"code":"code-` + state + `","state":"` + state + `"}`
	phone.want(http.StatusOK, http.MethodPost, "/auth/github/callback", body, "")
	if !phone.signedIn() || !owner.signedIn() {
		t.Fatal("both browsers of the owner must be signed in")
	}

	test.github.id, test.github.login = 43, "mallory"
	state = stranger.startTrip(`{}`)
	recorder := stranger.want(http.StatusForbidden, http.MethodPost, "/auth/github/callback", `{"code":"code-`+state+`","state":"`+state+`"}`, "")
	if errorCode(recorder) != "github_account_refused" || !strings.Contains(recorder.Body.String(), "mallory") || stranger.signedIn() {
		t.Fatalf("body=%s", recorder.Body)
	}
}

func TestGitHubSignInNeedsTheSameBrowser(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	owner := test.browser()
	owner.linkGitHub()

	victim, attacker := test.browser(), test.browser()
	state := attacker.startTrip(`{}`)
	body := `{"code":"code-` + state + `","state":"` + state + `"}`
	victim.want(http.StatusBadRequest, http.MethodPost, "/auth/github/callback", body, "")
	victim.startTrip(`{}`)
	victim.want(http.StatusBadRequest, http.MethodPost, "/auth/github/callback", body, "")
	if victim.signedIn() {
		t.Fatal("the answer of another browser signed in")
	}
}

func TestOnlyASignedInBrowserLinksTheOwner(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	stranger := test.browser()
	stranger.want(http.StatusUnauthorized, http.MethodPost, "/auth/github", `{"link":true}`, "")

	// The session can also end while somebody is on GitHub.
	browser := test.browser()
	browser.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	state := browser.startTrip(`{"link":true}`)
	delete(browser.cookies, "hf_session")
	browser.want(http.StatusUnauthorized, http.MethodPost, "/auth/github/callback", `{"code":"code-`+state+`","state":"`+state+`"}`, "")
	if _, linked, err := test.server.owner(t.Context()); err != nil || linked {
		t.Fatalf("linked=%t err=%v", linked, err)
	}
}

func TestChangingTheGitHubAccountSignsTheOldOneOut(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	browser, other := test.browser(), test.browser()
	browser.linkGitHub()
	state := other.startTrip(`{}`)
	other.want(http.StatusOK, http.MethodPost, "/auth/github/callback", `{"code":"code-`+state+`","state":"`+state+`"}`, "")

	test.github.id, test.github.login = 77, "work-account"
	state = browser.startTrip(`{"link":true,"choose_account":true}`)
	browser.want(http.StatusOK, http.MethodPost, "/auth/github/callback", `{"code":"code-`+state+`","state":"`+state+`"}`, "")
	if !browser.signedIn() || other.signedIn() {
		t.Fatal("only the browser that changed the account may stay signed in")
	}
}

func TestAccessListsAndEndsSessions(t *testing.T) {
	test := newAccessTest(t)
	one, two, three := test.browser(), test.browser(), test.browser()
	for _, browser := range []*browser{one, two, three} {
		browser.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	}
	type access struct {
		Account  *struct{ Login string }
		Sessions []apiSession
	}
	read := func() (result access) {
		if err := json.Unmarshal(one.want(http.StatusOK, http.MethodGet, "/api/access", "", "").Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	got := read()
	if len(got.Sessions) != 3 || got.Account != nil {
		t.Fatalf("access=%+v", got)
	}
	secondID, _, _ := strings.Cut(two.cookies["hf_session"].Value, ".")
	for _, session := range got.Sessions {
		if firstID, _, _ := strings.Cut(one.cookies["hf_session"].Value, "."); session.Current != (session.ID == firstID) {
			t.Fatalf("session=%+v", session)
		}
	}
	one.want(http.StatusOK, http.MethodDelete, "/api/access/sessions/"+secondID, "", "")
	if two.signedIn() || !three.signedIn() {
		t.Fatal("only the chosen session must end")
	}
	one.want(http.StatusOK, http.MethodDelete, "/api/access/sessions", "", "")
	if three.signedIn() || !one.signedIn() || len(read().Sessions) != 1 {
		t.Fatal("every other session must end, and this one must stay")
	}
}

func TestSignInMethodsNameNobody(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	browser := test.browser()
	read := func(address string) string {
		return strings.TrimSpace(test.browser().want(http.StatusOK, http.MethodGet, "/auth/methods?address="+url.QueryEscape(address), "", "").Body.String())
	}
	if got := read(testDashboard); got != `{"github":false,"github_knows_address":false,"password":false,"secret":true,"setup_finished":false}` {
		t.Fatal(got)
	}
	browser.linkGitHub()
	if got := read(testDashboard); got != `{"github":true,"github_knows_address":true,"password":false,"secret":false,"setup_finished":false}` {
		t.Fatal(got)
	}
	if got := read("https://new.example.com"); !strings.Contains(got, `"github_knows_address":false`) {
		t.Fatal(got)
	}

	// Without the App there is no way to sign in with GitHub.
	if err := test.server.store.DeleteGitHubApp(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := read(testDashboard); !strings.Contains(got, `"github":false`) || !strings.Contains(got, `"secret":true`) {
		t.Fatal(got)
	}
}

func TestPasswordWorksBesideGitHub(t *testing.T) {
	test := newAccessTest(t)
	test.connectGitHub()
	owner, old := test.browser(), test.browser()
	owner.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	old.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")

	if recorder := owner.want(http.StatusUnauthorized, http.MethodPost, "/auth/session", `{"password":"not set yet"}`, ""); errorCode(recorder) != "wrong_password" {
		t.Fatalf("body=%s", recorder.Body)
	}
	owner.want(http.StatusUnprocessableEntity, http.MethodPut, "/api/access/password", `{"password":"too short"}`, "")
	test.browser().want(http.StatusUnauthorized, http.MethodPut, "/api/access/password", `{"password":"a stranger wrote this"}`, "")

	owner.want(http.StatusOK, http.MethodPut, "/api/access/password", `{"password":" correct horse battery "}`, "")
	if !owner.signedIn() || old.signedIn() {
		t.Fatal("a new password must sign out every other browser, and only those")
	}
	if recorder := old.want(http.StatusForbidden, http.MethodPost, "/auth/session", "", "correct-token"); errorCode(recorder) != "admin_secret_off" {
		t.Fatalf("body=%s", recorder.Body)
	}
	old.want(http.StatusUnauthorized, http.MethodPost, "/auth/session", `{"password":"wrong horse battery"}`, "")
	old.want(http.StatusOK, http.MethodPost, "/auth/session", `{"password":"correct horse battery"}`, "")

	owner.linkGitHub()
	phone := test.browser()
	phone.want(http.StatusOK, http.MethodPost, "/auth/session", `{"password":"correct horse battery"}`, "")
	if !phone.signedIn() {
		t.Fatal("the password must keep working after GitHub is linked")
	}
	body := owner.want(http.StatusOK, http.MethodGet, "/api/access", "", "").Body.String()
	if strings.Contains(body, "pbkdf2") || !strings.Contains(body, `"password_set_at":"2`) || !strings.Contains(body, `"method":"password"`) || !strings.Contains(body, `"name":"Octo Cat"`) {
		t.Fatalf("body=%s", body)
	}
}

func TestOwnerName(t *testing.T) {
	test := newAccessTest(t)
	owner := test.browser()
	owner.want(http.StatusOK, http.MethodPost, "/auth/session", "", "correct-token")
	owner.want(http.StatusOK, http.MethodPut, "/api/access/name", `{"name":"  Zoë O'Neil "}`, "")
	if body := owner.want(http.StatusOK, http.MethodGet, "/api/access", "", "").Body.String(); !strings.Contains(body, `"name":"Zoë O'Neil"`) {
		t.Fatalf("body=%s", body)
	}
	for _, name := range []string{strings.Repeat("ë", 61), `two\nlines`} {
		owner.want(http.StatusUnprocessableEntity, http.MethodPut, "/api/access/name", `{"name":"`+name+`"}`, "")
	}
	// The sign-in page is public, so it must not say who owns the server.
	if body := test.browser().want(http.StatusOK, http.MethodGet, "/auth/methods", "", "").Body.String(); strings.Contains(body, "Neil") {
		t.Fatalf("body=%s", body)
	}
	owner.want(http.StatusOK, http.MethodPut, "/api/access/name", `{"name":""}`, "")
}

func TestLoginCommandMakesTheFirstPasswordOnce(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(config.ListenEnv, "127.0.0.1:8080")
	run := func() string {
		t.Helper()
		var out, problems bytes.Buffer
		if status := runLogin([]string{"-new-server", "-data-dir", dir}, &out, &problems); status != 0 {
			t.Fatalf("status=%d stderr=%s", status, problems.String())
		}
		return out.String()
	}
	first := run()
	match := regexp.MustCompile(`Password:  (\S+)\n`).FindStringSubmatch(first)
	if match == nil || !strings.Contains(first, "http://localhost:8080\n") {
		t.Fatalf("no password in: %s", first)
	}
	// An install over kept data must not change the password.
	if again := run(); strings.Contains(again, "Password") || !strings.Contains(again, "/login#") {
		t.Fatalf("second run: %s", again)
	}
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	db, err := database.OpenSQLite(t.Context(), cfg.DBPath())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	profile, err := repository.New(db).GetOwnerProfile(t.Context())
	if err != nil || !auth.PasswordMatches(profile.PasswordHash, match[1]) {
		t.Fatalf("the printed password does not work: %v", err)
	}
}

func TestLoginCommandPrintsALinkThatWorks(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(config.ListenEnv, "127.0.0.1:8080")
	var out, problems bytes.Buffer
	if status := runLogin([]string{"-data-dir", dir}, &out, &problems); status != 0 {
		t.Fatalf("status=%d stderr=%s", status, problems.String())
	}
	match := regexp.MustCompile(`http://localhost:8080/login#([0-9a-f]{32})\n`).FindStringSubmatch(out.String())
	if match == nil {
		t.Fatalf("no link in: %s", out.String())
	}
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	db, err := database.OpenSQLite(t.Context(), cfg.DBPath())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now()
	if err := repository.New(db).RedeemLoginCode(t.Context(), hashLoginCode(match[1]), repository.Session{ID: "one", CreatedAt: now, ExpiresAt: now.Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
}

func TestLoginAddress(t *testing.T) {
	bootstrap := config.Config{BootstrapEnabled: true, BootstrapPublicIP: "203.0.113.4", BootstrapHTTPSPort: 443, CaddyRootConfig: "/c", CaddyControlPlanePath: "/p", ListenAddr: "127.0.0.1:8080"}
	otherPort := bootstrap
	otherPort.BootstrapHTTPSPort = 8443
	for name, test := range map[string]struct {
		cfg    config.Config
		state  models.OnboardingState
		want   string
		public bool
	}{
		"own domain":     {bootstrap, models.OnboardingState{PlatformDomain: "forge.example.com"}, "https://forge.example.com", true},
		"new server":     {bootstrap, models.OnboardingState{}, "https://203.0.113.4", true},
		"other port":     {otherPort, models.OnboardingState{}, "https://203.0.113.4:8443", true},
		"own computer":   {config.Config{ListenAddr: ":8080"}, models.OnboardingState{}, "http://localhost:8080", false},
		"behind a proxy": {config.Config{ListenAddr: "10.0.0.5:9000"}, models.OnboardingState{}, "http://10.0.0.5:9000", false},
	} {
		if got, public := loginAddress(&test.cfg, test.state); got != test.want || public != test.public {
			t.Errorf("%s: %s public=%t, want %s public=%t", name, got, public, test.want, test.public)
		}
	}
}
