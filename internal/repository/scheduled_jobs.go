package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	ScheduledJobOperationKind = "scheduled_job"

	// scheduledJobRunsKept is how many runs of a job stay in its list.
	scheduledJobRunsKept = 50
)

var (
	ErrScheduledJobNotFound    = errors.New("scheduled_job_not_found")
	ErrScheduledJobRunNotFound = errors.New("scheduled_job_run_not_found")
	ErrScheduledJobNameTaken   = errors.New("scheduled_job_name_taken")
	ErrScheduledJobBusy        = errors.New("scheduled_job_busy")
	ErrScheduledJobRestore     = errors.New("scheduled_job_restore_runs")
)

// ScheduledJob is a command that an app runs at fixed times in one environment.
type ScheduledJob struct {
	ID              string `json:"id"`
	ServiceID       string `json:"service_id"`
	ServiceName     string `json:"service_name"`
	ApplicationID   string `json:"application_id"`
	ApplicationName string `json:"application_name"`
	EnvironmentID   string `json:"environment_id"`
	EnvironmentName string `json:"environment_name"`
	Name            string `json:"name"`
	Command         string `json:"command"`
	Schedule        string `json:"schedule"`
	Timezone        string `json:"timezone"`
	TimeoutMinutes  int    `json:"timeout_minutes"`
	Enabled         bool   `json:"enabled"`
	// Failing says that the last run that came to an end by itself failed.
	Failing   bool             `json:"failing"`
	NextRunAt time.Time        `json:"next_run_at"`
	LastRun   *ScheduledJobRun `json:"last_run"`
}

// ScheduledJobRun is one run of a job.
type ScheduledJobRun struct {
	ID          string    `json:"id"`
	JobID       string    `json:"job_id"`
	Command     string    `json:"command"`
	TriggerKind string    `json:"trigger_kind"`
	Status      string    `json:"status"`
	ErrorCode   string    `json:"error_code,omitempty"`
	ExitCode    *int      `json:"exit_code,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
	StartedAt   time.Time `json:"started_at"`
	CompletedAt time.Time `json:"completed_at"`
}

const scheduledJobSelect = `
	SELECT j.id,j.service_id,s.name,a.id,a.name,j.environment_id,e.name,j.name,j.command,j.schedule,j.timezone,j.timeout_minutes,j.enabled,j.failing,j.next_run_at,
	       COALESCE((SELECT newest.operation_id FROM scheduled_job_runs newest WHERE newest.job_id=j.id ORDER BY newest.created_at DESC,newest.rowid DESC LIMIT 1),'')
	FROM scheduled_jobs j JOIN services s ON s.id=j.service_id JOIN applications a ON a.id=s.application_id JOIN environments e ON e.id=j.environment_id `

func (s *Store) queryScheduledJobs(ctx context.Context, where string, args ...any) ([]ScheduledJob, error) {
	rows, err := s.db.QueryContext(ctx, scheduledJobSelect+where, args...)
	if err != nil {
		return nil, fmt.Errorf("list scheduled jobs: %w", err)
	}
	defer rows.Close()
	jobs, lastRuns := []ScheduledJob{}, []string{}
	for rows.Next() {
		var job ScheduledJob
		var next, lastRun string
		if err := rows.Scan(&job.ID, &job.ServiceID, &job.ServiceName, &job.ApplicationID, &job.ApplicationName, &job.EnvironmentID, &job.EnvironmentName,
			&job.Name, &job.Command, &job.Schedule, &job.Timezone, &job.TimeoutMinutes, &job.Enabled, &job.Failing, &next, &lastRun); err != nil {
			return nil, fmt.Errorf("scan scheduled job: %w", err)
		}
		job.NextRunAt = parseTime(next)
		jobs, lastRuns = append(jobs, job), append(lastRuns, lastRun)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	for i, id := range lastRuns {
		if id == "" {
			continue
		}
		run, err := s.GetScheduledJobRun(ctx, id)
		if errors.Is(err, ErrScheduledJobRunNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		jobs[i].LastRun = &run
	}
	return jobs, nil
}

// ListScheduledJobs returns the jobs of all apps.
func (s *Store) ListScheduledJobs(ctx context.Context) ([]ScheduledJob, error) {
	return s.queryScheduledJobs(ctx, `ORDER BY a.name COLLATE NOCASE,s.name COLLATE NOCASE,e.created_at,j.name COLLATE NOCASE,j.id`)
}

func (s *Store) ListServiceScheduledJobs(ctx context.Context, serviceID, environmentID string) ([]ScheduledJob, error) {
	return s.queryScheduledJobs(ctx, `WHERE j.service_id=? AND j.environment_id=? ORDER BY j.name COLLATE NOCASE,j.id`, serviceID, environmentID)
}

func (s *Store) ListDueScheduledJobs(ctx context.Context, at time.Time) ([]ScheduledJob, error) {
	return s.queryScheduledJobs(ctx, `
		WHERE j.enabled=1 AND j.next_run_at<>'' AND j.next_run_at<=?
		ORDER BY j.next_run_at,j.id`, at.UTC().Format(time.RFC3339))
}

func (s *Store) GetScheduledJob(ctx context.Context, id string) (ScheduledJob, error) {
	jobs, err := s.queryScheduledJobs(ctx, `WHERE j.id=?`, strings.TrimSpace(id))
	if err != nil {
		return ScheduledJob{}, err
	}
	if len(jobs) == 0 {
		return ScheduledJob{}, ErrScheduledJobNotFound
	}
	return jobs[0], nil
}

// SaveScheduledJob adds a job that has no id, and changes one that has.
func (s *Store) SaveScheduledJob(ctx context.Context, job ScheduledJob) (ScheduledJob, error) {
	now, next := time.Now().UTC().Format(time.RFC3339), formatOptionalTime(job.NextRunAt)
	var err error
	if job.ID == "" {
		job.ID = newID()
		_, err = s.db.ExecContext(ctx, `
			INSERT INTO scheduled_jobs(id,service_id,environment_id,name,command,schedule,timezone,timeout_minutes,enabled,next_run_at,created_at,updated_at)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
			job.ID, job.ServiceID, job.EnvironmentID, job.Name, job.Command, job.Schedule, job.Timezone, job.TimeoutMinutes, job.Enabled, next, now, now)
	} else {
		_, err = s.db.ExecContext(ctx, `
			UPDATE scheduled_jobs SET name=?,command=?,schedule=?,timezone=?,timeout_minutes=?,enabled=?,next_run_at=?,updated_at=? WHERE id=?`,
			job.Name, job.Command, job.Schedule, job.Timezone, job.TimeoutMinutes, job.Enabled, next, now, job.ID)
	}
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: scheduled_jobs") {
			return ScheduledJob{}, ErrScheduledJobNameTaken
		}
		return ScheduledJob{}, fmt.Errorf("save scheduled job: %w", err)
	}
	return s.GetScheduledJob(ctx, job.ID)
}

