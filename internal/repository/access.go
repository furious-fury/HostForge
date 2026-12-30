package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// Session is one browser that is signed in.
type Session struct {
	ID         string
	Method     string
	IP         string
	UserAgent  string
	CreatedAt  time.Time
	LastSeenAt time.Time
	ExpiresAt  time.Time
}

// OwnerAccount is the GitHub account that signs in to this server.
type OwnerAccount struct {
	GitHubUserID int64
	GitHubLogin  string
	GitHubName   string
	LinkedAt     time.Time
}

// OwnerProfile is the person who owns this server.
type OwnerProfile struct {
	Name          string
	PasswordHash  string
	PasswordSetAt time.Time
}

// ErrLoginCodeInvalid says that a sign-in link was used before, is too old, or
// never existed.
var ErrLoginCodeInvalid = errors.New("login code is not valid")

// How often a session in use writes its last use. Each request would be a
// write on a page that asks for news every few seconds.
const sessionSeenInterval = time.Minute

func stamp(value time.Time) string { return value.UTC().Format(time.RFC3339) }

// CreateSession saves a new session, and removes the ones that ended.
func (s *Store) CreateSession(ctx context.Context, session Session) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at<=?`, stamp(session.CreatedAt)); err != nil {
		return fmt.Errorf("remove ended sessions: %w", err)
	}
	return insertSession(ctx, s.db, session)
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func insertSession(ctx context.Context, db execer, session Session) error {
	if _, err := db.ExecContext(ctx, `
		INSERT INTO sessions(id,method,ip,user_agent,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?)`,
		session.ID, session.Method, session.IP, session.UserAgent,
		stamp(session.CreatedAt), stamp(session.CreatedAt), stamp(session.ExpiresAt)); err != nil {
		return fmt.Errorf("create session: %w", err)
	}
	return nil
}

// UseSession returns a session that still counts and remembers its use. It
// returns sql.ErrNoRows for a session that ended.
func (s *Store) UseSession(ctx context.Context, id, ip string, now time.Time) (Session, error) {
	session, err := scanSession(s.db.QueryRowContext(ctx, `
		SELECT id,method,ip,user_agent,created_at,last_seen_at,expires_at FROM sessions WHERE id=? AND expires_at>?`, id, stamp(now)))
	if err != nil {
		return Session{}, err
	}
	if now.Sub(session.LastSeenAt) >= sessionSeenInterval {
		session.IP, session.LastSeenAt = ip, now
		if _, err := s.db.ExecContext(ctx, `UPDATE sessions SET last_seen_at=?,ip=? WHERE id=?`, stamp(now), ip, id); err != nil {
			return Session{}, fmt.Errorf("remember session use: %w", err)
		}
	}
	return session, nil
}

// ListSessions returns the sessions that still count, the last used one first.
func (s *Store) ListSessions(ctx context.Context, now time.Time) ([]Session, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id,method,ip,user_agent,created_at,last_seen_at,expires_at FROM sessions
		WHERE expires_at>? ORDER BY last_seen_at DESC,created_at DESC`, stamp(now))
	if err != nil {
		return nil, fmt.Errorf("list sessions: %w", err)
	}
	defer rows.Close()
	sessions := []Session{}
	for rows.Next() {
		session, err := scanSession(rows)
		if err != nil {
			return nil, err
		}
		sessions = append(sessions, session)
	}
	return sessions, rows.Err()
}

func scanSession(row interface{ Scan(...any) error }) (Session, error) {
	var session Session
	var created, seen, expires string
	if err := row.Scan(&session.ID, &session.Method, &session.IP, &session.UserAgent, &created, &seen, &expires); err != nil {
		return Session{}, err
	}
	session.CreatedAt, session.LastSeenAt, session.ExpiresAt = parseTime(created), parseTime(seen), parseTime(expires)
	return session, nil
}

// DeleteSession signs one browser out. It returns sql.ErrNoRows when that
// session does not exist.
func (s *Store) DeleteSession(ctx context.Context, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE id=?`, id)
	if err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	if count, err := result.RowsAffected(); err != nil || count == 0 {
		return errors.Join(err, sql.ErrNoRows)
	}
	return nil
}

// DeleteOtherSessions signs out every browser except the one with this session.
func (s *Store) DeleteOtherSessions(ctx context.Context, id string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE id<>?`, id); err != nil {
		return fmt.Errorf("delete other sessions: %w", err)
	}
	return nil
}

