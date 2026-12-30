package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultWebBase is where people sign in to GitHub.
const DefaultWebBase = "https://github.com"

// ErrSignInRefused says that GitHub did not accept the code of a sign-in. A
// code works once and only for a short time.
var ErrSignInRefused = errors.New("github refused the sign-in code")

// SignIn asks GitHub who somebody is, with the App as the client. It needs no
// permission, and the token is dropped after the one question.
type SignIn struct {
	WebBase      string
	APIBase      string
	ClientID     string
	ClientSecret string
}

// User is the GitHub account that signed in. The login can change; the ID cannot.
type User struct {
	ID    int64  `json:"id"`
	Login string `json:"login"`
	// Name is on the profile, and can be empty.
	Name string `json:"name"`
}

func baseOr(raw, fallback string) string {
	if base := strings.TrimRight(strings.TrimSpace(raw), "/"); base != "" {
		return base
	}
	return fallback
}

// AuthorizeURL is the page on GitHub that sends the browser back to redirectURL.
// With choose set, GitHub asks which account to use.
func (c SignIn) AuthorizeURL(redirectURL, state, challenge string, choose bool) string {
	query := url.Values{
		"client_id":             {c.ClientID},
		"redirect_uri":          {redirectURL},
		"state":                 {state},
		"code_challenge":        {challenge},
		"code_challenge_method": {"S256"},
	}
	if choose {
		query.Set("prompt", "select_account")
	}
	return baseOr(c.WebBase, DefaultWebBase) + "/login/oauth/authorize?" + query.Encode()
}

// Identify trades the code that GitHub sent back for the account behind it.
func (c SignIn) Identify(ctx context.Context, code, verifier, redirectURL string) (User, error) {
	hc := &http.Client{Timeout: 20 * time.Second}
	form := url.Values{
		"client_id":     {c.ClientID},
		"client_secret": {c.ClientSecret},
		"code":          {code},
		"code_verifier": {verifier},
		"redirect_uri":  {redirectURL},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseOr(c.WebBase, DefaultWebBase)+"/login/oauth/access_token", strings.NewReader(form.Encode()))
	if err != nil {
		return User{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	// GitHub reports a refused code with status 200 and an error in the body.
	var token struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	if err := fetchJSON(hc, req, &token); err != nil {
		return User{}, fmt.Errorf("sign-in code exchange: %w", err)
	}
	if token.AccessToken == "" {
		return User{}, fmt.Errorf("%w: %s", ErrSignInRefused, token.Error)
	}

	req, err = http.NewRequestWithContext(ctx, http.MethodGet, baseOr(c.APIBase, DefaultAPIBase)+"/user", nil)
	if err != nil {
		return User{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token.AccessToken)
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	var user User
	if err := fetchJSON(hc, req, &user); err != nil {
		return User{}, fmt.Errorf("read signed-in user: %w", err)
	}
	if user.ID <= 0 || user.Login == "" {
		return User{}, errors.New("github sent no user")
	}
	return user, nil
}

func fetchJSON(hc *http.Client, req *http.Request, out any) error {
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", DefaultUserAgent)
	resp, err := hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("github answered %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out)
}
