package repository

import (
	"context"
	"fmt"
	"strings"
)

// ListedDomain is one domain with the names a list of every domain shows.
type ListedDomain struct {
	ServiceDomain
	ServiceName     string `json:"service_name"`
	ApplicationName string `json:"application_name"`
	EnvironmentName string `json:"environment_name"`
}

// ListDomains returns the domains of every service, in one query.
func (s *Store) ListDomains(ctx context.Context) ([]ListedDomain, error) {
	columns := "d." + strings.ReplaceAll(serviceDomainColumns, ",", ",d.")
	rows, err := s.db.QueryContext(ctx, `
		SELECT `+columns+`,s.name,a.name,e.name
		FROM domains d
		JOIN services s ON s.id=d.service_id
		JOIN applications a ON a.id=d.application_id
		JOIN environments e ON e.id=d.environment_id
		ORDER BY a.name COLLATE NOCASE,a.id,CASE e.kind WHEN 'production' THEN 0 ELSE 1 END,e.name,s.name COLLATE NOCASE,s.id,CASE d.kind WHEN 'custom' THEN 0 ELSE 1 END,d.domain_name`)
	if err != nil {
		return nil, fmt.Errorf("list domains: %w", err)
	}
	defer rows.Close()
	out := []ListedDomain{}
	for rows.Next() {
		var item ListedDomain
		item.ServiceDomain, err = scanServiceDomain(rowWith{rows, []any{&item.ServiceName, &item.ApplicationName, &item.EnvironmentName}})
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// rowWith scans extra columns after the ones its caller knows.
type rowWith struct {
	row   interface{ Scan(...any) error }
	extra []any
}

func (r rowWith) Scan(dest ...any) error {
	return r.row.Scan(append(dest, r.extra...)...)
}
