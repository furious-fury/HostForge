package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/appfiles"
	backupstorage "github.com/furious-fury/HostForge/internal/backups"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/workers"
	mobyclient "github.com/moby/moby/client"
)

const (
	FileBackupEvent         = "file_backup"
	FileBackupScheduleEvent = "file_backup_schedule"
	FileRestoreEvent        = "file_restore"
	// FileBackupMessage starts the message of each FileBackupEvent with a result.
	FileBackupMessage = "File backup "
)

// FileBackups backs up the storage folders of apps, and puts backups back.
type FileBackups struct {
	log          *slog.Logger
	cfg          *config.Config
	store        *repository.Store
	sealer       *envcrypt.Sealer
	dockerClient *mobyclient.Client
	// Program is the HostForge program that runs in the containers. They need a
	// Linux program, so this only works on a Linux server.
	Program string
}

func NewFileBackups(log *slog.Logger, cfg *config.Config, store *repository.Store, sealer *envcrypt.Sealer, dockerClient *mobyclient.Client) (*FileBackups, error) {
	program, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("find the HostForge program: %w", err)
	}
	return &FileBackups{log: log, cfg: cfg, store: store, sealer: sealer, dockerClient: dockerClient, Program: program}, nil
}

// BackupHandler makes backups. They do not stop the app, so they do not wait
// for its deploys.
func (f *FileBackups) BackupHandler() workers.Handler {
	return fileOperation{repository.FileBackupOperationKind, func(ctx context.Context, op workers.Operation) error {
		backup, err := f.store.GetFileBackupOfOperation(ctx, op.ID)
		if err != nil {
			return err
		}
		err = f.backUp(ctx, backup)
		f.recordResult(ctx, backup, op, FileBackupEvent, FileBackupMessage, err)
		return err
	}}
}

// RestoreHandler puts backups back. It must run on the runtime of the deploys:
// at a start, that one waits until apps that were stopped run again.
func (f *FileBackups) RestoreHandler() workers.Handler {
	return fileRestoreOperation{f, fileOperation{repository.FileRestoreOperationKind, func(ctx context.Context, op workers.Operation) error {
		restore, err := f.store.GetFileRestore(ctx, op.ID)
		if err != nil {
			return err
		}
		backup, err := f.store.GetFileBackup(ctx, restore.BackupID)
		if err != nil {
			return err
		}
		err = f.restore(ctx, restore, backup)
		f.recordResult(ctx, backup, op, FileRestoreEvent, "File restore ", err)
		return err
	}}}
}

type fileRestoreOperation struct {
	files *FileBackups
	fileOperation
}

// Ready waits for a restore of a database of the app. A restore of its files
// starts the app at the end, and the app would write to the database.
func (o fileRestoreOperation) Ready(ctx context.Context, op workers.Operation) (time.Duration, error) {
	restores, err := restoreReplacesDatabaseOf(ctx, o.files.store, o.files.sealer, op.ServiceID, op.EnvironmentID)
	if err != nil || !restores {
		return 0, err
	}
	return databaseRestoreRetryAfter, nil
}

type fileOperation struct {
	kind   string
	handle func(context.Context, workers.Operation) error
}

func (o fileOperation) Kind() string { return o.kind }

func (o fileOperation) Handle(ctx context.Context, op workers.Operation) error {
	err := o.handle(ctx, op)
	if err == nil || errors.Is(err, context.Canceled) {
		return err
	}
	return &workers.HandlerError{Code: PublicCode(err), Err: err}
}

func (f *FileBackups) recordResult(ctx context.Context, backup repository.FileBackup, op workers.Operation, event, message string, result error) {
	status := "success"
	if result != nil {
		status = "failed"
	}
	if err := f.store.RecordPlatformEvent(context.WithoutCancel(ctx), repository.PlatformEventInput{
		ApplicationID: backup.ApplicationID, ServiceID: backup.ServiceID, EnvironmentID: backup.EnvironmentID,
		EventType: event, Status: status, Actor: op.Actor, Message: message + status, Detail: op.ID,
	}); err != nil {
		f.log.Warn("record file backup event failed", "error", err)
	}
}

// backUp fills a backup that waits, and records why when it cannot.
func (f *FileBackups) backUp(ctx context.Context, backup repository.FileBackup) error {
	finished, err := f.upload(ctx, backup)
	if err == nil {
		if err = f.store.FinishFileBackup(ctx, backup.ID, finished); err != nil {
			f.deleteObject(ctx, backup.DestinationID, finished.ObjectKey)
		}
	}
	if err != nil {
		if failErr := f.store.FailFileBackup(context.WithoutCancel(ctx), backup.ID, PublicCode(err), err.Error()); failErr != nil {
			f.log.Error("record failed file backup", "backup_id", backup.ID, "error", failErr)
		}
		return err
	}
	f.log.Info("file backup completed", "backup_id", backup.ID, "service_id", backup.ServiceID, "environment_id", backup.EnvironmentID, "size", finished.StoredSize)
	return nil
}

