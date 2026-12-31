// Package appfiles copies the folders of an app to a tar archive and back.
//
// The code runs in a short-lived container that has the volumes of the app:
// HostForge itself may not read the volumes of Docker.
package appfiles

import (
	"archive/tar"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
)

// Folder is a storage folder of an app.
type Folder struct {
	// Path is where the app sees the folder, for example /data. The archive
	// uses it too, without the first slash.
	Path string
	// Dir is where the folder is now.
	Dir string
}

func (f Folder) name() string { return strings.Trim(f.Path, "/") }

// stagingDir holds the files of a restore until they are complete.
const stagingDir = ".hostforge-restore"

// Pack writes all files of the folders to a tar archive while the app runs.
// SQLite databases are copied with SQLite itself, so the copy is whole.
func Pack(out io.Writer, folders []Folder) error {
	archive := tar.NewWriter(out)
	for _, folder := range folders {
		if err := packFolder(archive, folder, folders); err != nil {
			return fmt.Errorf("copy %s: %w", folder.Path, err)
		}
	}
	return archive.Close()
}

func packFolder(archive *tar.Writer, folder Folder, all []Folder) error {
	// The files that SQLite keeps next to a database. The copy has their data.
	parts := map[string]bool{}
	return filepath.WalkDir(folder.Dir, func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			if file != folder.Dir && errors.Is(err, fs.ErrNotExist) {
				// The app deleted it in the meantime.
				return nil
			}
			return err
		}
		inside, err := filepath.Rel(folder.Dir, file)
		if err != nil {
			return err
		}
		name := path.Join(folder.name(), filepath.ToSlash(inside))
		if entry.IsDir() && (inside == stagingDir || inside != "." && isFolder(all, name)) {
			return filepath.SkipDir
		}
		if parts[file] {
			return nil
		}
		info, err := entry.Info()
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		switch {
		case info.IsDir():
			return writeHeader(archive, info, name+"/", "")
		case info.Mode()&fs.ModeSymlink != 0:
			target, err := os.Readlink(file)
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			return writeHeader(archive, info, name, target)
		case !info.Mode().IsRegular():
			// Sockets and pipes hold no data.
			return nil
		}
		database, err := packFile(archive, file, name)
		if database {
			for _, suffix := range []string{"-wal", "-shm", "-journal"} {
				parts[file+suffix] = true
			}
		}
		return err
	})
}

func isFolder(folders []Folder, name string) bool {
	return slices.ContainsFunc(folders, func(folder Folder) bool { return folder.name() == name })
}

func writeHeader(archive *tar.Writer, info fs.FileInfo, name, link string) error {
	header, err := tar.FileInfoHeader(info, link)
	if err != nil {
		return err
	}
	// Only the numbers count: the app has its own list of users.
	header.Name, header.Uname, header.Gname = name, "", ""
	return archive.WriteHeader(header)
}

// packFile reports whether the file is a SQLite database.
func packFile(archive *tar.Writer, file, name string) (database bool, err error) {
	source, err := os.Open(file)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer source.Close()
	info, err := source.Stat()
	if err != nil {
		return false, err
	}
	content, size := source, info.Size()
	if database = isDatabase(source); database {
		snapshot, err := copyDatabase(file)
		switch {
		case errors.Is(err, errNotADatabase):
			// It only looks like one, or it is broken. A plain copy is the best
			// there is, with the files next to it.
			database = false
		case err != nil:
			return true, fmt.Errorf("copy the SQLite database %s: %w", name, err)
		default:
			defer os.Remove(snapshot)
			copied, err := os.Open(snapshot)
			if err != nil {
				return true, err
			}
			defer copied.Close()
			copiedInfo, err := copied.Stat()
			if err != nil {
				return true, err
			}
			content, size = copied, copiedInfo.Size()
		}
	}
	header, err := tar.FileInfoHeader(info, "")
	if err != nil {
		return database, err
	}
	header.Name, header.Uname, header.Gname, header.Size = name, "", "", size
	if err := archive.WriteHeader(header); err != nil {
		return database, err
	}
	// The archive already says how long the file is, but the app can change it
	// now. What is added waits for the next backup. What is gone becomes zeros.
	written, err := io.Copy(archive, io.NewSectionReader(content, 0, size))
	if err != nil {
		return database, err
	}
	_, err = io.CopyN(archive, zeros{}, size-written)
	return database, err
}

type zeros struct{}

func (zeros) Read(value []byte) (int, error) {
	clear(value)
	return len(value), nil
}
