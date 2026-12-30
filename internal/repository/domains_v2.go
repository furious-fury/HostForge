package repository

import (
	"context"
	"crypto/rand"
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
)

type ServiceDomain struct {
	ID               string `json:"id"`
	ApplicationID    string `json:"application_id"`
	EnvironmentID    string `json:"environment_id"`
	ServiceID        string `json:"service_id"`
	DomainName       string `json:"domain_name"`
	Kind             string `json:"kind"`
	SSLStatus        string `json:"ssl_status"`
	LastCertMessage  string `json:"last_cert_message,omitempty"`
	CertCheckedAtRaw string `json:"cert_checked_at,omitempty"`
	PublishState     string `json:"publish_state"`
	PublishError     string `json:"publish_error,omitempty"`
	CreatedAt        string `json:"created_at"`
	UpdatedAt        string `json:"updated_at"`
	// URL is the address to open now; see models.DomainURL.
	URL string `json:"url"`
}

func scanServiceDomain(scanner interface{ Scan(...any) error }) (ServiceDomain, error) {
	var item ServiceDomain
	err := scanner.Scan(&item.ID, &item.ApplicationID, &item.EnvironmentID, &item.ServiceID, &item.DomainName, &item.Kind, &item.SSLStatus, &item.LastCertMessage, &item.CertCheckedAtRaw, &item.PublishState, &item.PublishError, &item.CreatedAt, &item.UpdatedAt)
	item.URL = models.DomainURL(item.DomainName, item.SSLStatus)
	return item, err
}

const serviceDomainColumns = `id,application_id,environment_id,service_id,domain_name,kind,ssl_status,last_cert_message,cert_checked_at,publish_state,publish_error,created_at,updated_at`

// nowDefinitionStamp formats the current time for domains.definition_updated_at
// -- the column the Caddy reconciler reads to decide which domain changed most
// recently (ADR-0002 §19.3). Write it from a path that changes what a domain
// routes, and from nowhere else: the point of the column is that publish-state
// and certificate bookkeeping leave it alone.
//
// Nanoseconds, unlike the second-resolution RFC3339 everything else in this
// schema uses. Two domains added in the same second have to stay orderable,
// because ordering them is all this value is for. It is absent from
// ServiceDomain on purpose, so it stays out of the API response.
func nowDefinitionStamp() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func (s *Store) CreateServiceDomain(ctx context.Context, applicationID, environmentID, serviceID, domainName string) (ServiceDomain, error) {
	applicationID = strings.TrimSpace(applicationID)
	environmentID = strings.TrimSpace(environmentID)
	serviceID = strings.TrimSpace(serviceID)
	domainName = strings.TrimSpace(domainName)
	var valid int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM service_environments se
		JOIN services svc ON svc.id=se.service_id
		JOIN environments env ON env.id=se.environment_id
		WHERE svc.application_id=? AND env.application_id=? AND se.environment_id=? AND se.service_id=?`,
		applicationID, applicationID, environmentID, serviceID).Scan(&valid); err != nil {
		return ServiceDomain{}, err
	}
	if valid == 0 {
		return ServiceDomain{}, ErrEnvironmentNotFound
	}
	now := time.Now().UTC().Format(time.RFC3339)
	id := newID()
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO domains(id,application_id,environment_id,service_id,domain_name,kind,ssl_status,last_cert_message,cert_checked_at,created_at,updated_at,definition_updated_at)
		VALUES(?,?,?,?,?,'custom',?,?,?,?,?,?)`,
		id, applicationID, environmentID, serviceID, domainName, models.SSLStatusPending, "", "", now, now, nowDefinitionStamp())
	if err != nil {
		if isUniqueConstraint(err) {
			return ServiceDomain{}, ErrDuplicateDomain
		}
		return ServiceDomain{}, fmt.Errorf("insert service domain: %w", err)
	}
	return s.GetServiceDomain(ctx, applicationID, environmentID, id)
}

