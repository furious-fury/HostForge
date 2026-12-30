package app

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestSignInIdentifiesTheAccount(t *testing.T) {
	github := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/login/oauth/access_token":
			for key, want := range map[string]string{
				"client_id": "Iv1.app", "client_secret": "app-secret", "code_verifier": "verifier", "redirect_uri": "https://forge.example.com/login",
			} {
				if got := r.FormValue(key); got != want {
					t.Errorf("%s=%q, want %q", key, got, want)
				}
			}
			if r.FormValue("code") != "good" {
				_, _ = w.Write([]byte(`{"error":"bad_verification_code"}`))
				return
			}
			_, _ = w.Write([]byte(`{"access_token":"ghu_one","token_type":"bearer"}`))
		case "/user":
			if r.Header.Get("Authorization") != "Bearer ghu_one" {
				t.Errorf("Authorization=%q", r.Header.Get("Authorization"))
			}
			_, _ = w.Write([]byte(`{"id":42,"login":"octo"}`))
		}
	}))
	defer github.Close()
	client := SignIn{WebBase: github.URL, APIBase: github.URL, ClientID: "Iv1.app", ClientSecret: "app-secret"}

	user, err := client.Identify(t.Context(), "good", "verifier", "https://forge.example.com/login")
	if err != nil || user != (User{ID: 42, Login: "octo"}) {
		t.Fatalf("user=%+v err=%v", user, err)
	}
	if _, err := client.Identify(t.Context(), "used", "verifier", "https://forge.example.com/login"); !errors.Is(err, ErrSignInRefused) {
		t.Fatalf("err=%v, want ErrSignInRefused", err)
	}
}

func TestAuthorizeURLNeverHasTheSecret(t *testing.T) {
	raw := SignIn{ClientID: "Iv1.app", ClientSecret: "app-secret"}.AuthorizeURL("https://forge.example.com/login", "state", "challenge", true)
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Host != "github.com" || parsed.Path != "/login/oauth/authorize" {
		t.Fatalf("url=%s", raw)
	}
	want := url.Values{
		"client_id": {"Iv1.app"}, "redirect_uri": {"https://forge.example.com/login"}, "state": {"state"},
		"code_challenge": {"challenge"}, "code_challenge_method": {"S256"}, "prompt": {"select_account"},
	}
	if got := parsed.Query().Encode(); got != want.Encode() {
		t.Fatalf("query=%s", got)
	}
}
