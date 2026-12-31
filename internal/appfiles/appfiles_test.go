package appfiles

import (
	"archive/tar"
	"bytes"
	"database/sql"
	"errors"
	"io"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, content := range files {
		file := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0o640); err != nil {
			t.Fatal(err)
		}
	}
}

func read(t *testing.T, dir string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(dir, func(file string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		content, err := os.ReadFile(file)
		name, _ := filepath.Rel(dir, file)
		files[filepath.ToSlash(name)] = string(content)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func pack(t *testing.T, folders []Folder) []byte {
	t.Helper()
	var archive bytes.Buffer
	if err := Pack(&archive, folders); err != nil {
		t.Fatal(err)
	}
	return archive.Bytes()
}

func names(t *testing.T, archive []byte) []string {
	t.Helper()
	var names []string
	for reader := tar.NewReader(bytes.NewReader(archive)); ; {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return names
		}
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, header.Name)
	}
}

func TestAnArchiveBringsTheFilesBack(t *testing.T) {
	data, media := t.TempDir(), t.TempDir()
	// /data/media is a folder of its own. Docker leaves an empty one in /data.
	folders := []Folder{{Path: "/data", Dir: data}, {Path: "/data/media", Dir: media}}
	before := map[string]string{"notes.txt": "one", "deep/er/a #1%.txt": "two", "empty": "", "fake.db": databaseHeader + "not really"}
	write(t, data, before)
	write(t, media, map[string]string{"cat.png": "cat"})
	write(t, data, map[string]string{stagingDir + "/new/left": "from a restore that broke"})
	if err := os.MkdirAll(filepath.Join(data, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	linked := os.Symlink("notes.txt", filepath.Join(data, "link")) == nil
	archive := pack(t, folders)
	for _, name := range names(t, archive) {
		if strings.Contains(name, stagingDir) {
			t.Errorf("the archive has %s", name)
		}
	}

	if err := os.RemoveAll(filepath.Join(data, "deep")); err != nil {
		t.Fatal(err)
	}
	write(t, data, map[string]string{"notes.txt": "changed", "new.txt": "later"})
	write(t, media, map[string]string{"dog.png": "dog"})
	if err := Unpack(bytes.NewReader(archive), folders); err != nil {
		t.Fatal(err)
	}
	if got := read(t, data)["notes.txt"]; got != "changed" {
		t.Errorf("the app sees %q before the swap", got)
	}
	if err := Swap(folders); err != nil {
		t.Fatal(err)
	}
	if got := read(t, data); !maps.Equal(got, before) {
		t.Errorf("files = %q, want %q", got, before)
	}
	if got, want := read(t, media), map[string]string{"cat.png": "cat"}; !maps.Equal(got, want) {
		t.Errorf("media = %q, want %q", got, want)
	}
	if linked {
		if target, err := os.Readlink(filepath.Join(data, "link")); err != nil || target != "notes.txt" {
			t.Errorf("link = %q, %v", target, err)
		}
	}
	if runtime.GOOS != "windows" {
		if info, err := os.Stat(filepath.Join(data, "notes.txt")); err != nil || info.Mode().Perm() != 0o640 {
			t.Errorf("mode = %v, %v", info.Mode(), err)
		}
	}
}

func TestADatabaseInUseIsCopiedWhole(t *testing.T) {
	for _, mode := range []string{"wal", "delete"} {
		t.Run(mode, func(t *testing.T) {
			dir, copied := t.TempDir(), t.TempDir()
			db, err := sql.Open("sqlite", address(dir))
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			db.SetMaxOpenConns(1)
			if _, err := db.Exec("PRAGMA journal_mode=" + mode + "; CREATE TABLE t(v); INSERT INTO t VALUES('saved')"); err != nil {
				t.Fatal(err)
			}
			archive := pack(t, []Folder{{Path: "/data", Dir: dir}})
			if got, want := names(t, archive), []string{"data/", "data/app #1%.db"}; !slices.Equal(got, want) {
				t.Errorf("archive = %q, want %q", got, want)
			}
			target := []Folder{{Path: "/data", Dir: copied}}
			if err := errors.Join(Unpack(bytes.NewReader(archive), target), Swap(target)); err != nil {
				t.Fatal(err)
			}
			restored, err := sql.Open("sqlite", address(copied))
			if err != nil {
				t.Fatal(err)
			}
			defer restored.Close()
			var value string
			if err := restored.QueryRow("SELECT v FROM t").Scan(&value); err != nil || value != "saved" {
				t.Errorf("value = %q, %v", value, err)
			}
		})
	}
}

func TestAnArchiveThatEndsEarlyChangesNothing(t *testing.T) {
	dir := t.TempDir()
	folders := []Folder{{Path: "/data", Dir: dir}}
	write(t, dir, map[string]string{"a": strings.Repeat("a", 5000), "b": "b"})
	archive := pack(t, folders)
	now := map[string]string{"a": "newer"}
	write(t, dir, now)
	if err := os.Remove(filepath.Join(dir, "b")); err != nil {
		t.Fatal(err)
	}
	if err := Unpack(bytes.NewReader(archive[:len(archive)/2]), folders); err == nil {
		t.Error("half an archive was accepted")
	}
	if err := Clean(folders); err != nil {
		t.Fatal(err)
	}
	if got := read(t, dir); !maps.Equal(got, now) {
		t.Errorf("files = %q, want %q", got, now)
	}
}

func TestAFolderThatIsNotInTheArchiveStays(t *testing.T) {
	data, uploads := t.TempDir(), t.TempDir()
	write(t, data, map[string]string{"a": "a"})
	archive := pack(t, []Folder{{Path: "/data", Dir: data}, {Path: "/old", Dir: t.TempDir()}})
	write(t, uploads, map[string]string{"b": "b"})
	now := []Folder{{Path: "/data", Dir: data}, {Path: "/uploads", Dir: uploads}}
	if err := errors.Join(Unpack(bytes.NewReader(archive), now), Swap(now)); err != nil {
		t.Fatal(err)
	}
	if got := read(t, uploads); got["b"] != "b" {
		t.Errorf("uploads = %q", got)
	}
}

func address(dir string) string {
	file := url.URL{Scheme: "file", Path: "/" + strings.TrimPrefix(filepath.ToSlash(dir), "/") + "/app #1%.db"}
	return file.String()
}
