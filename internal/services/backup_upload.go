package services

import (
	"context"
	"io"

	backupstorage "github.com/furious-fury/HostForge/internal/backups"
)

// uploadEncrypted sends what produce writes to put, compressed and encrypted.
// The three run at the same time, so nothing waits on the disk. When one of
// them fails, the others end too.
func uploadEncrypted(ctx context.Context, dataKey []byte, produce func(context.Context, io.Writer) error, put func(context.Context, io.Reader) error) (checksum string, size int64, err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	rawReader, rawWriter := io.Pipe()
	encryptedReader, encryptedWriter := io.Pipe()
	encryptDone := make(chan error, 1)
	go func() {
		var encryptErr error
		checksum, size, encryptErr = backupstorage.CompressAndEncrypt(ctx, rawReader, encryptedWriter, dataKey)
		_ = encryptedWriter.CloseWithError(encryptErr)
		// Without this, produce would wait forever for someone to read.
		_ = rawReader.CloseWithError(encryptErr)
		encryptDone <- encryptErr
	}()
	uploadDone := make(chan error, 1)
	go func() {
		uploadErr := put(ctx, encryptedReader)
		_ = encryptedReader.CloseWithError(uploadErr)
		uploadDone <- uploadErr
	}()
	produceErr := produce(ctx, rawWriter)
	_ = rawWriter.CloseWithError(produceErr)
	encryptErr, uploadErr := <-encryptDone, <-uploadDone
	for _, err := range []error{produceErr, encryptErr, uploadErr} {
		if err != nil {
			return "", 0, err
		}
	}
	return checksum, size, nil
}