// CreateLoginCode saves the hash of a new one-time code. The code before it
// stops working.
func (s *Store) CreateLoginCode(ctx context.Context, hash string, expires time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM login_codes`); err != nil {
		return fmt.Errorf("remove old login code: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO login_codes(code_hash,expires_at) VALUES(?,?)`, hash, stamp(expires)); err != nil {
		return fmt.Errorf("create login code: %w", err)
	}
	return tx.Commit()
}

// RedeemLoginCode trades a one-time code for a session. Whoever runs a command
// on the server owns it, so every other browser is signed out.
func (s *Store) RedeemLoginCode(ctx context.Context, hash string, session Session) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `DELETE FROM login_codes WHERE code_hash=? AND expires_at>?`, hash, stamp(session.CreatedAt))
	if err != nil {
		return fmt.Errorf("use login code: %w", err)
	}
	if count, err := result.RowsAffected(); err != nil || count == 0 {
		return errors.Join(err, ErrLoginCodeInvalid)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions`); err != nil {
		return fmt.Errorf("end other sessions: %w", err)
	}
	if err := insertSession(ctx, tx, session); err != nil {
		return err
	}
	return tx.Commit()
}

// GetOwnerAccount returns sql.ErrNoRows while no GitHub account is linked.
func (s *Store) GetOwnerAccount(ctx context.Context) (OwnerAccount, error) {
	var owner OwnerAccount
	var linked string
	if err := s.db.QueryRowContext(ctx, `SELECT github_user_id,github_login,github_name,linked_at FROM owner_account WHERE id=1`).
		Scan(&owner.GitHubUserID, &owner.GitHubLogin, &owner.GitHubName, &linked); err != nil {
		return OwnerAccount{}, err
	}
	owner.LinkedAt = parseTime(linked)
	return owner, nil
}

// SetOwnerAccount links the GitHub account that signs in from now on.
func (s *Store) SetOwnerAccount(ctx context.Context, userID int64, login, name string) error {
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO owner_account(id,github_user_id,github_login,github_name,linked_at) VALUES(1,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET github_user_id=excluded.github_user_id,github_login=excluded.github_login,github_name=excluded.github_name,linked_at=excluded.linked_at`,
		userID, login, name, stamp(time.Now())); err != nil {
		return fmt.Errorf("link owner account: %w", err)
	}
	return nil
}

// GetOwnerProfile returns the name and the password of the owner. Both can be
// empty.
func (s *Store) GetOwnerProfile(ctx context.Context) (OwnerProfile, error) {
	var profile OwnerProfile
	var set string
	if err := s.db.QueryRowContext(ctx, `SELECT name,password_hash,password_set_at FROM owner_profile WHERE id=1`).
		Scan(&profile.Name, &profile.PasswordHash, &set); err != nil {
		return OwnerProfile{}, fmt.Errorf("read owner profile: %w", err)
	}
	profile.PasswordSetAt = parseTime(set)
	return profile, nil
}

// SetOwnerName saves what the dashboard calls the owner. It can be empty.
func (s *Store) SetOwnerName(ctx context.Context, name string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE owner_profile SET name=? WHERE id=1`, name); err != nil {
		return fmt.Errorf("save owner name: %w", err)
	}
	return nil
}

// SetOwnerPassword saves the hash of a new password, and signs out every
// browser except the one with session keep.
func (s *Store) SetOwnerPassword(ctx context.Context, hash, keep string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE owner_profile SET password_hash=?,password_set_at=? WHERE id=1`, hash, stamp(time.Now())); err != nil {
		return fmt.Errorf("save owner password: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE id<>?`, keep); err != nil {
		return fmt.Errorf("end other sessions: %w", err)
	}
	return tx.Commit()
}

// AddGitHubSignInAddress remembers an address that the GitHub App accepts.
func (s *Store) AddGitHubSignInAddress(ctx context.Context, url string) error {
	if _, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO github_sign_in_addresses(url) VALUES(?)`, url); err != nil {
		return fmt.Errorf("remember GitHub sign-in address: %w", err)
	}
	return nil
}

// HasGitHubSignInAddress says whether the GitHub App is known to accept an
// address. An address that somebody added on GitHub counts after its first use.
func (s *Store) HasGitHubSignInAddress(ctx context.Context, url string) (bool, error) {
	var known bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM github_sign_in_addresses WHERE url=?)`, url).Scan(&known)
	return known, err
}
