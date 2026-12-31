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
	"strings"
	"time"
)

// Unpack writes the files of an archive next to the files of the app, which
// can still run. Swap puts them in place.
// Files of folders that are not in the list are left out.
func Unpack(in io.Reader, folders []Folder) error {
	roots := map[string]*os.Root{}
	for _, folder := range folders {
		if err := os.RemoveAll(filepath.Join(folder.Dir, stagingDir)); err != nil {
			return err
		}
	}
	defer func() {
		for _, root := range roots {
			_ = root.Close()
		}
	}()
	archive := tar.NewReader(in)
	for {
		header, err := archive.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("read the archive: %w", err)
		}
		folder, inside, found := folderOf(folders, header.Name)
		if !found {
			continue
		}
		root := roots[folder.Path]
		if root == nil {
			dir := filepath.Join(folder.Dir, stagingDir, "new")
			if err := os.MkdirAll(dir, 0o700); err != nil {
				return err
			}
			if root, err = os.OpenRoot(dir); err != nil {
				return err
			}
			roots[folder.Path] = root
		}
		if err := unpackEntry(root, inside, header, archive); err != nil {
			return fmt.Errorf("write %s: %w", header.Name, err)
		}
	}
	// Bytes after the end of the archive would leave the sender waiting.
	_, err := io.Copy(io.Discard, in)
	return err
}

// folderOf finds the folder of a name in the archive. A folder can be inside
// another one, so the longest path wins.
func folderOf(folders []Folder, name string) (folder Folder, inside string, found bool) {
	name = strings.TrimSuffix(name, "/")
	for _, candidate := range folders {
		rest, ok := strings.CutPrefix(name+"/", candidate.name()+"/")
		if ok && (!found || len(candidate.Path) > len(folder.Path)) {
			folder, inside, found = candidate, path.Clean(rest), true
		}
	}
	return folder, inside, found
}

func unpackEntry(root *os.Root, name string, header *tar.Header, content io.Reader) error {
	name = filepath.FromSlash(name)
	mode := header.FileInfo().Mode()
	switch header.Typeflag {
	case tar.TypeDir:
		if name != "." {
			if err := root.Mkdir(name, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
				return err
			}
		}
	case tar.TypeSymlink:
		if err := root.Symlink(header.Linkname, name); err != nil {
			return err
		}
		return setOwner(root, name, header)
	case tar.TypeReg:
		file, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(file, content)
		if err == nil {
			// The swap deletes the old files, so the new ones must be on disk.
			err = file.Sync()
		}
		if err := errors.Join(err, file.Close()); err != nil {
			return err
		}
	default:
		return nil
	}
	// A new owner clears some bits of the mode, so the mode comes last.
	if err := setOwner(root, name, header); err != nil {
		return err
	}
	if err := root.Chmod(name, mode.Perm()|mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky)); err != nil {
		return err
	}
	return root.Chtimes(name, time.Time{}, header.ModTime)
}

func setOwner(root *os.Root, name string, header *tar.Header) error {
	if os.Geteuid() != 0 {
		return nil
	}
	return root.Lchown(name, header.Uid, header.Gid)
}

// Swap replaces the files of each folder with the files from Unpack. The app
// must be stopped. A folder that was not in the archive stays as it is.
func Swap(folders []Folder) error {
	for _, folder := range folders {
		if err := swapFolder(folder.Dir); err != nil {
			return fmt.Errorf("replace %s: %w", folder.Path, err)
		}
	}
	return nil
}

func swapFolder(dir string) error {
	staging := filepath.Join(dir, stagingDir)
	fresh, old := filepath.Join(staging, "new"), filepath.Join(staging, "old")
	info, err := os.Stat(fresh)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := os.Mkdir(old, 0o700); err != nil {
		return err
	}
	if err := moveAll(dir, old); err != nil {
		return errors.Join(err, moveAll(old, dir))
	}
	if err := moveAll(fresh, dir); err != nil {
		return errors.Join(err, moveAll(dir, fresh), moveAll(old, dir))
	}
	if err := copyOwner(info, dir); err != nil {
		return err
	}
	return os.RemoveAll(staging)
}

func moveAll(from, to string) error {
	entries, err := os.ReadDir(from)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Name() == stagingDir {
			continue
		}
		if err := os.Rename(filepath.Join(from, entry.Name()), filepath.Join(to, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

// Clean removes what an Unpack left behind that did not get to its end.
func Clean(folders []Folder) error {
	var failures []error
	for _, folder := range folders {
		failures = append(failures, os.RemoveAll(filepath.Join(folder.Dir, stagingDir)))
	}
	return errors.Join(failures...)
}