func (s *Store) SetNextScheduledJobRun(ctx context.Context, id string, next time.Time) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE scheduled_jobs SET next_run_at=? WHERE id=?`, formatOptionalTime(next), id); err != nil {
		return fmt.Errorf("set next run of a scheduled job: %w", err)
	}
	return nil
}

// SetScheduledJobFailing reports whether that is a change.
func (s *Store) SetScheduledJobFailing(ctx context.Context, id string, failing bool) (changed bool, err error) {
	result, err := s.db.ExecContext(ctx, `UPDATE scheduled_jobs SET failing=? WHERE id=? AND failing<>?`, failing, id, failing)
	if err != nil {
		return false, fmt.Errorf("set result of a scheduled job: %w", err)
	}
	count, err := result.RowsAffected()
	return count == 1, err
}

// DeleteScheduledJob removes a job that does not run, and its runs.
func (s *Store) DeleteScheduledJob(ctx context.Context, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM scheduled_jobs WHERE id=? AND NOT EXISTS(`+activeJobRun+`)`, id, id)
	if err != nil {
		return fmt.Errorf("delete scheduled job: %w", err)
	}
	if count, _ := result.RowsAffected(); count == 1 {
		return nil
	}
	if _, err := s.GetScheduledJob(ctx, id); err != nil {
		return err
	}
	return ErrScheduledJobBusy
}

const activeJobRun = `SELECT 1 FROM scheduled_job_runs r JOIN operations o ON o.id=r.operation_id WHERE r.job_id=? AND o.status IN ('queued','running')`

// appRunsOperation takes a kind, an app and an environment.
const appRunsOperation = `EXISTS(SELECT 1 FROM operations WHERE kind=? AND status IN ('queued','running') AND service_id=? AND environment_id=?)`

// AppRunsScheduledJob is also true for a run that still waits.
func (s *Store) AppRunsScheduledJob(ctx context.Context, serviceID, environmentID string) (runs bool, err error) {
	if err := s.db.QueryRowContext(ctx, `SELECT `+appRunsOperation, ScheduledJobOperationKind, serviceID, environmentID).Scan(&runs); err != nil {
		return false, fmt.Errorf("check for running jobs: %w", err)
	}
	return runs, nil
}

