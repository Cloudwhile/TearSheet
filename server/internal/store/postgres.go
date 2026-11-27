package store

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"tearsheet/server/internal/model"
)

//go:embed migrations/001_init.sql
var initMigrationSQL string

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	if cfg.MaxConns < 16 {
		cfg.MaxConns = 16
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	if _, err := pool.Exec(ctx, initMigrationSQL); err != nil {
		pool.Close()
		return nil, fmt.Errorf("apply postgres migrations: %w", err)
	}
	return &PostgresStore{pool: pool}, nil
}

func (s *PostgresStore) Close() {
	if s.pool != nil {
		s.pool.Close()
	}
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (s *PostgresStore) CreateShare(ctx context.Context, in CreateShareInput) (ShareRecord, error) {
	if err := model.ValidateAndSanitizeSharedSheet(&in.Sheet); err != nil {
		return ShareRecord{}, err
	}
	rawJSON, err := json.Marshal(in.Sheet)
	if err != nil {
		return ShareRecord{}, err
	}
	tokenHash := hashToken(in.OwnerToken)

	var rec ShareRecord
	rec.ShortID = in.ShortID
	rec.Sheet = in.Sheet
	rec.AllowGuestAppend = in.AllowGuestAppend
	rec.ExpiresAt = in.ExpiresAt

	err = s.pool.QueryRow(ctx, `
		INSERT INTO shared_sheets (short_id, owner_token_hash, sheet_json, allow_guest_append, rev, expires_at)
		VALUES ($1, $2, $3::jsonb, $4, 1, $5)
		RETURNING rev, created_at, updated_at
	`, in.ShortID, tokenHash, string(rawJSON), in.AllowGuestAppend, in.ExpiresAt).Scan(
		&rec.Rev, &rec.CreatedAt, &rec.UpdatedAt,
	)
	if err != nil {
		return ShareRecord{}, fmt.Errorf("insert shared_sheet: %w", err)
	}
	return rec, nil
}

func (s *PostgresStore) GetShare(ctx context.Context, shortID string) (ShareRecord, error) {
	var (
		rawJSON   []byte
		rec       ShareRecord
		revokedAt *time.Time
	)
	err := s.pool.QueryRow(ctx, `
		SELECT sheet_json, allow_guest_append, rev, expires_at, revoked_at, created_at, updated_at
		FROM shared_sheets
		WHERE short_id = $1
	`, shortID).Scan(
		&rawJSON,
		&rec.AllowGuestAppend,
		&rec.Rev,
		&rec.ExpiresAt,
		&revokedAt,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ShareRecord{}, ErrShareNotFound
	}
	if err != nil {
		return ShareRecord{}, err
	}
	if revokedAt != nil || !rec.ExpiresAt.After(time.Now()) {
		return ShareRecord{}, ErrShareNotFound
	}
	if err := json.Unmarshal(rawJSON, &rec.Sheet); err != nil {
		return ShareRecord{}, err
	}
	rec.ShortID = shortID
	return rec, nil
}

func (s *PostgresStore) ApplyShareOp(ctx context.Context, shortID string, op model.ShareOp) (ApplyOpResult, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return ApplyOpResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		rawJSON   []byte
		rec       ShareRecord
		revokedAt *time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT sheet_json, allow_guest_append, rev, expires_at, revoked_at, created_at, updated_at
		FROM shared_sheets
		WHERE short_id = $1
		FOR UPDATE
	`, shortID).Scan(
		&rawJSON,
		&rec.AllowGuestAppend,
		&rec.Rev,
		&rec.ExpiresAt,
		&revokedAt,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ApplyOpResult{}, ErrShareNotFound
	}
	if err != nil {
		return ApplyOpResult{}, err
	}
	if revokedAt != nil || !rec.ExpiresAt.After(time.Now()) {
		return ApplyOpResult{}, ErrShareNotFound
	}
	if err := json.Unmarshal(rawJSON, &rec.Sheet); err != nil {
		return ApplyOpResult{}, err
	}
	rec.ShortID = shortID

	cmdTag, err := tx.Exec(ctx, `
		INSERT INTO share_applied_ops (short_id, op_id)
		VALUES ($1, $2)
		ON CONFLICT (short_id, op_id) DO NOTHING
	`, shortID, op.OpID)
	if err != nil {
		return ApplyOpResult{}, err
	}
	if cmdTag.RowsAffected() == 0 {
		if err := tx.Commit(ctx); err != nil {
			return ApplyOpResult{}, err
		}
		return ApplyOpResult{Record: rec, Duplicate: true}, nil
	}

	if err := model.ApplyOpToSheet(&rec.Sheet, op, rec.AllowGuestAppend); err != nil {
		return ApplyOpResult{}, err
	}
	if err := model.ValidateAndSanitizeSharedSheet(&rec.Sheet); err != nil {
		return ApplyOpResult{}, err
	}

	updatedBytes, err := json.Marshal(rec.Sheet)
	if err != nil {
		return ApplyOpResult{}, err
	}

	err = tx.QueryRow(ctx, `
		UPDATE shared_sheets
		SET sheet_json = $2::jsonb, rev = rev + 1, updated_at = NOW()
		WHERE short_id = $1
		RETURNING rev, updated_at
	`, shortID, string(updatedBytes)).Scan(&rec.Rev, &rec.UpdatedAt)
	if err != nil {
		return ApplyOpResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return ApplyOpResult{}, err
	}
	return ApplyOpResult{Record: rec, Duplicate: false}, nil
}

func (s *PostgresStore) RevokeShare(ctx context.Context, shortID string, ownerToken string) error {
	if ownerToken == "" {
		return ErrForbiddenOwner
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var storedHash []byte
	err = tx.QueryRow(ctx, `
		SELECT owner_token_hash FROM shared_sheets WHERE short_id = $1 FOR UPDATE
	`, shortID).Scan(&storedHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrShareNotFound
	}
	if err != nil {
		return err
	}
	givenHash := hashToken(ownerToken)
	if subtle.ConstantTimeCompare(storedHash, givenHash) != 1 {
		return ErrForbiddenOwner
	}

	if _, err := tx.Exec(ctx, `DELETE FROM shared_sheets WHERE short_id = $1`, shortID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) ReapExpired(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		DELETE FROM shared_sheets
		WHERE revoked_at IS NOT NULL OR expires_at <= NOW()
		RETURNING short_id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var deleted []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		deleted = append(deleted, id)
	}
	return deleted, rows.Err()
}