func (f *FileBackups) upload(ctx context.Context, backup repository.FileBackup) (repository.FinishedFileBackup, error) {
	none := repository.FinishedFileBackup{}
	volumes, err := f.store.ListFileVolumes(ctx, backup.ServiceID, backup.EnvironmentID)
	if err != nil {
		return none, err
	}
	if len(volumes) == 0 {
		return none, ErrCode("file_backup_no_files", errors.New("the app has no storage folder any more"))
	}
	paths := make([]string, len(volumes))
	for i, volume := range volumes {
		paths[i] = volume.Path
	}
	if err := f.store.StartFileBackup(ctx, backup.ID, paths); err != nil {
		return none, err
	}
	// A SQLite database gets a copy on the disk first.
	if err := requireDatabaseDiskReserve(ctx, f.dockerClient, f.cfg.DataDir, f.cfg.DatabaseMinFreeDiskBytes); err != nil {
		return none, ErrCode("file_backup_disk_full", err)
	}
	destination, bucket, err := OpenBackupBucket(ctx, f.store, f.sealer, backup.DestinationID)
	if err != nil {
		return none, ErrCode("file_backup_bucket_failed", err)
	}
	dataKey, err := backupstorage.GenerateDataKey()
	if err != nil {
		return none, err
	}
	defer clear(dataKey)
	encryptedKey, err := f.sealer.Seal(dataKey)
	if err != nil {
		return none, err
	}
	objectKey := strings.Trim(strings.Join([]string{destination.ObjectPrefix, "app-files", backup.ApplicationID, backup.EnvironmentID, backup.ServiceID,
		time.Now().UTC().Format("2006/01/02"), backup.ID + ".hfbk"}, "/"), "/")

	files := &countingWriter{}
	var copyErr error
	checksum, size, err := uploadEncrypted(ctx, dataKey,
		func(ctx context.Context, out io.Writer) error {
			files.writer = out
			copyErr = f.run(ctx, backup, "pack", volumes, nil, files)
			return copyErr
		},
		func(ctx context.Context, in io.Reader) error {
			return bucket.Put(ctx, objectKey, in, "application/vnd.hostforge.file-backup")
		})
	if err == nil {
		var stored int64
		if stored, err = bucket.Size(ctx, objectKey); err == nil && stored != size {
			err = fmt.Errorf("the bucket has %d bytes instead of %d", stored, size)
		}
	}
	if err != nil {
		f.deleteObject(ctx, backup.DestinationID, objectKey)
		code := "file_backup_upload_failed"
		if copyErr != nil && !files.failed {
			code = "file_backup_copy_failed"
		}
		return none, ErrCode(code, err)
	}
	return repository.FinishedFileBackup{ObjectKey: objectKey, Checksum: checksum, FilesSize: files.size, StoredSize: size, EncryptedKey: encryptedKey}, nil
}

// restore replaces the files of the app. The app only stops for the moment in
// which the new files move into place, after they are complete.
func (f *FileBackups) restore(ctx context.Context, restore repository.FileRestore, backup repository.FileBackup) error {
	safety, err := f.store.GetFileBackup(ctx, restore.SafetyBackupID)
	if err != nil {
		return err
	}
	if safety.Status != "success" {
		f.step(ctx, restore, "safety_backup")
		if err := f.backUp(ctx, safety); err != nil {
			return ErrCode("file_restore_safety_failed", err)
		}
	}
	f.step(ctx, restore, "download")
	volumes, err := f.store.ListFileVolumes(ctx, backup.ServiceID, backup.EnvironmentID)
	if err != nil {
		return err
	}
	volumes = slices.DeleteFunc(volumes, func(volume repository.FileVolume) bool { return !slices.Contains(backup.Folders, volume.Path) })
	if len(volumes) == 0 {
		return ErrCode("file_backup_no_files", errors.New("the app has none of the folders in the backup"))
	}
	// The old and the new files are on the disk at the same time.
	if err := requireDatabaseDiskReserve(ctx, f.dockerClient, f.cfg.DataDir, f.cfg.DatabaseMinFreeDiskBytes+backup.FilesSize); err != nil {
		return ErrCode("file_restore_disk_full", err)
	}
	if err := f.unpack(ctx, backup, volumes); err != nil {
		if cleanErr := f.run(context.WithoutCancel(ctx), backup, "clean", volumes, nil, nil); cleanErr != nil {
			f.log.Warn("remove the files of a failed restore", "backup_id", backup.ID, "error", cleanErr)
		}
		return ErrCode("file_restore_download_failed", err)
	}
	f.step(ctx, restore, "replace")
	resume, err := pauseForStorage(ctx, f.log, f.store, f.dockerClient, backup.ServiceID, backup.EnvironmentID, mountsOf(volumes))
	if err != nil {
		return ErrCode("file_restore_stop_failed", err)
	}
	defer resume()
	// Not to be stopped halfway.
	if err := f.run(context.WithoutCancel(ctx), backup, "swap", volumes, nil, nil); err != nil {
		return ErrCode("file_restore_replace_failed", err)
	}
	f.log.Info("file restore completed", "backup_id", backup.ID, "service_id", backup.ServiceID, "environment_id", backup.EnvironmentID)
	return nil
}

