package services

import (
	"errors"
	"fmt"
	"testing"

	"github.com/furious-fury/HostForge/internal/compose"
)

func TestFirstPublicCode_nested(t *testing.T) {
	inner := ErrCode("inner_code", errors.New("boom"))
	outer := ErrCode("outer_code", fmt.Errorf("wrap: %w", inner))
	if got := FirstPublicCode(outer); got != "inner_code" {
		t.Fatalf("FirstPublicCode: got %q", got)
	}
	if got := PublicCode(outer); got != "outer_code" {
		t.Fatalf("PublicCode: got %q", got)
	}
}

func TestFirstPublicCode_plain(t *testing.T) {
	if got := FirstPublicCode(errors.New("plain")); got != "internal_error" {
		t.Fatalf("got %q", got)
	}
}

// Go cannot use every error as a map key. A list of problems is one that it
// cannot, and a refused Compose file is such a list.
func TestFirstPublicCodeAcceptsAListOfProblems(t *testing.T) {
	refused := ErrCode("compose_file_refused", compose.Problems{{Message: "no"}})
	if got := FirstPublicCode(fmt.Errorf("deploy: %w", refused)); got != "compose_file_refused" {
		t.Fatalf("got %q", got)
	}
}
