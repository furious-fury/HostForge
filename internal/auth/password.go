package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
)

const (
	// passwordRounds makes one guess slow for somebody with a copy of the
	// database. The number is the advice of OWASP for this hash. A saved hash
	// keeps its own number, so a new one here counts from the next password.
	passwordRounds = 600_000

	passwordScheme = "pbkdf2-sha256"

	// passwordLetters has 32 letters, without those that look like another one.
	passwordLetters = "abcdefghijkmnpqrstuvwxyz23456789"
)

// NewPassword makes a password that nobody can guess and that is still easy to
// copy by hand, such as k7mwq-2hvxt-9rbne-dz4ps.
func NewPassword() string {
	random := make([]byte, 20)
	_, _ = rand.Read(random) // Never fails: crypto/rand stops the program instead.
	var password strings.Builder
	for i, value := range random {
		if i > 0 && i%5 == 0 {
			password.WriteByte('-')
		}
		password.WriteByte(passwordLetters[int(value)%len(passwordLetters)])
	}
	return password.String()
}

// HashPassword returns what to save in place of a password.
func HashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	key, err := pbkdf2.Key(sha256.New, password, salt, passwordRounds, sha256.Size)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	encode := base64.RawStdEncoding.EncodeToString
	return strings.Join([]string{passwordScheme, strconv.Itoa(passwordRounds), encode(salt), encode(key)}, "$"), nil
}

// PasswordMatches says whether hash was made from password.
func PasswordMatches(hash, password string) bool {
	parts := strings.Split(hash, "$")
	if len(parts) != 4 || parts[0] != passwordScheme {
		return false
	}
	rounds, err := strconv.Atoi(parts[1])
	if err != nil || rounds < 1 {
		return false
	}
	salt, saltErr := base64.RawStdEncoding.DecodeString(parts[2])
	want, wantErr := base64.RawStdEncoding.DecodeString(parts[3])
	if saltErr != nil || wantErr != nil || len(want) == 0 {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, rounds, len(want))
	return err == nil && subtle.ConstantTimeCompare(got, want) == 1
}
