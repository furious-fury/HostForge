package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/workers"
	mobyclient "github.com/moby/moby/client"
)

const (
	// ScheduledJobEvent is recorded when a job starts to fail, and when it works
	// again. A job can run every minute, so not each run is an event.
	ScheduledJobEvent = "scheduled_job"

	// ScheduledJobConcurrency is how many jobs run at the same time on the
	// server. The others wait.
	ScheduledJobConcurrency = 4

	scheduledJobCheckInterval = 15 * time.Second
	// The end of the output says why a job failed, so that part stays.
	jobLogLimit = 2 << 20
	jobLogKept  = 1 << 20
)

// ScheduledJobs runs the commands of apps at fixed times. A run has a container
// of its own, with the version, variables, networks, files and limits of the app.
type ScheduledJobs struct {
	log          *slog.Logger
	cfg          *config.Config
	store        *repository.Store
	sealer       *envcrypt.Sealer
	dockerClient *mobyclient.Client
}

func NewScheduledJobs(log *slog.Logger, cfg *config.Config, store *repository.Store, sealer *envcrypt.Sealer, dockerClient *mobyclient.Client) *ScheduledJobs {
	return &ScheduledJobs{log: log.With("component", "scheduled_jobs"), cfg: cfg, store: store, sealer: sealer, dockerClient: dockerClient}
}

func (j *ScheduledJobs) Kind() string { return repository.ScheduledJobOperationKind }

func (j *ScheduledJobs) Handle(ctx context.Context, op workers.Operation) error {
	run, err := j.store.GetScheduledJobRun(ctx, op.ID)
	if err != nil {
		return err
	}
	job, err := j.store.GetScheduledJob(ctx, run.JobID)
	if err != nil {
		return err
	}
	runErr := j.run(ctx, job, run)
	if ctx.Err() != nil {
		// Somebody stopped it. That says nothing about the job.
		return context.Canceled
	}
	j.recordResult(ctx, job, op, runErr)
	if runErr != nil {
		return &workers.HandlerError{Code: PublicCode(runErr), Err: runErr}
	}
	return nil
}

func (j *ScheduledJobs) run(ctx context.Context, job repository.ScheduledJob, run repository.ScheduledJobRun) (err error) {
	out, err := openJobLog(j.LogPath(run.ID))
	if err != nil {
		return ErrCode("scheduled_job_start_failed", err)
	}
	defer func() {
		if err != nil {
			_, _ = fmt.Fprintf(out, "\nhostforge: the job failed: %v\n", err)
		}
		_ = out.Close()
	}()
	options, err := j.containerOptions(ctx, job, run)
	if err != nil {
		return err
	}
	state, err := runAppCommand(ctx, j.dockerClient, options, time.Duration(job.TimeoutMinutes)*time.Minute, out)
	if state.State == docker.AppFinished || state.ExitCode != 0 {
		if saveErr := j.store.SetScheduledJobExitCode(context.WithoutCancel(ctx), run.ID, state.ExitCode); saveErr != nil {
			j.log.Warn("record exit code failed", "run_id", run.ID, "error", saveErr)
		}
	}
	switch {
	case err == nil:
		return nil
	case errors.Is(err, errCommandTimeout):
		return ErrCode("scheduled_job_timeout", err)
	case state.OutOfMemory:
		return ErrCode("scheduled_job_out_of_memory", err)
	case state.ExitCode != 0:
		return ErrCode("scheduled_job_exit_code", err)
	}
	return ErrCode("scheduled_job_start_failed", err)
}

func (j *ScheduledJobs) containerOptions(ctx context.Context, job repository.ScheduledJob, run repository.ScheduledJobRun) (docker.RunOptions, error) {
	none := docker.RunOptions{}
	target, err := ResolveDeployTarget(ctx, j.store, job.ServiceID, job.EnvironmentID)
	if err != nil {
		return none, ErrCode("scheduled_job_start_failed", err)
	}
	if target.Service.DeployRuntime == ComposeRuntime {
		return none, ErrCode("scheduled_job_compose", errors.New("apps with Docker Compose cannot run jobs"))
	}
	if target.Binding.ActiveDeploymentID == "" {
		return none, ErrCode("scheduled_job_no_version", errors.New("the app has no version that is live"))
	}
	deployment, err := j.store.GetServiceDeployment(ctx, target.Binding.ActiveDeploymentID)
	if err != nil {
		return none, ErrCode("scheduled_job_start_failed", err)
	}
	app := DeployJob{Target: &target, Deployment: deployment, ImageRef: deployment.ImageRef, ContainerName: "hostforge-job-" + run.ID}
	env, err := buildDockerEnvForJob(ctx, j.log, j.store, app, j.sealer)
	if err != nil {
		return none, ErrCode("scheduled_job_start_failed", err)
	}
	volumes, err := prepareAppStorage(ctx, j.store, j.dockerClient, app)
	if err != nil {
		return none, ErrCode("scheduled_job_start_failed", err)
	}
	options, err := applicationContainerOptions(ctx, j.cfg, j.store, app, env, volumes)
	if err != nil {
		return none, ErrCode("scheduled_job_start_failed", err)
	}
	options.Labels[docker.ResourceTypeLabel] = docker.ScheduledJobType
	options.Command = run.Command
	return options, nil
}

