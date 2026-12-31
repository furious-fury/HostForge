package appfiles

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

var errNotADatabase = errors.New("not a usable SQLite database")

const databaseHeader = "SQLite format 3\x00"

func isDatabase(file io.ReaderAt) bool {
	header := make([]byte, len(databaseHeader))
	_, err := file.ReadAt(header, 0)
	return err == nil && string(header) == databaseHeader
}

// copyDatabase makes a copy of a database that other programs use now, and
// returns its path. SQLite takes the lock that the app respects too.
func copyDatabase(file string) (copied string, err error) {
	target, err := os.CreateTemp("", "database-*")
	if err != nil {
		return "", err
	}
	if err := target.Close(); err != nil {
		return "", err
	}
	defer func() {
		if err != nil {
			_ = os.Remove(target.Name())
		}
	}()
	// The path can have a ? or a #, so it must be a real address.
	source := url.URL{Scheme: "file", Path: filepath.ToSlash(file), RawQuery: "mode=rw&_pragma=busy_timeout(30000)"}
	if filepath.VolumeName(file) != "" {
		source.Path = "/" + source.Path
	}
	db, err := sql.Open("sqlite", source.String())
	if err != nil {
		return "", err
	}
	defer db.Close()
	conn, err := db.Conn(context.Background())
	if err != nil {
		return "", databaseError(err)
	}
	defer conn.Close()
	err = conn.Raw(func(driver any) error {
		backup, err := driver.(interface {
			NewBackup(string) (*sqlite.Backup, error)
		}).NewBackup(target.Name())
		if err != nil {
			return err
		}
		// All pages in one step: a step that ends early starts again after
		// each write of the app.
		_, err = backup.Step(-1)
		return errors.Join(err, backup.Finish())
	})
	if err != nil {
		return "", databaseError(err)
	}
	return target.Name(), nil
}

func databaseError(err error) error {
	var failure *sqlite.Error
	if errors.As(err, &failure) {
		switch failure.Code() & 0xff {
		case sqlite3.SQLITE_NOTADB, sqlite3.SQLITE_CORRUPT:
			return fmt.Errorf("%w: %v", errNotADatabase, err)
		case sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED:
			return errors.New("the app keeps it locked")
		}
	}
	return err
}
