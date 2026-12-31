package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

type PlatformEvent struct {
	ID            int64  `json:"id"`
	ApplicationID string `json:"application_id,omitempty"`
	ServiceID     string `json:"service_id,omitempty"`
	EnvironmentID string `json:"environment_id,omitempty"`
	DeploymentID  string `json:"deployment_id,omitempty"`
	EventType     string `json:"event_type"`
	Status        string `json:"status,omitempty"`
	Actor         string `json:"actor,omitempty"`
	Message       string `json:"message"`
	Detail        string `json:"detail,omitempty"`
	CreatedAt     string `json:"created_at"`
}

type PlatformEventInput struct {
	ApplicationID string
	ServiceID     string
	EnvironmentID string
	DeploymentID  string
	EventType     string
	Status        string
	Actor         string
	Message       string
	Detail        string
}

func (s *Store) RecordPlatformEvent(ctx context.Context, input PlatformEventInput) error {
	if strings.TrimSpace(input.EventType) == "" || strings.TrimSpace(input.Message) == "" {
		return fmt.Errorf("event type and message are required")
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO platform_events(application_id,service_id,environment_id,deployment_id,event_type,status,actor,message,detail,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?)`,
		strings.TrimSpace(input.ApplicationID), strings.TrimSpace(input.ServiceID), strings.TrimSpace(input.EnvironmentID),
		strings.TrimSpace(input.DeploymentID), strings.TrimSpace(input.EventType), strings.TrimSpace(input.Status),
		strings.TrimSpace(input.Actor), strings.TrimSpace(input.Message), strings.TrimSpace(input.Detail),
		time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return fmt.Errorf("record platform event: %w", err)
	}
	return nil
}

// ListedPlatformEvent is an event with the names that a list of events shows.
type ListedPlatformEvent struct {
	PlatformEvent
	ApplicationName string `json:"application_name,omitempty"`
	EnvironmentName string `json:"environment_name,omitempty"`
	ServiceName     string `json:"service_name,omitempty"`
	// ServiceType is empty when the service does not exist any more.
	ServiceType string `json:"service_type,omitempty"`
	// ApplicationDeleted says that there is no page to open.
	ApplicationDeleted bool `json:"application_deleted,omitempty"`
	// ErrorCode says why database work failed.
	ErrorCode string `json:"error_code,omitempty"`
}

func (s *Store) ListPlatformEvents(ctx context.Context, applicationID, serviceID, eventType string, limit int) ([]ListedPlatformEvent, error) {
	items, _, err := s.ListPlatformEventsFiltered(ctx, PlatformEventFilter{ApplicationID: applicationID, ServiceID: serviceID, EventType: eventType, Limit: limit})
	return items, err
}

type PlatformEventFilter struct {
	ApplicationID string
	ServiceID     string
	EventType     string
	// ActivityOnly leaves out deployments, which have their own list, and work
	// that only waits. The end of that work is an event of its own.
	ActivityOnly bool
	// Group is one of the keys of eventGroups.
	Group string
	// Result is "failed" or "ok". Empty means both.
	Result   string
	DateFrom string
	DateTo   string
	Cursor   int64
	Limit    int
}

// "Restore deleted" brings back a database. It uses no backup.
const backupOperation = "(e.event_type='database_operation' AND (e.message LIKE 'Database backup %' OR e.message LIKE 'Database restore %') AND e.message NOT LIKE 'Database restore deleted %')"

var eventGroups = map[string]string{
	"projects":  "e.event_type IN ('application','service','runtime','app_health','scheduled_job')",
	"settings":  "e.event_type IN ('configuration','integration','access','server_disk')",
	"domains":   "e.event_type='domain'",
	"databases": "(e.event_type IN ('database','database_binding','database_external_access') OR (e.event_type='database_operation' AND NOT " + backupOperation + "))",
	"backups":   "(e.event_type IN ('database_backup','database_backup_policy','database_backup_storage','database_restore','file_backup','file_backup_schedule','file_restore') OR " + backupOperation + ")",
}

// IsEventGroup reports whether an event list can be filtered by group.
func IsEventGroup(group string) bool {
	_, ok := eventGroups[group]
	return ok
}

const failedEvent = "lower(e.status) IN ('failed','error','warning')"

const listedEventSelect = `
		SELECT e.id,e.application_id,e.service_id,e.environment_id,e.deployment_id,e.event_type,e.status,e.actor,e.message,e.detail,e.created_at,
		       COALESCE(a.name,(SELECT old.detail FROM platform_events old WHERE old.application_id=e.application_id AND old.message IN ('Project created','Application created') LIMIT 1),''),
		       COALESCE(env.name,''),
		       COALESCE(svc.name,(SELECT old.detail FROM platform_events old WHERE old.service_id=e.service_id AND old.message IN ('Service created','Database deleted') LIMIT 1),''),
		       COALESCE(svc.service_type,''),
		       e.application_id<>'' AND a.id IS NULL,
		       COALESCE(op.error_code,gateway.error_code,files.error_code,'')
		FROM platform_events e
		LEFT JOIN applications a ON a.id=e.application_id
		LEFT JOIN environments env ON env.id=e.environment_id
		LEFT JOIN services svc ON svc.id=e.service_id
		LEFT JOIN database_operations op ON e.event_type='database_operation' AND op.id=e.detail
		LEFT JOIN database_gateway_operations gateway ON e.event_type='database_external_access' AND gateway.id=e.detail
		LEFT JOIN operations files ON e.event_type IN ('file_backup','file_restore','scheduled_job') AND files.id=e.detail`

func (s *Store) ListPlatformEventsFiltered(ctx context.Context, filter PlatformEventFilter) ([]ListedPlatformEvent, int64, error) {
	limit := filter.Limit
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	query := listedEventSelect + ` WHERE 1=1`
	args := make([]any, 0, 7)
	add := func(clause string, value any) { query += " AND " + clause; args = append(args, value) }
	if value := strings.TrimSpace(filter.ApplicationID); value != "" {
		add("e.application_id=?", value)
	}
	if value := strings.TrimSpace(filter.ServiceID); value != "" {
		add("e.service_id=?", value)
	}
	if value := strings.TrimSpace(filter.EventType); value != "" {
		add("e.event_type=?", value)
	}
	if value := strings.TrimSpace(filter.DateFrom); value != "" {
		add("e.created_at>=?", value)
	}
	if value := strings.TrimSpace(filter.DateTo); value != "" {
		add("e.created_at<=?", value)
	}
	if filter.ActivityOnly {
		query += " AND e.event_type<>'deployment' AND NOT (e.status='queued' AND e.event_type LIKE 'database%')"
	}
	if clause, ok := eventGroups[filter.Group]; ok {
		query += " AND " + clause
	}
	switch filter.Result {
	case "failed":
		query += " AND " + failedEvent
	case "ok":
		query += " AND NOT " + failedEvent
	}
	if filter.Cursor > 0 {
		add("e.id<?", filter.Cursor)
	}
	query += " ORDER BY e.id DESC LIMIT ?"
	args = append(args, limit+1)
	out, err := s.queryListedEvents(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	next := int64(0)
	if len(out) > limit {
		next = out[limit-1].ID
		out = out[:limit]
	}
	return out, next, nil
}

func (s *Store) queryListedEvents(ctx context.Context, query string, args ...any) ([]ListedPlatformEvent, error) {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list platform events: %w", err)
	}
	defer rows.Close()
	out := []ListedPlatformEvent{}
	for rows.Next() {
		var item ListedPlatformEvent
		if err := rows.Scan(&item.ID, &item.ApplicationID, &item.ServiceID, &item.EnvironmentID, &item.DeploymentID, &item.EventType, &item.Status, &item.Actor, &item.Message, &item.Detail, &item.CreatedAt,
			&item.ApplicationName, &item.EnvironmentName, &item.ServiceName, &item.ServiceType, &item.ApplicationDeleted, &item.ErrorCode); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// EventResult is how something ended the last time: a backup of a database, or
// a check of an app.
type EventResult struct {
	Failed bool
	At     time.Time
}

// LastEventResult returns the newest result of the same kind for the same
// service and environment, before the event with id before. Zero looks at all
// events. The kind is an event type, and what its message starts with. The
// result is empty when it never happened.
func (s *Store) LastEventResult(ctx context.Context, eventType, messageStart, serviceID, environmentID string, before int64) (EventResult, error) {
	var status, at string
	err := s.db.QueryRowContext(ctx, `
		SELECT status,created_at FROM platform_events
		WHERE event_type=? AND message LIKE ?||'%' AND service_id=? AND environment_id=? AND status IN ('failed','success') AND (?=0 OR id<?)
		ORDER BY id DESC LIMIT 1`, eventType, messageStart, serviceID, environmentID, before, before).Scan(&status, &at)
	if errors.Is(err, sql.ErrNoRows) {
		return EventResult{}, nil
	}
	if err != nil {
		return EventResult{}, fmt.Errorf("read last event result: %w", err)
	}
	return EventResult{Failed: status == "failed", At: parseTime(at)}, nil
}

func (s *Store) RecordDeploymentEvent(ctx context.Context, deploymentID, status, detail string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO platform_events(application_id,service_id,environment_id,deployment_id,event_type,status,actor,message,detail,created_at)
		SELECT COALESCE(svc.application_id,''),COALESCE(d.service_id,''),COALESCE(d.environment_id,''),d.id,
		       'deployment',?,COALESCE(d.actor,''),'Deployment ' || lower(?),?,?
		FROM deployments d LEFT JOIN services svc ON svc.id=d.service_id WHERE d.id=?`,
		strings.TrimSpace(status), strings.TrimSpace(status), strings.TrimSpace(detail), time.Now().UTC().Format(time.RFC3339), strings.TrimSpace(deploymentID))
	if err != nil {
		return fmt.Errorf("record deployment event: %w", err)
	}
	return nil
}
