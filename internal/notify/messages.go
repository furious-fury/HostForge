package notify

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

// The kinds of messages that a channel can get. A channel that gets a problem
// also gets the message that it is over.
const (
	DeployFailed = "deploy_failed"
	DeployWorked = "deploy_worked"
	AppCrashed   = "app_crashed"
	BackupFailed = "backup_failed"
	JobFailed    = "job_failed"
	DiskLow      = "disk_low"
)

var kinds = []string{DeployFailed, AppCrashed, BackupFailed, JobFailed, DiskLow, DeployWorked}

// ValidMessages reports whether every kind is known, and none is there twice.
func ValidMessages(list []string) bool {
	for index, kind := range list {
		if !slices.Contains(kinds, kind) || slices.Contains(list[:index], kind) {
			return false
		}
	}
	return true
}

// Why a deploy failed, in the words of the dashboard: web/src/lib/deployments.ts.
var deployReasons = map[string]string{
	"clone_failed":                       "HostForge could not get the code from GitHub.",
	"commit_checkout_failed":             "HostForge could not get this version of the code from GitHub.",
	"git_auth_prepare_failed":            "HostForge could not get the code from GitHub.",
	"invalid_root_directory":             "The root folder is not a folder of the repository.",
	"railpack_build_failed":              "The build stopped.",
	"health_check_failed":                "The app started but did not answer on its health path.",
	"pre_deploy_failed":                  "The command before the deploy failed.",
	"run_container_failed":               "The app did not start.",
	"app_storage_failed":                 "The server could not prepare the storage of the app.",
	"database_binding_variable_conflict": "A database and a variable use the same name.",
	"low_disk_space":                     "There is not enough free space to build.",
	"interrupted":                        "HostForge stopped before this deploy ended.",
}

type eventStore interface {
	GetServiceDeployment(context.Context, string) (models.Deployment, error)
	LastEventResult(ctx context.Context, eventType, messageStart, serviceID, environmentID string, before int64) (repository.EventResult, error)
}

const databaseBackupMessage = "Database backup "

// backupMessageOf returns what the message of a backup result starts with. It
// is empty for other events.
func backupMessageOf(event repository.ListedPlatformEvent) string {
	if event.Status != "failed" && event.Status != "success" {
		return ""
	}
	switch {
	case event.EventType == "database_operation" && strings.HasPrefix(event.Message, databaseBackupMessage):
		return databaseBackupMessage
	case event.EventType == services.FileBackupEvent:
		return services.FileBackupMessage
	}
	return ""
}

// messageAbout turns an event into a message and its kind. The kind is empty
// when nobody needs a message about the event.
func messageAbout(ctx context.Context, store eventStore, event repository.ListedPlatformEvent) (string, repository.QueuedNotification, error) {
	none := repository.QueuedNotification{}
	if event.ServiceID != "" && event.ServiceType == "" {
		// The service is deleted, so there is nothing to look at any more.
		return "", none, nil
	}
	place := placeOf(event)
	switch {
	case event.EventType == "deployment" && (event.Status == models.DeploymentFailed || event.Status == models.DeploymentSuccess):
		deployment, err := store.GetServiceDeployment(ctx, event.DeploymentID)
		if err != nil {
			return "", none, err
		}
		message := repository.QueuedNotification{Path: servicePath(event) + "/deployments/" + event.DeploymentID}
		if event.Status == models.DeploymentSuccess {
			message.Title, message.Text, message.Good = "Deployed: "+place, commitLine(deployment), true
			return DeployWorked, message, nil
		}
		reason := deployReasons[deployment.ErrorMessage]
		if reason == "" {
			reason = "The build log says why."
		}
		message.Title, message.Text = "Deploy failed: "+place, strings.TrimSpace(reason+"\n"+commitLine(deployment))
		return DeployFailed, message, nil

	case backupMessageOf(event) != "":
		// One message when backups start to fail, and one when they work again.
		last, err := store.LastEventResult(ctx, event.EventType, backupMessageOf(event), event.ServiceID, event.EnvironmentID, event.ID)
		if err != nil || last.Failed == (event.Status == "failed") {
			return "", none, err
		}
		message := repository.QueuedNotification{Path: servicePath(event) + "/backups"}
		if event.Status == "success" {
			message.Title, message.Good = "Backups work again: "+place, true
			return BackupFailed, message, nil
		}
		message.Title = "Backup failed: " + place
		message.Text = "The Backups page of the service says why. HostForge tells you when a backup works again."
		return BackupFailed, message, nil

	case event.EventType == services.ScheduledJobEvent && (event.Status == "failed" || event.Status == "success"):
		// The event itself only comes when the result changes.
		message := repository.QueuedNotification{Title: event.Message + ": " + place, Good: event.Status == "success", Path: servicePath(event) + "/jobs"}
		if event.Status == "failed" {
			message.Text = "The Jobs page of the app has the output. HostForge tells you when the job works again."
		}
		return JobFailed, message, nil

	case event.EventType == services.AppHealthEvent:
		return AppCrashed, repository.QueuedNotification{
			Title: event.Message + ": " + place, Text: event.Detail, Good: event.Status == "success", Path: servicePath(event) + "/logs",
		}, nil

	case event.EventType == services.ServerDiskEvent:
		return DiskLow, repository.QueuedNotification{Title: event.Message, Text: event.Detail, Good: event.Status == "success", Path: "/health"}, nil
	}
	return "", none, nil
}

func placeOf(event repository.ListedPlatformEvent) string {
	return fmt.Sprintf("%s / %s (%s)", event.ApplicationName, event.ServiceName, strings.ToLower(event.EnvironmentName))
}

func servicePath(event repository.ListedPlatformEvent) string {
	return "/projects/" + event.ApplicationID + "/" + event.EnvironmentID + "/" + event.ServiceID
}

func commitLine(deployment models.Deployment) string {
	if len(deployment.CommitHash) < 7 {
		return ""
	}
	return strings.TrimSuffix("Commit "+deployment.CommitHash[:7]+": "+deployment.CommitMessage, ": ")
}
