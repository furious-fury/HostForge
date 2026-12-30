package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	ErrDuplicateStorage = errors.New("duplicate_storage_path")
	ErrStorageNotFound  = errors.New("storage_not_found")
)

// AppStorage is a folder of an app that keeps its files after a deploy.
type AppStorage struct {
	ID        string    `json:"id"`
	Path      string    `json:"path"`
	CreatedAt time.Time `json:"created_at"`
}

// AppVolume is the Docker volume with the files of one folder in one
// environment.
type AppVolume struct {
	Name          string
	StorageID     string
	EnvironmentID string
}

func (s *Store) ListAppStorage(ctx context.Context, serviceID string) ([]AppStorage, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,path,created_at FROM service_storage WHERE service_id=? ORDER BY path`, serviceID)
	if err != nil {
		return nil, fmt.Errorf("list app storage: %w", err)
	}
	defer rows.Close()
	folders := []AppStorage{}
	for rows.Next() {
		var folder AppStorage
		var created string
		if err := rows.Scan(&folder.ID, &folder.Path, &created); err != nil {
			return nil, fmt.Errorf("scan app storage: %w", err)
		}
		folder.CreatedAt = parseTime(created)
		folders = append(folders, folder)
	}
	return folders, rows.Err()
}

func (s *Store) AddAppStorage(ctx context.Context, serviceID, path string) (AppStorage, error) {
	folder := AppStorage{ID: newID(), Path: path, CreatedAt: time.Now().UTC()}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO service_storage(id,service_id,path,created_at) VALUES(?,?,?,?)`,
		folder.ID, serviceID, folder.Path, folder.CreatedAt.Format(time.RFC3339)); err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return AppStorage{}, ErrDuplicateStorage
		}
		return AppStorage{}, fmt.Errorf("add app storage: %w", err)
	}
	return folder, nil
}

// RemoveAppStorage forgets a folder. Its volumes then show up in
// RemovedAppVolumes.
func (s *Store) RemoveAppStorage(ctx context.Context, serviceID, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM service_storage WHERE service_id=? AND id=?`, serviceID, id)
	if err != nil {
		return fmt.Errorf("remove app storage: %w", err)
	}
	if removed, _ := result.RowsAffected(); removed == 0 {
		return ErrStorageNotFound
	}
	return nil
}

// SaveAppVolume records a volume. Call it before the volume exists, so that no
// volume can be left behind unknown.
func (s *Store) SaveAppVolume(ctx context.Context, volume AppVolume) error {
	if _, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO app_volumes(name,storage_id,environment_id) VALUES(?,?,?)`,
		volume.Name, volume.StorageID, volume.EnvironmentID); err != nil {
		return fmt.Errorf("save app volume: %w", err)
	}
	return nil
}

// ListAppVolumes returns the volumes of an app in all environments.
func (s *Store) ListAppVolumes(ctx context.Context, serviceID string) ([]AppVolume, error) {
	return s.appVolumes(ctx, `WHERE storage_id IN (SELECT id FROM service_storage WHERE service_id=?)`, serviceID)
}

// RemovedAppVolumes returns the volumes whose folder, app or project was
// deleted.
func (s *Store) RemovedAppVolumes(ctx context.Context) ([]AppVolume, error) {
	return s.appVolumes(ctx, `WHERE storage_id NOT IN (SELECT id FROM service_storage) OR environment_id NOT IN (SELECT id FROM environments)`)
}

func (s *Store) appVolumes(ctx context.Context, where string, args ...any) ([]AppVolume, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT name,storage_id,environment_id FROM app_volumes `+where+` ORDER BY name`, args...)
	if err != nil {
		return nil, fmt.Errorf("list app volumes: %w", err)
	}
	defer rows.Close()
	var volumes []AppVolume
	for rows.Next() {
		var volume AppVolume
		if err := rows.Scan(&volume.Name, &volume.StorageID, &volume.EnvironmentID); err != nil {
			return nil, fmt.Errorf("scan app volume: %w", err)
		}
		volumes = append(volumes, volume)
	}
	return volumes, rows.Err()
}

func (s *Store) ForgetAppVolume(ctx context.Context, name string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM app_volumes WHERE name=?`, name); err != nil {
		return fmt.Errorf("forget app volume: %w", err)
	}
	return nil
}