func (j *ScheduledJobs) recordResult(ctx context.Context, job repository.ScheduledJob, op workers.Operation, result error) {
	ctx = context.WithoutCancel(ctx)
	changed, err := j.store.SetScheduledJobFailing(ctx, job.ID, result != nil)
	if err == nil && changed {
		status, message := "success", fmt.Sprintf("Scheduled job %q works again", job.Name)
		if result != nil {
			status, message = "failed", fmt.Sprintf("Scheduled job %q failed", job.Name)
		}
		err = j.store.RecordPlatformEvent(ctx, repository.PlatformEventInput{
			ApplicationID: job.ApplicationID, ServiceID: job.ServiceID, EnvironmentID: job.EnvironmentID,
			EventType: ScheduledJobEvent, Status: status, Actor: op.Actor, Message: message, Detail: op.ID,
		})
	}
	if err != nil {
		j.log.Warn("record job result failed", "job_id", job.ID, "error", err)
	}
}

// RemoveLeftovers removes the containers of runs that HostForge did not see to
// their end. Call it before the first job can run.
func (j *ScheduledJobs) RemoveLeftovers(ctx context.Context) error {
	return docker.RemoveScheduledJobs(ctx, j.dockerClient, "")
}

// Start queues the jobs that are due and forgets old runs.
func (j *ScheduledJobs) Start(ctx context.Context) {
	go every(ctx, scheduledJobCheckInterval, func() { j.queueDue(ctx, time.Now().UTC()) })
	go every(ctx, time.Hour, func() {
		if err := j.RemoveOldRuns(ctx); err != nil {
			j.log.Warn("remove old runs failed", "error", err)
		}
	})
}

// Queue starts a run of a job, but not while a restore replaces the files or a
// database of its app.
func (j *ScheduledJobs) Queue(ctx context.Context, job repository.ScheduledJob, trigger, actor string) (repository.ScheduledJobRun, error) {
	databases, err := j.store.ListDatabasesBeingReplaced(ctx)
	if err != nil {
		return repository.ScheduledJobRun{}, err
	}
	if len(databases) > 0 {
		apps, err := appsThatUseInstances(ctx, j.store, j.sealer, databases)
		if err != nil {
			return repository.ScheduledJobRun{}, err
		}
		if slices.ContainsFunc(apps, func(app repository.DatabaseUser) bool {
			return app.ServiceID == job.ServiceID && app.EnvironmentID == job.EnvironmentID
		}) {
			return repository.ScheduledJobRun{}, repository.ErrScheduledJobRestore
		}
	}
	return j.store.QueueScheduledJobRun(ctx, job, trigger, actor)
}

func (j *ScheduledJobs) queueDue(ctx context.Context, now time.Time) {
	due, err := j.store.ListDueScheduledJobs(ctx, now)
	if err != nil {
		j.log.Error("list due jobs failed", "error", err)
		return
	}
	for _, job := range due {
		log := j.log.With("job_id", job.ID)
		next, err := NextScheduledTime(job.Schedule, job.Timezone, now)
		if err != nil {
			log.Error("schedule of a job became invalid", "error", err)
			continue
		}
		app, err := j.store.GetServiceEnvironment(ctx, job.ServiceID, job.EnvironmentID)
		if err != nil {
			log.Error("read the app of a job failed", "error", err)
			continue
		}
		// An app that the operator stopped runs nothing.
		if app.ActiveDeploymentID != "" && app.DesiredState != "stopped" {
			_, err = j.Queue(ctx, job, "scheduled", "scheduler")
		}
		if errors.Is(err, repository.ErrScheduledJobRestore) {
			// Its turn comes when the restore is done.
			continue
		}
		// A job that still runs misses this time.
		if err != nil && !errors.Is(err, repository.ErrScheduledJobBusy) {
			log.Warn("job could not be queued; will retry", "error", err)
			continue
		}
		if err := j.store.SetNextScheduledJobRun(ctx, job.ID, next); err != nil {
			log.Error("set next run failed", "error", err)
		}
	}
}

func (j *ScheduledJobs) logsDir() string { return filepath.Join(j.cfg.LogsDir(), "jobs") }

// LogPath is where the output of a run is.
func (j *ScheduledJobs) LogPath(runID string) string {
	return filepath.Join(j.logsDir(), runID+".log")
}

// RemoveOldRuns forgets the oldest runs of each job, and deletes the output of
// runs that are gone.
func (j *ScheduledJobs) RemoveOldRuns(ctx context.Context) error {
	// The files first: a run is saved before its file exists, so a new file
	// never looks unused.
	files, err := os.ReadDir(j.logsDir())
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	kept, err := j.store.PruneScheduledJobRuns(ctx)
	if err != nil {
		return err
	}
	for _, file := range files {
		if id, isLog := strings.CutSuffix(file.Name(), ".log"); isLog && !kept[id] {
			err = errors.Join(err, os.Remove(filepath.Join(j.logsDir(), file.Name())))
		}
	}
	return err
}

// jobLog keeps the end of a long output.
type jobLog struct {
	file *os.File
	size int64
}

func openJobLog(path string) (*jobLog, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	return &jobLog{file: file}, nil
}

func (l *jobLog) Close() error { return l.file.Close() }

func (l *jobLog) Write(value []byte) (int, error) {
	n, err := l.file.Write(value)
	l.size += int64(n)
	if err != nil || l.size <= jobLogLimit {
		return n, err
	}
	end := make([]byte, jobLogKept)
	if _, err := l.file.ReadAt(end, l.size-jobLogKept); err != nil && !errors.Is(err, io.EOF) {
		return n, err
	}
	if err := l.file.Truncate(0); err != nil {
		return n, err
	}
	if _, err := l.file.Seek(0, io.SeekStart); err != nil {
		return n, err
	}
	rest, err := l.file.Write(append([]byte("hostforge: the output is long, so its start is gone\n"), end...))
	l.size = int64(rest)
	return n, err
}
