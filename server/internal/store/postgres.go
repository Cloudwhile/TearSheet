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

func withDBTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	if _, hasDeadline := ctx.Deadline(); hasDeadline {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, 12*time.Second)
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	cfg.ConnConfig.ConnectTimeout = 8 * time.Second
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	initCtx, cancel := withDBTimeout(ctx)
	defer cancel()
	pool, err := pgxpool.NewWithConfig(initCtx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(initCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	if _, err := pool.Exec(initCtx, initMigrationSQL); err != nil {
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

func (s *PostgresStore) CreateRelaySession(ctx context.Context, in CreateRelaySessionInput) (RelaySession, error) {
	if !in.ExpiresAt.After(time.Now()) {
		return RelaySession{}, ErrSessionNotFound
	}
	uploadHash := hashToken(in.UploadToken)
	ownerHash := hashToken(in.OwnerToken)
	pwdHash := hashSharePassword(in.ShortID, in.Password)

	var sess RelaySession
	sess.ShortID = in.ShortID
	sess.AllowGuestAppend = in.AllowGuestAppend
	sess.HasPassword = len(pwdHash) > 0
	sess.ExpiresAt = in.ExpiresAt

	err := s.pool.QueryRow(ctx, `
		INSERT INTO relay_sessions (short_id, upload_token_hash, owner_token_hash, password_hash, allow_guest_append, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING created_at
	`, in.ShortID, uploadHash, ownerHash, pwdHash, in.AllowGuestAppend, in.ExpiresAt).Scan(&sess.CreatedAt)
	if err != nil {
		return RelaySession{}, fmt.Errorf("insert relay_session: %w", err)
	}
	return sess, nil
}

func (s *PostgresStore) VerifyRelayUpload(ctx context.Context, shortID string, uploadToken string) (RelaySession, error) {
	if uploadToken == "" {
		return RelaySession{}, ErrForbiddenUpload
	}
	var (
		storedUploadHash []byte
		pwdHash          []byte
		sess             RelaySession
	)
	err := s.pool.QueryRow(ctx, `
		SELECT upload_token_hash, password_hash, allow_guest_append, expires_at, created_at
		FROM relay_sessions
		WHERE short_id = $1
	`, shortID).Scan(
		&storedUploadHash,
		&pwdHash,
		&sess.AllowGuestAppend,
		&sess.ExpiresAt,
		&sess.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return RelaySession{}, ErrSessionNotFound
	}
	if err != nil {
		return RelaySession{}, err
	}
	if !sess.ExpiresAt.After(time.Now()) {
		return RelaySession{}, ErrSessionNotFound
	}
	if subtle.ConstantTimeCompare(storedUploadHash, hashToken(uploadToken)) != 1 {
		return RelaySession{}, ErrForbiddenUpload
	}
	sess.ShortID = shortID
	sess.HasPassword = len(pwdHash) > 0
	return sess, nil
}

func (s *PostgresStore) CommitRelaySession(ctx context.Context, shortID string, uploadToken string, sheet model.TearSheet) (ShareRecord, error) {
	if uploadToken == "" {
		return ShareRecord{}, ErrForbiddenUpload
	}
	if err := model.ValidateAndSanitizeSharedSheet(&sheet); err != nil {
		return ShareRecord{}, err
	}
	rawJSON, err := json.Marshal(sheet)
	if err != nil {
		return ShareRecord{}, err
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return ShareRecord{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		storedUploadHash []byte
		ownerHash        []byte
		pwdHash          []byte
		allowGuestAppend bool
		expiresAt        time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT upload_token_hash, owner_token_hash, password_hash, allow_guest_append, expires_at
		FROM relay_sessions
		WHERE short_id = $1
		FOR UPDATE
	`, shortID).Scan(&storedUploadHash, &ownerHash, &pwdHash, &allowGuestAppend, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ShareRecord{}, ErrSessionNotFound
	}
	if err != nil {
		return ShareRecord{}, err
	}
	if !expiresAt.After(time.Now()) {
		_, _ = tx.Exec(ctx, `DELETE FROM relay_sessions WHERE short_id = $1`, shortID)
		_ = tx.Commit(ctx)
		return ShareRecord{}, ErrSessionNotFound
	}
	if subtle.ConstantTimeCompare(storedUploadHash, hashToken(uploadToken)) != 1 {
		return ShareRecord{}, ErrForbiddenUpload
	}

	if _, err := tx.Exec(ctx, `DELETE FROM relay_sessions WHERE short_id = $1`, shortID); err != nil {
		return ShareRecord{}, err
	}

	var rec ShareRecord
	rec.ShortID = shortID
	rec.Sheet = sheet
	decorateSheetAssetURLs(&rec.Sheet, shortID, pwdHash)
	rec.AllowGuestAppend = allowGuestAppend
	rec.HasPassword = len(pwdHash) > 0
	rec.ExpiresAt = expiresAt

	err = tx.QueryRow(ctx, `
		INSERT INTO shared_sheets (short_id, owner_token_hash, password_hash, sheet_json, allow_guest_append, rev, expires_at)
		VALUES ($1, $2, $3, $4::jsonb, $5, 1, $6)
		RETURNING rev, created_at, updated_at
	`, shortID, ownerHash, pwdHash, string(rawJSON), allowGuestAppend, expiresAt).Scan(
		&rec.Rev, &rec.CreatedAt, &rec.UpdatedAt,
	)
	if err != nil {
		return ShareRecord{}, fmt.Errorf("commit shared_sheet: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return ShareRecord{}, err
	}
	return rec, nil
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
	pwdHash := hashSharePassword(in.ShortID, in.Password)

	var rec ShareRecord
	rec.ShortID = in.ShortID
	rec.Sheet = in.Sheet
	decorateSheetAssetURLs(&rec.Sheet, in.ShortID, pwdHash)
	rec.AllowGuestAppend = in.AllowGuestAppend
	rec.HasPassword = len(pwdHash) > 0
	rec.ExpiresAt = in.ExpiresAt

	err = s.pool.QueryRow(ctx, `
		INSERT INTO shared_sheets (short_id, owner_token_hash, password_hash, sheet_json, allow_guest_append, rev, expires_at)
		VALUES ($1, $2, $3, $4::jsonb, $5, 1, $6)
		RETURNING rev, created_at, updated_at
	`, in.ShortID, tokenHash, pwdHash, string(rawJSON), in.AllowGuestAppend, in.ExpiresAt).Scan(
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
		pwdHash   []byte
		rec       ShareRecord
		revokedAt *time.Time
	)
	err := s.pool.QueryRow(ctx, `
		SELECT sheet_json, password_hash, allow_guest_append, rev, expires_at, revoked_at, created_at, updated_at
		FROM shared_sheets
		WHERE short_id = $1
	`, shortID).Scan(
		&rawJSON,
		&pwdHash,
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
	decorateSheetAssetURLs(&rec.Sheet, shortID, pwdHash)
	rec.ShortID = shortID
	rec.HasPassword = len(pwdHash) > 0
	return rec, nil
}

func (s *PostgresStore) VerifyShareAccess(ctx context.Context, shortID string, password string, ownerToken string) error {
	var (
		ownHash   []byte
		pwdHash   []byte
		expiresAt time.Time
		revokedAt *time.Time
	)
	err := s.pool.QueryRow(ctx, `
		SELECT owner_token_hash, password_hash, expires_at, revoked_at
		FROM shared_sheets
		WHERE short_id = $1
	`, shortID).Scan(&ownHash, &pwdHash, &expiresAt, &revokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrShareNotFound
	}
	if err != nil {
		return err
	}
	if revokedAt != nil || !expiresAt.After(time.Now()) {
		return ErrShareNotFound
	}
	if len(pwdHash) == 0 {
		return nil
	}
	if ownerToken != "" && subtle.ConstantTimeCompare(ownHash, hashToken(ownerToken)) == 1 {
		return nil
	}
	givenPwd := hashSharePassword(shortID, password)
	if len(givenPwd) > 0 && subtle.ConstantTimeCompare(pwdHash, givenPwd) == 1 {
		return nil
	}
	return ErrInvalidPassword
}

func (s *PostgresStore) ShareAssetAccessKey(ctx context.Context, shortID string) (string, bool, error) {
	var (
		pwdHash   []byte
		expiresAt time.Time
		revokedAt *time.Time
	)
	err := s.pool.QueryRow(ctx, `
		SELECT password_hash, expires_at, revoked_at
		FROM shared_sheets
		WHERE short_id = $1
	`, shortID).Scan(&pwdHash, &expiresAt, &revokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, ErrShareNotFound
	}
	if err != nil {
		return "", false, err
	}
	if revokedAt != nil || !expiresAt.After(time.Now()) {
		return "", false, ErrShareNotFound
	}
	if len(pwdHash) == 0 {
		return "", false, nil
	}
	return deriveAssetAccessKey(shortID, pwdHash), true, nil
}

func (s *PostgresStore) VerifyShareOwner(ctx context.Context, shortID string, ownerToken string) error {
	if ownerToken == "" {
		return ErrForbiddenOwner
	}
	var (
		storedHash []byte
		expiresAt  time.Time
		revokedAt  *time.Time
	)
	err := s.pool.QueryRow(ctx, `
		SELECT owner_token_hash, expires_at, revoked_at
		FROM shared_sheets
		WHERE short_id = $1
	`, shortID).Scan(&storedHash, &expiresAt, &revokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrShareNotFound
	}
	if err != nil {
		return err
	}
	if revokedAt != nil || !expiresAt.After(time.Now()) {
		return ErrShareNotFound
	}
	if subtle.ConstantTimeCompare(storedHash, hashToken(ownerToken)) != 1 {
		return ErrForbiddenOwner
	}
	return nil
}

func (s *PostgresStore) UpdateShareSheet(ctx context.Context, shortID string, ownerToken string, sheet model.TearSheet) (ShareRecord, error) {
	if ownerToken == "" {
		return ShareRecord{}, ErrForbiddenOwner
	}
	if err := model.ValidateAndSanitizeSharedSheet(&sheet); err != nil {
		return ShareRecord{}, err
	}
	updatedBytes, err := json.Marshal(sheet)
	if err != nil {
		return ShareRecord{}, err
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return ShareRecord{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		ownerHash []byte
		pwdHash   []byte
		rec       ShareRecord
		revokedAt *time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT owner_token_hash, password_hash, allow_guest_append, rev, expires_at, revoked_at, created_at, updated_at
		FROM shared_sheets
		WHERE short_id = $1
		FOR UPDATE
	`, shortID).Scan(
		&ownerHash,
		&pwdHash,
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
	if subtle.ConstantTimeCompare(ownerHash, hashToken(ownerToken)) != 1 {
		return ShareRecord{}, ErrForbiddenOwner
	}

	err = tx.QueryRow(ctx, `
		UPDATE shared_sheets
		SET sheet_json = $2::jsonb, rev = rev + 1, updated_at = NOW()
		WHERE short_id = $1
		RETURNING rev, updated_at
	`, shortID, string(updatedBytes)).Scan(&rec.Rev, &rec.UpdatedAt)
	if err != nil {
		return ShareRecord{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ShareRecord{}, err
	}

	rec.ShortID = shortID
	rec.HasPassword = len(pwdHash) > 0
	_ = json.Unmarshal(updatedBytes, &rec.Sheet)
	decorateSheetAssetURLs(&rec.Sheet, shortID, pwdHash)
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
		ownerHash []byte
		pwdHash   []byte
		rec       ShareRecord
		revokedAt *time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT sheet_json, owner_token_hash, password_hash, allow_guest_append, rev, expires_at, revoked_at, created_at, updated_at
		FROM shared_sheets
		WHERE short_id = $1
		FOR UPDATE
	`, shortID).Scan(
		&rawJSON,
		&ownerHash,
		&pwdHash,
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
	rec.HasPassword = len(pwdHash) > 0

	cmdTag, err := tx.Exec(ctx, `
		INSERT INTO share_applied_ops (short_id, op_id)
		VALUES ($1, $2)
		ON CONFLICT (short_id, op_id) DO NOTHING
	`, shortID, op.OpID)
	if err != nil {
		return ApplyOpResult{}, err
	}
	if cmdTag.RowsAffected() == 0 {
		decorateSheetAssetURLs(&rec.Sheet, shortID, pwdHash)
		if err := tx.Commit(ctx); err != nil {
			return ApplyOpResult{}, err
		}
		return ApplyOpResult{Record: rec, Duplicate: true}, nil
	}

	if op.OwnerToken != "" && len(ownerHash) > 0 && subtle.ConstantTimeCompare(ownerHash, hashToken(op.OwnerToken)) == 1 {
		op.IsOwner = true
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
	decorateSheetAssetURLs(&rec.Sheet, shortID, pwdHash)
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

	givenHash := hashToken(ownerToken)

	var storedHash []byte
	err = tx.QueryRow(ctx, `
		SELECT owner_token_hash FROM shared_sheets WHERE short_id = $1 FOR UPDATE
	`, shortID).Scan(&storedHash)
	if err == nil {
		if subtle.ConstantTimeCompare(storedHash, givenHash) != 1 {
			return ErrForbiddenOwner
		}
		if _, err := tx.Exec(ctx, `DELETE FROM shared_sheets WHERE short_id = $1`, shortID); err != nil {
			return err
		}
		_, _ = tx.Exec(ctx, `DELETE FROM relay_sessions WHERE short_id = $1`, shortID)
		return tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}

	err = tx.QueryRow(ctx, `
		SELECT owner_token_hash FROM relay_sessions WHERE short_id = $1 FOR UPDATE
	`, shortID).Scan(&storedHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrShareNotFound
	}
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(storedHash, givenHash) != 1 {
		return ErrForbiddenOwner
	}
	if _, err := tx.Exec(ctx, `DELETE FROM relay_sessions WHERE short_id = $1`, shortID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) PurgeShare(ctx context.Context, shortID string) (bool, error) {
	tag1, err1 := s.pool.Exec(ctx, `DELETE FROM shared_sheets WHERE short_id = $1`, shortID)
	if err1 != nil {
		return false, err1
	}
	tag2, err2 := s.pool.Exec(ctx, `DELETE FROM relay_sessions WHERE short_id = $1`, shortID)
	if err2 != nil {
		return false, err2
	}
	return tag1.RowsAffected()+tag2.RowsAffected() > 0, nil
}

func (s *PostgresStore) ReapExpired(ctx context.Context) ([]string, error) {
	seen := make(map[string]struct{})

	rows1, err := s.pool.Query(ctx, `
		DELETE FROM relay_sessions
		WHERE expires_at <= NOW()
		RETURNING short_id
	`)
	if err != nil {
		return nil, err
	}
	for rows1.Next() {
		var id string
		if err := rows1.Scan(&id); err != nil {
			rows1.Close()
			return nil, err
		}
		seen[id] = struct{}{}
	}
	if err := rows1.Err(); err != nil {
		rows1.Close()
		return nil, err
	}
	rows1.Close()

	rows2, err := s.pool.Query(ctx, `
		DELETE FROM shared_sheets
		WHERE revoked_at IS NOT NULL OR expires_at <= NOW()
		RETURNING short_id
	`)
	if err != nil {
		return nil, err
	}
	defer rows2.Close()

	for rows2.Next() {
		var id string
		if err := rows2.Scan(&id); err != nil {
			return nil, err
		}
		seen[id] = struct{}{}
	}
	if err := rows2.Err(); err != nil {
		return nil, err
	}

	deleted := make([]string, 0, len(seen))
	for id := range seen {
		deleted = append(deleted, id)
	}
	return deleted, nil
}

func (s *PostgresStore) ListActiveDeadlines(ctx context.Context) (map[string]time.Time, error) {
	out := make(map[string]time.Time)

	rows1, err := s.pool.Query(ctx, `
		SELECT short_id, expires_at FROM relay_sessions WHERE expires_at > NOW()
	`)
	if err != nil {
		return nil, err
	}
	for rows1.Next() {
		var id string
		var exp time.Time
		if err := rows1.Scan(&id, &exp); err == nil {
			out[id] = exp
		}
	}
	rows1.Close()

	rows2, err := s.pool.Query(ctx, `
		SELECT short_id, expires_at FROM shared_sheets WHERE revoked_at IS NULL AND expires_at > NOW()
	`)
	if err != nil {
		return nil, err
	}
	defer rows2.Close()
	for rows2.Next() {
		var id string
		var exp time.Time
		if err := rows2.Scan(&id, &exp); err == nil {
			out[id] = exp
		}
	}
	return out, rows2.Err()
}
