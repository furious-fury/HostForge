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

// StorageFolder is a folder of an app with the facts that a list shows.
type StorageFolder struct {
	AppStorage
	ServiceID       string `json:"service_id"`
	ServiceName     string `json:"service_name"`
	ApplicationID   string `json:"application_id"`
	ApplicationName string `json:"application_name"`
	// EnvironmentID is where the settings of the app open: an environment
	// where the app is live, if there is one.
	EnvironmentID string `json:"environment_id"`
	// Volumes are the environments that have the folder. Others get it with
	// their next deploy.
	Volumes []StorageVolume `json:"volumes"`
}

type StorageVolume struct {
	Name            string `json:"-"`
	EnvironmentID   string `json:"environment_id"`
	EnvironmentName string `json:"environment_name"`
	// SizeBytes is left out when Docker did not say it.
	SizeBytes *int64 `json:"size_bytes,omitempty"`
}

// ListStorageFolders returns the folders of one app, or of every app when
// serviceID is empty.
func (s *Store) ListStorageFolders(ctx context.Context, serviceID string) ([]StorageFolder, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT f.id,f.path,f.created_at,s.id,s.name,a.id,a.name,
		       COALESCE((
		           SELECT b.environment_id FROM service_environments b
		           JOIN environments e ON e.id=b.environment_id
		           WHERE b.service_id=s.id
		           ORDER BY b.active_deployment_id<>'' DESC,e.kind<>'production',e.created_at,e.id LIMIT 1
		       ),''),
		       COALESCE(v.name,''),COALESCE(e.id,''),COALESCE(e.name,'')
		FROM service_storage f
		JOIN services s ON s.id=f.service_id
		JOIN applications a ON a.id=s.application_id
		LEFT JOIN app_volumes v ON v.storage_id=f.id
		LEFT JOIN environments e ON e.id=v.environment_id
		WHERE ?1='' OR s.id=?1
		ORDER BY a.name COLLATE NOCASE,a.id,s.name COLLATE NOCASE,s.id,f.path,e.kind<>'production',e.created_at,e.id`, serviceID)
	if err != nil {
		return nil, fmt.Errorf("list storage folders: %w", err)
	}
	defer rows.Close()
	folders := []StorageFolder{}
	for rows.Next() {
		var folder StorageFolder
		var volume StorageVolume
		var created string
		if err := rows.Scan(&folder.ID, &folder.Path, &created, &folder.ServiceID, &folder.ServiceName, &folder.ApplicationID, &folder.ApplicationName,
			&folder.EnvironmentID, &volume.Name, &volume.EnvironmentID, &volume.EnvironmentName); err != nil {
			return nil, fmt.Errorf("scan storage folder: %w", err)
		}
		if len(folders) == 0 || folders[len(folders)-1].ID != folder.ID {
			folder.CreatedAt = parseTime(created)
			folder.Volumes = []StorageVolume{}
			folders = append(folders, folder)
		}
		if volume.EnvironmentID != "" {
			last := &folders[len(folders)-1]
			last.Volumes = append(last.Volumes, volume)
		}
	}
	return folders, rows.Err()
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

// RemovedAppVolumes returns the volumes whose folder, app or project was
// deleted.
func (s *Store) RemovedAppVolumes(ctx context.Context) ([]AppVolume, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT name,storage_id,environment_id FROM app_volumes
		WHERE storage_id NOT IN (SELECT id FROM service_storage) OR environment_id NOT IN (SELECT id FROM environments)
		ORDER BY name`)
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