func (s *Store) GetServiceDomain(ctx context.Context, applicationID, environmentID, id string) (ServiceDomain, error) {
	item, err := scanServiceDomain(s.db.QueryRowContext(ctx, `SELECT `+serviceDomainColumns+` FROM domains WHERE id=? AND application_id=? AND environment_id=?`, strings.TrimSpace(id), strings.TrimSpace(applicationID), strings.TrimSpace(environmentID)))
	if err == sql.ErrNoRows {
		return ServiceDomain{}, ErrDomainNotFound
	}
	return item, err
}

func (s *Store) ListServiceDomains(ctx context.Context, applicationID, environmentID, serviceID string) ([]ServiceDomain, error) {
	query := `SELECT ` + serviceDomainColumns + ` FROM domains WHERE application_id=? AND environment_id=?`
	args := []any{strings.TrimSpace(applicationID), strings.TrimSpace(environmentID)}
	if strings.TrimSpace(serviceID) != "" {
		query += ` AND service_id=?`
		args = append(args, strings.TrimSpace(serviceID))
	}
	query += ` ORDER BY CASE kind WHEN 'custom' THEN 0 ELSE 1 END,domain_name`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list service domains: %w", err)
	}
	defer rows.Close()
	out := make([]ServiceDomain, 0)
	for rows.Next() {
		item, err := scanServiceDomain(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) UpdateServiceDomainName(ctx context.Context, applicationID, environmentID, id, domainName string) (ServiceDomain, error) {
	return s.UpdateServiceDomain(ctx, applicationID, environmentID, id, domainName, "")
}

func (s *Store) UpdateServiceDomain(ctx context.Context, applicationID, environmentID, id, domainName, serviceID string) (ServiceDomain, error) {
	existing, err := s.GetServiceDomain(ctx, applicationID, environmentID, id)
	if err != nil {
		return ServiceDomain{}, err
	}
	if existing.Kind == "platform" {
		return ServiceDomain{}, ErrManagedDomain
	}
	if strings.TrimSpace(serviceID) == "" {
		serviceID = existing.ServiceID
	}
	var valid int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM service_environments se
		JOIN services svc ON svc.id=se.service_id
		JOIN environments env ON env.id=se.environment_id
		WHERE svc.application_id=? AND env.application_id=? AND se.environment_id=? AND se.service_id=?`,
		strings.TrimSpace(applicationID), strings.TrimSpace(applicationID), strings.TrimSpace(environmentID), strings.TrimSpace(serviceID)).Scan(&valid); err != nil {
		return ServiceDomain{}, err
	}
	if valid == 0 {
		return ServiceDomain{}, ErrEnvironmentNotFound
	}
	result, err := s.db.ExecContext(ctx, `
		UPDATE domains SET domain_name=?,service_id=?,ssl_status=?,last_cert_message='',cert_checked_at='',publish_state=?,publish_error='',updated_at=?,definition_updated_at=?
		WHERE id=? AND application_id=? AND environment_id=?`,
		strings.TrimSpace(domainName), strings.TrimSpace(serviceID), models.SSLStatusPending, models.PublishStateUnpublished, time.Now().UTC().Format(time.RFC3339), nowDefinitionStamp(), strings.TrimSpace(id), strings.TrimSpace(applicationID), strings.TrimSpace(environmentID))
	if err != nil {
		if isUniqueConstraint(err) {
			return ServiceDomain{}, ErrDuplicateDomain
		}
		return ServiceDomain{}, err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return ServiceDomain{}, ErrDomainNotFound
	}
	return s.GetServiceDomain(ctx, applicationID, environmentID, id)
}

func (s *Store) DeleteServiceDomain(ctx context.Context, applicationID, environmentID, id string) error {
	item, err := s.GetServiceDomain(ctx, applicationID, environmentID, id)
	if err != nil {
		return err
	}
	if item.Kind == "platform" {
		return ErrManagedDomain
	}
	result, err := s.db.ExecContext(ctx, `DELETE FROM domains WHERE id=? AND application_id=? AND environment_id=?`, strings.TrimSpace(id), strings.TrimSpace(applicationID), strings.TrimSpace(environmentID))
	if err != nil {
		return err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return ErrDomainNotFound
	}
	return nil
}

func (s *Store) RestoreServiceDomain(ctx context.Context, item ServiceDomain) error {
	if item.Kind == "" {
		item.Kind = "custom"
	}
	if item.PublishState == "" {
		item.PublishState = models.PublishStateUnpublished
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO domains(id,application_id,environment_id,service_id,domain_name,kind,ssl_status,last_cert_message,cert_checked_at,publish_state,publish_error,created_at,updated_at,definition_updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		item.ID, item.ApplicationID, item.EnvironmentID, item.ServiceID, item.DomainName, item.Kind, item.SSLStatus,
		item.LastCertMessage, item.CertCheckedAtRaw, item.PublishState, item.PublishError, item.CreatedAt, item.UpdatedAt,
		// A snapshot predates this column, and ServiceDomain does not carry
		// it, so a restored row seeds its definition stamp from updated_at --
		// the same fallback migration 0030 gives every pre-existing row.
		item.UpdatedAt)
	if err != nil {
		return fmt.Errorf("restore service domain: %w", err)
	}
	return nil
}

// embeddedIPv4 matches a dashed IPv4 address inside a label.
var embeddedIPv4 = regexp.MustCompile(`(^|-)\d{1,3}(-\d{1,3}){3}(-|$)`)

// platformLabel names a service environment, such as "web-shop" or
// "web-shop-staging". It never contains anything tied to one deployment, so a
// redeploy keeps the address and its certificate (ADR-0002 §22.3).
func platformLabel(service, application, environmentSlug, environmentKind string) string {
	parts := []string{service, application}
	if environmentKind != "production" {
		parts = append(parts, environmentSlug)
	}
	var b strings.Builder
	for _, char := range strings.ToLower(strings.Join(parts, "-")) {
		if (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') {
			b.WriteRune(char)
		} else if b.Len() > 0 && !strings.HasSuffix(b.String(), "-") {
			b.WriteByte('-')
		}
	}
	label := b.String()
	// 63 is the DNS limit; the rest is room for a "-xxxx" suffix.
	if len(label) > 58 {
		label = label[:58]
	}
	label = strings.Trim(label, "-")
	// sslip.io answers with the first address it finds in a name, so
	// "web-1-2-3-4" would send visitors to somebody else's server.
	if label == "" || embeddedIPv4.MatchString(label) {
		return "app"
	}
	return label
}

// EnsurePlatformServiceDomain returns the stable HostForge-managed hostname for
// a service environment. It lives under the platform domain, or under
// sslipDomain until one is registered. It is a no-op when neither is known.
func (s *Store) EnsurePlatformServiceDomain(ctx context.Context, sslipDomain, applicationID, environmentID, serviceID string) (ServiceDomain, bool, error) {
	existing, err := scanServiceDomain(s.db.QueryRowContext(ctx, `SELECT `+serviceDomainColumns+` FROM domains WHERE service_id=? AND environment_id=? AND kind='platform' LIMIT 1`, strings.TrimSpace(serviceID), strings.TrimSpace(environmentID)))
	if err == nil {
		return existing, false, nil
	}
	if err != sql.ErrNoRows {
		return ServiceDomain{}, false, err
	}
	state, err := s.GetOnboardingState(ctx)
	if err != nil {
		return ServiceDomain{}, false, err
	}
	platformDomain := strings.ToLower(strings.TrimSpace(state.PlatformDomain))
	if platformDomain == "" {
		platformDomain = sslipDomain
	}
	if platformDomain == "" {
		return ServiceDomain{}, false, nil
	}
	var serviceName, applicationName, environmentSlug, environmentKind string
	err = s.db.QueryRowContext(ctx, `
		SELECT svc.name,app.name,env.slug,env.kind FROM service_environments se
		JOIN services svc ON svc.id=se.service_id
		JOIN applications app ON app.id=svc.application_id
		JOIN environments env ON env.id=se.environment_id
		WHERE svc.application_id=? AND env.application_id=? AND se.environment_id=? AND se.service_id=?`,
		strings.TrimSpace(applicationID), strings.TrimSpace(applicationID), strings.TrimSpace(environmentID), strings.TrimSpace(serviceID)).Scan(&serviceName, &applicationName, &environmentSlug, &environmentKind)
	if err == sql.ErrNoRows {
		return ServiceDomain{}, false, ErrEnvironmentNotFound
	}
	if err != nil {
		return ServiceDomain{}, false, err
	}
	baseLabel := platformLabel(serviceName, applicationName, environmentSlug, environmentKind)
	for attempt := 0; attempt < 12; attempt++ {
		label := baseLabel
		// Two applications may share a name, and "app" names nothing.
		// The dashboard itself lives at "hostforge" under sslip.io.
		if attempt > 0 || label == "app" || label == "hostforge" {
			suffix := make([]byte, 2)
			if _, err := rand.Read(suffix); err != nil {
				return ServiceDomain{}, false, err
			}
			label = fmt.Sprintf("%s-%x", baseLabel, suffix)
		}
		now := time.Now().UTC().Format(time.RFC3339)
		id := newID()
		domainName := label + "." + platformDomain
		_, err = s.db.ExecContext(ctx, `
			INSERT INTO domains(id,application_id,environment_id,service_id,domain_name,kind,ssl_status,last_cert_message,cert_checked_at,created_at,updated_at,definition_updated_at)
			VALUES(?,?,?,?,?,'platform',?,?,?,?,?,?)`,
			id, strings.TrimSpace(applicationID), strings.TrimSpace(environmentID), strings.TrimSpace(serviceID), domainName,
			models.SSLStatusPending, "", "", now, now, nowDefinitionStamp())
		if err == nil {
			item, lookupErr := s.GetServiceDomain(ctx, applicationID, environmentID, id)
			return item, true, lookupErr
		}
		if !isUniqueConstraint(err) {
			return ServiceDomain{}, false, err
		}
		if existing, lookupErr := scanServiceDomain(s.db.QueryRowContext(ctx, `SELECT `+serviceDomainColumns+` FROM domains WHERE service_id=? AND environment_id=? AND kind='platform' LIMIT 1`, serviceID, environmentID)); lookupErr == nil {
			return existing, false, nil
		}
	}
	return ServiceDomain{}, false, fmt.Errorf("generate unique platform domain")
}

// EnsureActivePlatformServiceDomains backfills managed share URLs for releases
// that were already active when the platform-domain feature was enabled.
func (s *Store) EnsureActivePlatformServiceDomains(ctx context.Context, sslipDomain string) (int, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT svc.application_id,se.environment_id,se.service_id
		FROM service_environments se
		JOIN services svc ON svc.id=se.service_id
		WHERE se.active_deployment_id<>''`)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	type target struct{ applicationID, environmentID, serviceID string }
	targets := make([]target, 0)
	for rows.Next() {
		var item target
		if err := rows.Scan(&item.applicationID, &item.environmentID, &item.serviceID); err != nil {
			return 0, err
		}
		targets = append(targets, item)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	created := 0
	for _, item := range targets {
		_, wasCreated, err := s.EnsurePlatformServiceDomain(ctx, sslipDomain, item.applicationID, item.environmentID, item.serviceID)
		if err != nil {
			return created, err
		}
		if wasCreated {
			created++
		}
	}
	return created, nil
}

// MoveSslipServiceDomains renames generated sslip.io addresses to sslipDomain
// after the server's IP address changed: a name with the old address in it
// leads to a machine that is no longer this one. Addresses under a registered
// platform domain are left alone.
func (s *Store) MoveSslipServiceDomains(ctx context.Context, sslipDomain string) (int, error) {
	if sslipDomain == "" {
		return 0, nil
	}
	result, err := s.db.ExecContext(ctx, `
		UPDATE domains
		SET domain_name=substr(domain_name,1,instr(domain_name,'.')) || ?,
		    ssl_status='PENDING',last_cert_message='',cert_checked_at='',updated_at=?,definition_updated_at=?
		WHERE kind='platform' AND domain_name LIKE '%.sslip.io' AND domain_name NOT LIKE ?
		  AND EXISTS(SELECT 1 FROM onboarding_state WHERE id=1 AND platform_domain='')`,
		sslipDomain, time.Now().UTC().Format(time.RFC3339), nowDefinitionStamp(), "%."+sslipDomain)
	if err != nil {
		return 0, fmt.Errorf("move sslip.io domains: %w", err)
	}
	moved, err := result.RowsAffected()
	return int(moved), err
}
