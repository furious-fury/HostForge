package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strings"
)

// BearerToken extracts token from an Authorization header.
func BearerToken(authHeader string) (string, bool) {
	raw := strings.TrimSpace(authHeader)
	if raw == "" {
		return "", false
	}
	const prefix = "Bearer "
	if !strings.HasPrefix(raw, prefix) {
		return "", false
	}
	token := strings.TrimSpace(strings.TrimPrefix(raw, prefix))
	if token == "" {
		return "", false
	}
	return token, true
}

// BearerMatches checks whether an Authorization header carries expectedToken.
func BearerMatches(authHeader, expectedToken string) bool {
	provided, ok := BearerToken(authHeader)
	if !ok {
		return false
	}
	return hmac.Equal([]byte(provided), []byte(strings.TrimSpace(expectedToken)))
}

// Sign adds a signature to a value that a cookie carries. The purpose is part
// of the signature, so a value from one cookie does not count in another.
func Sign(secret, purpose, value string) string {
	signature := sign(secret, []byte(purpose+"\n"+value))
	return value + "." + base64.RawURLEncoding.EncodeToString(signature)
}

// Verify returns the value of Sign when its signature is good.
func Verify(secret, purpose, signed string) (string, bool) {
	value, encoded, ok := strings.Cut(strings.TrimSpace(signed), ".")
	if !ok || value == "" {
		return "", false
	}
	signature, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || !hmac.Equal(signature, sign(secret, []byte(purpose+"\n"+value))) {
		return "", false
	}
	return value, true
}

// VerifyGitHubSignature verifies X-Hub-Signature-256 against request body.
func VerifyGitHubSignature(secret, signatureHeader string, body []byte) bool {
	raw := strings.TrimSpace(signatureHeader)
	if !strings.HasPrefix(raw, "sha256=") {
		return false
	}
	receivedHex := strings.TrimSpace(strings.TrimPrefix(raw, "sha256="))
	if receivedHex == "" {
		return false
	}
	received, err := hex.DecodeString(receivedHex)
	if err != nil {
		return false
	}
	expected := sign(secret, body)
	return hmac.Equal(received, expected)
}

func sign(secret string, payload []byte) []byte {
	mac := hmac.New(sha256.New, []byte(strings.TrimSpace(secret)))
	_, _ = mac.Write(payload)
	return mac.Sum(nil)
}
