package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

// handleStorage lists the folders of every app.
func (s *server) handleStorage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	s.writeStorageFolders(w, r, "")
}

func (s *server) writeStorageFolders(w http.ResponseWriter, r *http.Request, serviceID string) {
	folders, err := s.storageFolders(r.Context(), serviceID)
	if err != nil {
		s.requestLog(r).Error("read app storage failed", "service_id", serviceID, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "storage_read_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"folders": folders})
}

// handleServiceStorage serves /api/services/:id/storage and /storage/:folder.
func (s *server) handleServiceStorage(w http.ResponseWriter, r *http.Request, service repository.Service, folderID string) {
	if service.ServiceType != "application" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "service_type_not_deployable"})
		return
	}
	switch {
	case r.Method == http.MethodGet && folderID == "":
		s.writeStorageFolders(w, r, service.ID)
	case r.Method == http.MethodPost && folderID == "":
		var in struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
			return
		}
		if service.DeployRuntime == platformservices.ComposeRuntime {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "storage_in_compose_file"})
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
		writeJSON(w, http.StatusCreated, map[string]any{"folder": folder})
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

// storageFolders adds the sizes. An empty serviceID means every app.
func (s *server) storageFolders(ctx context.Context, serviceID string) ([]repository.StorageFolder, error) {
	folders, err := s.store.ListStorageFolders(ctx, serviceID)
	if err != nil {
		return nil, err
	}
	hasVolume := func(folder repository.StorageFolder) bool { return len(folder.Volumes) > 0 }
	if s.dockerClient == nil || !slices.ContainsFunc(folders, hasVolume) {
		return folders, nil
	}
	// Docker counts every file, so a large volume can take a while. The page is
	// still useful without the sizes.
	usageCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	sizes, err := docker.AppVolumeUsage(usageCtx, s.dockerClient)
	if err != nil {
		s.log.Warn("read size of app storage failed", "error", err)
		return folders, nil
	}
	for _, folder := range folders {
		for i, volume := range folder.Volumes {
			if size, known := sizes[volume.Name]; known {
				folder.Volumes[i].SizeBytes = &size
			}
		}
	}
	return folders, nil
}

func (s *server) recordStorageEvent(r *http.Request, service repository.Service, message, path string) {
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "configuration", Status: "updated", Actor: "operator", Message: message, Detail: path})
}
