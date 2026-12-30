package auth

import (
	"regexp"
	"strings"
	"testing"
)

func TestPassword(t *testing.T) {
	password := NewPassword()
	if !regexp.MustCompile(`^([a-z2-9]{5}-){3}[a-z2-9]{5}$`).MatchString(password) || password == NewPassword() {
		t.Fatalf("password %q is not random groups of letters", password)
	}
	hash, err := HashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(hash, password) {
		t.Fatal("the hash has the password in it")
	}
	if again, _ := HashPassword(password); again == hash {
		t.Fatal("two hashes of one password are the same")
	}
	if !PasswordMatches(hash, password) {
		t.Fatal("the right password does not match")
	}
	for _, wrong := range []string{"", password + "x", strings.ToUpper(password)} {
		if PasswordMatches(hash, wrong) {
			t.Fatalf("%q matches", wrong)
		}
	}
	for _, broken := range []string{"", "x", "pbkdf2-sha256$1$$", "pbkdf2-sha256$0$YQ$YQ", "other$1$YQ$YQ"} {
		if PasswordMatches(broken, "") {
			t.Fatalf("hash %q matches an empty password", broken)
		}
	}
}
