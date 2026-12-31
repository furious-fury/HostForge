package services

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"math/rand/v2"
	"strings"
	"testing"
	"time"

	backupstorage "github.com/furious-fury/HostForge/internal/backups"
)

func TestUploadEncryptedKeepsTheData(t *testing.T) {
	key, err := backupstorage.GenerateDataKey()
	if err != nil {
		t.Fatal(err)
	}
	var stored bytes.Buffer
	checksum, size, err := uploadEncrypted(t.Context(), key,
		func(_ context.Context, out io.Writer) error { _, err := io.WriteString(out, "rows"); return err },
		func(_ context.Context, in io.Reader) error { _, err := io.Copy(&stored, in); return err })
	if err != nil {
		t.Fatal(err)
	}
	if sum := sha256.Sum256(stored.Bytes()); checksum != hex.EncodeToString(sum[:]) || size != int64(stored.Len()) {
		t.Errorf("checksum %s and size %d do not describe the stored object", checksum, size)
	}
	var plain bytes.Buffer
	if err := backupstorage.DecryptAndDecompress(t.Context(), &stored, &plain, key); err != nil || plain.String() != "rows" {
		t.Errorf("read back %q, %v", plain.String(), err)
	}
}

// A bucket that stops answering in the middle once left the backup waiting
// forever, and every later backup of that database with it.
func TestUploadEncryptedEndsWhenAPartFails(t *testing.T) {
	key, err := backupstorage.GenerateDataKey()
	if err != nil {
		t.Fatal(err)
	}
	endless := func(ctx context.Context, out io.Writer) error {
		// Random, so that it does not shrink to nothing.
		noise := rand.NewChaCha8([32]byte{})
		_, err := io.Copy(out, noise)
		return err
	}
	readAll := func(_ context.Context, in io.Reader) error { _, err := io.Copy(io.Discard, in); return err }
	for name, test := range map[string]struct {
		produce func(context.Context, io.Writer) error
		put     func(context.Context, io.Reader) error
		want    string
	}{
		"the upload breaks": {endless, func(_ context.Context, in io.Reader) error {
			_, _ = io.CopyN(io.Discard, in, 1000)
			return errors.New("bucket is gone")
		}, "bucket is gone"},
		"the dump breaks": {func(_ context.Context, out io.Writer) error {
			_, _ = io.WriteString(out, "half")
			return errors.New("dump stopped")
		}, readAll, "dump stopped"},
	} {
		t.Run(name, func(t *testing.T) {
			ended := make(chan error, 1)
			go func() {
				_, _, err := uploadEncrypted(context.Background(), key, test.produce, test.put)
				ended <- err
			}()
			select {
			case err := <-ended:
				if err == nil || !strings.Contains(err.Error(), test.want) {
					t.Errorf("error = %v, want %q", err, test.want)
				}
			case <-time.After(10 * time.Second):
				t.Fatal("it still waits")
			}
		})
	}
}
