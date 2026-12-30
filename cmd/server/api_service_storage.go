package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

type storageVolume struct {
	EnvironmentID string `json:"environment_id"`
	// SizeBytes is left out when Docker did not say it.
	SizeBytes *int64 `json:"size_bytes,omitempty"`
}

type storageFolder struct {
	repository.AppStorage
	// Volumes are the environments that have files. Others get theirs at their
	// next deploy.
	Volumes []storageVolume `json:"volumes"`
}

// handleServiceStorage serves /api/services/:id/storage and /storage/:folder.
func (s *server) handleServiceStorage(w http.ResponseWriter, r *http.Request, service repository.Service, folderID string) {
	if service.ServiceType != "application" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "service_type_not_deployable"})
		return
	}
	switch {
	case r.Method == http.MethodGet && folderID == "":
		folders, err := s.storageFolders(r.Context(), service.ID)
		if err != nil {
			s.requestLog(r).Error("read app storage failed", "service_id", service.ID, "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "storage_read_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"folders": folders})
	case r.Method == http.MethodPost && folderID == "":
		var in struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
			return
		}
		path, err := platformservices.CleanStoragePath(in.Path)
		if err != nil {
			writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": err.Error()})
			return
		}
		folder, err := s.store.AddAppStorage(r.Context(), service.ID, path)
		if errors.Is(err, repository.ErrDuplicateStorage) {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": err.Error()})
			return
		}
		if err != nil {
			s.requestLog(r).Error("add app storage failed", "service_id", service.ID, "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "storage_save_failed"})
			return
		}
		s.recordStorageEvent(r, service, "Storage folder added", folder.Path)
		writeJSON(w, http.StatusCreated, map[string]any{"folder": storageFolder{AppStorage: folder, Volumes: []storageVolume{}}})
	case r.Method == http.MethodDelete && folderID != "":
		s.handleStorageDelete(w, r, service, folderID)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

func (s *server) handleStorageDelete(w http.ResponseWriter, r *http.Request, service repository.Service, folderID string) {
	folders, err := s.store.ListAppStorage(r.Context(), service.ID)
	if err == nil {
		err = s.store.RemoveAppStorage(r.Context(), service.ID, folderID)
	}
	if errors.Is(err, repository.ErrStorageNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": err.Error()})
		return
	}
	if err != nil {
		s.requestLog(r).Error("remove app storage failed", "service_id", service.ID, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "storage_save_failed"})
		return
	}
	for _, folder := range folders {
		if folder.ID == folderID {
			s.recordStorageEvent(r, service, "Storage folder removed", folder.Path)
		}
	}
	// An app that runs still has the folder. Its files go after the next deploy.
	if _, err := platformservices.RemoveDeletedAppVolumes(r.Context(), s.log, s.store, s.dockerClient); err != nil {
		s.requestLog(r).Warn("delete removed app storage failed", "service_id", service.ID, "error", err)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *server) storageFolders(ctx context.Context, serviceID string) ([]storageFolder, error) {
	saved, err := s.store.ListAppStorage(ctx, serviceID)
	if err != nil {
		return nil, err
	}
	volumes, err := s.store.ListAppVolumes(ctx, serviceID)
	if err != nil {
		return nil, err
	}
	sizes := map[string]int64{}
	if len(volumes) > 0 && s.dockerClient != nil {
		// Docker counts every file, so a large volume can take a while. The page
		// is still useful without the sizes.
		usageCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if usage, err := docker.AppVolumeUsage(usageCtx, s.dockerClient); err == nil {
			sizes = usage
		} else {
			s.log.Warn("read size of app storage failed", "error", err)
		}
	}
	folders := make([]storageFolder, 0, len(saved))
	for _, folder := range saved {
		item := storageFolder{AppStorage: folder, Volumes: []storageVolume{}}
		for _, volume := range volumes {
			if volume.StorageID != folder.ID {
				continue
			}
			entry := storageVolume{EnvironmentID: volume.EnvironmentID}
			if size, known := sizes[volume.Name]; known {
				entry.SizeBytes = &size
			}
			item.Volumes = append(item.Volumes, entry)
		}
		folders = append(folders, item)
	}
	return folders, nil
}

func (s *server) recordStorageEvent(r *http.Request, service repository.Service, message, path string) {
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "configuration", Status: "updated", Actor: "operator", Message: message, Detail: path})
}