func (f *FileBackups) unpack(ctx context.Context, backup repository.FileBackup, volumes []repository.FileVolume) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	files, writer := io.Pipe()
	readDone := make(chan error, 1)
	go func() {
		err := f.Read(ctx, backup, writer)
		_ = writer.CloseWithError(err)
		readDone <- err
	}()
	err := f.run(ctx, backup, "unpack", volumes, files, nil)
	_ = files.CloseWithError(err)
	// The job already names a problem with the bucket, as the reason why its
	// input ended.
	if readErr := <-readDone; err == nil {
		err = readErr
	}
	return err
}

// Read writes the files of a backup to out as a tar archive. The archive is
// only good when there is no error.
func (f *FileBackups) Read(ctx context.Context, backup repository.FileBackup, out io.Writer) error {
	if backup.Status != "success" {
		return ErrCode("file_backup_unusable", errors.New("the backup has no files"))
	}
	_, bucket, err := OpenBackupBucket(ctx, f.store, f.sealer, backup.DestinationID)
	if err != nil {
		return ErrCode("file_backup_bucket_failed", err)
	}
	dataKey, err := f.sealer.Open(backup.EncryptedKey)
	if err != nil {
		return fmt.Errorf("open the key of the backup: %w", err)
	}
	defer clear(dataKey)
	body, err := bucket.Get(ctx, backup.ObjectKey)
	if err != nil {
		return ErrCode("file_backup_bucket_failed", err)
	}
	defer body.Close()
	hash := sha256.New()
	if err := backupstorage.DecryptAndDecompress(ctx, io.TeeReader(body, hash), out, dataKey); err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != backup.Checksum {
		return errors.New("the backup in the bucket is damaged")
	}
	return nil
}

func (f *FileBackups) run(ctx context.Context, backup repository.FileBackup, action string, volumes []repository.FileVolume, in io.Reader, out io.Writer) error {
	if runtime.GOOS != "linux" {
		return ErrCode("file_backup_needs_linux", errors.New("backups of files need a Linux server"))
	}
	job := docker.AppFilesJob{
		Name: "hostforge-files-" + backup.ServiceID + "-" + backup.EnvironmentID, Program: f.Program,
		Labels: map[string]string{docker.ApplicationIDLabel: backup.ApplicationID, docker.ServiceIDLabel: backup.ServiceID, docker.EnvironmentIDLabel: backup.EnvironmentID},
		In:     in, Out: out,
	}
	var folders []appfiles.Folder
	for i, volume := range volumes {
		dir := "/volumes/" + strconv.Itoa(i)
		folders = append(folders, appfiles.Folder{Path: volume.Path, Dir: dir})
		job.Volumes = append(job.Volumes, docker.VolumeMount{Name: volume.Name, Path: dir})
	}
	job.Args = appfiles.Args(action, folders)
	return docker.RunAppFilesJob(ctx, f.dockerClient, job)
}

func (f *FileBackups) step(ctx context.Context, restore repository.FileRestore, step string) {
	if err := f.store.SetOperationStep(ctx, restore.OperationID, step); err != nil {
		f.log.Warn("record restore step failed", "error", err)
	}
}

func (f *FileBackups) deleteObject(ctx context.Context, destinationID, key string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	_, bucket, err := OpenBackupBucket(ctx, f.store, f.sealer, destinationID)
	if err == nil {
		err = bucket.Delete(ctx, key)
	}
	if err != nil {
		f.log.Warn("delete the object of a failed file backup", "object_key", key, "error", err)
	}
}