// QueueScheduledJobRun starts a run of a job. A job has one run at a time, and
// none while the files of its app are replaced.
func (s *Store) QueueScheduledJobRun(ctx context.Context, job ScheduledJob, trigger, actor string) (ScheduledJobRun, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ScheduledJobRun{}, err
	}
	defer tx.Rollback()
	var busy, restores bool
	if err := tx.QueryRowContext(ctx, `
		SELECT EXISTS(`+activeJobRun+`),`+appRunsOperation,
		job.ID, FileRestoreOperationKind, job.ServiceID, job.EnvironmentID).Scan(&busy, &restores); err != nil {
		return ScheduledJobRun{}, fmt.Errorf("check for a running job: %w", err)
	}
	if busy {
		return ScheduledJobRun{}, ErrScheduledJobBusy
	}
	if restores {
		return ScheduledJobRun{}, ErrScheduledJobRestore
	}
	now, id := time.Now().UTC(), newID()
	if err := insertOperationTx(ctx, tx, NewOperationInput{
		ID: id, Kind: ScheduledJobOperationKind, LockKey: "job:" + job.ID, ServiceID: job.ServiceID, EnvironmentID: job.EnvironmentID, Actor: actor,
		// Half a run may have done its work already, so nobody but the operator
		// may start it again.
		MaxAttempts: 1,
	}, now); err != nil {
		return ScheduledJobRun{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO scheduled_job_runs(operation_id,job_id,command,trigger_kind,created_at) VALUES(?,?,?,?,?)`,
		id, job.ID, job.Command, trigger, now.Format(time.RFC3339)); err != nil {
		return ScheduledJobRun{}, fmt.Errorf("add run of a scheduled job: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return ScheduledJobRun{}, err
	}
	return s.GetScheduledJobRun(ctx, id)
}

func (s *Store) queryScheduledJobRuns(ctx context.Context, where string, args ...any) ([]ScheduledJobRun, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT r.operation_id,r.job_id,r.command,r.trigger_kind,o.status,o.error_code,r.exit_code,r.created_at,o.started_at,o.completed_at
		FROM scheduled_job_runs r JOIN operations o ON o.id=r.operation_id `+where, args...)
	if err != nil {
		return nil, fmt.Errorf("list runs of a scheduled job: %w", err)
	}
	defer rows.Close()
	runs := []ScheduledJobRun{}
	for rows.Next() {
		var run ScheduledJobRun
		var created, started, completed string
		if err := rows.Scan(&run.ID, &run.JobID, &run.Command, &run.TriggerKind, &run.Status, &run.ErrorCode, &run.ExitCode, &created, &started, &completed); err != nil {
			return nil, fmt.Errorf("scan run of a scheduled job: %w", err)
		}
		run.CreatedAt, run.StartedAt, run.CompletedAt = parseTime(created), parseTime(started), parseTime(completed)
		runs = append(runs, run)
	}
	return runs, rows.Err()
}

func (s *Store) GetScheduledJobRun(ctx context.Context, id string) (ScheduledJobRun, error) {
	runs, err := s.queryScheduledJobRuns(ctx, `WHERE r.operation_id=?`, strings.TrimSpace(id))
	if err != nil {
		return ScheduledJobRun{}, err
	}
	if len(runs) == 0 {
		return ScheduledJobRun{}, ErrScheduledJobRunNotFound
	}
	return runs[0], nil
}

func (s *Store) ListScheduledJobRuns(ctx context.Context, jobID string) ([]ScheduledJobRun, error) {
	return s.queryScheduledJobRuns(ctx, `WHERE r.job_id=? ORDER BY r.created_at DESC,r.rowid DESC LIMIT ?`, jobID, scheduledJobRunsKept)
}

func (s *Store) SetScheduledJobExitCode(ctx context.Context, runID string, code int) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE scheduled_job_runs SET exit_code=? WHERE operation_id=?`, code, runID); err != nil {
		return fmt.Errorf("set exit code of a scheduled job: %w", err)
	}
	return nil
}

// PruneScheduledJobRuns forgets the oldest runs of each job, and those of
// deleted jobs. It returns the ids of the runs that stay.
func (s *Store) PruneScheduledJobRuns(ctx context.Context) (map[string]bool, error) {
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM operations WHERE kind=? AND status NOT IN ('queued','running') AND id NOT IN (
		    SELECT operation_id FROM (SELECT operation_id,ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY created_at DESC,rowid DESC) AS place FROM scheduled_job_runs) WHERE place<=?
		)`, ScheduledJobOperationKind, scheduledJobRunsKept); err != nil {
		return nil, fmt.Errorf("forget old runs of scheduled jobs: %w", err)
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id FROM operations WHERE kind=?`, ScheduledJobOperationKind)
	if err != nil {
		return nil, fmt.Errorf("list runs of scheduled jobs: %w", err)
	}
	defer rows.Close()
	kept := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		kept[id] = true
	}
	return kept, rows.Err()
}
