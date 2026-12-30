package repository

import (
	"context"
	"database/sql"
	"time"
)

// ListedDatabase is one database in one environment, with the facts that a
// list of every database shows.
type ListedDatabase struct {
	InstanceID       string    `json:"instance_id"`
	ServiceID        string    `json:"service_id"`
	ServiceName      string    `json:"service_name"`
	Engine           string    `json:"engine"`
	EngineVersion    string    `json:"engine_version"`
	ApplicationID    string    `json:"application_id"`
	ApplicationName  string    `json:"application_name"`
	EnvironmentID    string    `json:"environment_id"`
	EnvironmentName  string    `json:"environment_name"`
	DesiredState     string    `json:"desired_state"`
	Status           string    `json:"status"`
	StorageUsedBytes int64     `json:"storage_used_bytes"`
	CreatedAt        time.Time `json:"created_at"`
	// CurrentOperation is the type of the work that changes the database now,
	// or that runs next. A delete comes first, because it decides the rest.
	CurrentOperation string `json:"current_operation,omitempty"`
	// LastBackup is the newest one, also when it failed.
	LastBackup *ListedBackup `json:"last_backup,omitempty"`
	// BackupSchedule is empty when no schedule is on.
	BackupSchedule string `json:"backup_schedule,omitempty"`
	// The next three are empty too when no schedule is on.
	BackupTimezone    string     `json:"backup_timezone,omitempty"`
	BackupDestination string     `json:"backup_destination,omitempty"`
	NextBackupAt      *time.Time `json:"next_backup_at,omitempty"`
	OutsideAccess     bool       `json:"outside_access"`
}

type ListedBackup struct {
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}

// ListDatabases returns every database that is not deleted, in one query.
func (s *Store) ListDatabases(ctx context.Context) ([]ListedDatabase, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT i.id,i.service_id,s.name,d.engine,i.engine_version,a.id,a.name,e.id,e.name,
		       i.desired_state,i.status,i.storage_used_bytes,i.created_at,
		       COALESCE((
		           SELECT o.operation_type FROM database_operations o
		           WHERE o.service_id=i.service_id AND (o.database_instance_id IS NULL OR o.database_instance_id=i.id)
		             AND o.status IN ('queued','running')
		           ORDER BY o.operation_type='delete' DESC,o.status='running' DESC,o.created_at,o.id LIMIT 1
		       ),''),
		       b.status,b.created_at,
		       COALESCE(p.schedule,''),COALESCE(p.timezone,''),COALESCE(place.name,''),COALESCE(p.next_scheduled_at,''),
		       EXISTS(
		           SELECT 1 FROM database_external_connections c
		           JOIN database_gateway_routes r ON r.id=c.route_id
		           WHERE r.database_instance_id=i.id AND c.status IN ('active','rotating')
		       )
		FROM database_instances i
		JOIN database_services d ON d.service_id=i.service_id
		JOIN services s ON s.id=i.service_id
		JOIN applications a ON a.id=s.application_id
		JOIN environments e ON e.id=i.environment_id
		LEFT JOIN database_backup_policies p ON p.database_instance_id=i.id AND p.enabled=1
		LEFT JOIN backup_destinations place ON place.id=p.destination_id
		LEFT JOIN database_backups b ON b.id=(
		    SELECT newest.id FROM database_backups newest WHERE newest.database_instance_id=i.id
		    ORDER BY newest.created_at DESC,newest.id DESC LIMIT 1
		)
		WHERE i.deleted_at=''
		ORDER BY a.name COLLATE NOCASE,a.id,s.name COLLATE NOCASE,s.id,e.created_at,e.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ListedDatabase{}
	for rows.Next() {
		var item ListedDatabase
		var created, nextBackup string
		var backupStatus, backupCreated sql.NullString
		if err := rows.Scan(&item.InstanceID, &item.ServiceID, &item.ServiceName, &item.Engine, &item.EngineVersion,
			&item.ApplicationID, &item.ApplicationName, &item.EnvironmentID, &item.EnvironmentName,
			&item.DesiredState, &item.Status, &item.StorageUsedBytes, &created, &item.CurrentOperation,
			&backupStatus, &backupCreated, &item.BackupSchedule,
			&item.BackupTimezone, &item.BackupDestination, &nextBackup, &item.OutsideAccess); err != nil {
			return nil, err
		}
		item.CreatedAt = parseTime(created)
		if next := parseTime(nextBackup); !next.IsZero() {
			item.NextBackupAt = &next
		}
		if backupStatus.Valid {
			item.LastBackup = &ListedBackup{Status: backupStatus.String, CreatedAt: parseTime(backupCreated.String)}
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