// Delete removes a backup from the bucket and from the list.
func (f *FileBackups) Delete(ctx context.Context, id string) (repository.FileBackup, error) {
	backup, err := f.store.StartFileBackupDeletion(ctx, id)
	if err != nil {
		return repository.FileBackup{}, err
	}
	if backup.ObjectKey != "" {
		_, bucket, err := OpenBackupBucket(ctx, f.store, f.sealer, backup.DestinationID)
		if err == nil {
			err = bucket.Delete(ctx, backup.ObjectKey)
		}
		if err != nil {
			return repository.FileBackup{}, ErrCode("file_backup_bucket_failed", err)
		}
	}
	return backup, f.store.DeleteFileBackupRecord(ctx, backup.ID)
}

// Start queues the backups that are due and deletes the old ones.
func (f *FileBackups) Start(ctx context.Context) {
	if f.sealer == nil {
		return
	}
	go every(ctx, time.Minute, func() { f.queueDue(ctx, time.Now().UTC()) })
	go every(ctx, time.Hour, func() { f.deleteExpired(ctx, time.Now().UTC()) })
}

func every(ctx context.Context, interval time.Duration, do func()) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		do()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (f *FileBackups) queueDue(ctx context.Context, now time.Time) {
	due, err := f.store.ListDueFileBackupSchedules(ctx, now)
	if err != nil {
		f.log.Error("list due file backups failed", "error", err)
		return
	}
	for _, schedule := range due {
		log := f.log.With("service_id", schedule.ServiceID, "environment_id", schedule.EnvironmentID)
		next, err := NextScheduledTime(schedule.Schedule, schedule.Timezone, now)
		if err != nil {
			log.Error("file backup schedule became invalid", "error", err)
			continue
		}
		_, err = f.store.QueueFileBackup(ctx, schedule, "scheduled", "scheduler")
		if errors.Is(err, repository.ErrFileBackupBusy) {
			// A restore, or a backup that somebody started. Its turn comes after.
			continue
		}
		if err != nil && !errors.Is(err, repository.ErrFileBackupNoFiles) {
			log.Warn("scheduled file backup could not be queued; will retry", "error", err)
			continue
		}
		if err := f.store.SetNextFileBackup(ctx, schedule.ServiceID, schedule.EnvironmentID, next); err != nil {
			log.Error("set next file backup failed", "error", err)
		}
	}
}

func (f *FileBackups) deleteExpired(ctx context.Context, now time.Time) {
	expired, err := f.store.ListExpiredFileBackups(ctx, now)
	if err != nil {
		f.log.Error("list expired file backups failed", "error", err)
		return
	}
	for _, backup := range expired {
		if _, err := f.Delete(ctx, backup.ID); err != nil {
			f.log.Warn("delete expired file backup failed; will retry", "backup_id", backup.ID, "error", err)
		}
	}
}

// OpenBackupBucket connects to the bucket of a backup destination.
func OpenBackupBucket(ctx context.Context, store *repository.Store, sealer *envcrypt.Sealer, destinationID string) (repository.BackupDestinationSealed, *backupstorage.Client, error) {
	destination, err := store.GetBackupDestinationSealed(ctx, destinationID)
	if err != nil {
		return destination, nil, fmt.Errorf("read the backup destination: %w", err)
	}
	if sealer == nil {
		return destination, nil, errors.New("the encryption key is missing")
	}
	access, err := sealer.Open(destination.AccessKeyCT)
	if err != nil {
		return destination, nil, fmt.Errorf("open the access key: %w", err)
	}
	defer clear(access)
	secret, err := sealer.Open(destination.SecretKeyCT)
	if err != nil {
		return destination, nil, fmt.Errorf("open the secret key: %w", err)
	}
	defer clear(secret)
	client, err := backupstorage.NewClient(ctx, backupstorage.Destination{
		Endpoint: destination.Endpoint, Region: destination.Region, Bucket: destination.Bucket, PathStyle: destination.PathStyle,
		ServerSideEncryption: destination.ServerSideEncryption, SSEKMSKeyID: destination.SSEKMSKeyID, AccessKey: string(access), SecretKey: string(secret),
	})
	return destination, client, err
}

func mountsOf(volumes []repository.FileVolume) []docker.VolumeMount {
	mounts := make([]docker.VolumeMount, len(volumes))
	for i, volume := range volumes {
		mounts[i] = docker.VolumeMount{Name: volume.Name, Path: volume.Path}
	}
	return mounts
}

// countingWriter counts what it passes on, and remembers whether the reader on
// the other side gave up.
type countingWriter struct {
	writer io.Writer
	size   int64
	failed bool
}

func (w *countingWriter) Write(value []byte) (int, error) {
	n, err := w.writer.Write(value)
	w.size += int64(n)
	w.failed = w.failed || err != nil
	return n, err
}
