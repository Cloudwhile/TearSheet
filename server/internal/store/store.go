package store

import (
	"context"
	"errors"
	"time"

	"tearsheet/server/internal/model"
)

var (
	ErrShareNotFound   = errors.New("relay sheet not found or expired")
	ErrSessionNotFound = errors.New("relay upload session not found or expired")
	ErrForbiddenOwner  = errors.New("invalid owner token")
	ErrForbiddenUpload = errors.New("invalid upload token")
)

type RelaySession struct {
	ShortID          string    `json:"shortId"`
	AllowGuestAppend bool      `json:"allowGuestAppend"`
	ExpiresAt        time.Time `json:"expiresAt"`
	CreatedAt        time.Time `json:"createdAt"`
}

type CreateRelaySessionInput struct {
	ShortID          string
	UploadToken      string
	OwnerToken       string
	AllowGuestAppend bool
	ExpiresAt        time.Time
}

type ShareRecord struct {
	ShortID          string          `json:"shortId"`
	Sheet            model.TearSheet `json:"sheet"`
	AllowGuestAppend bool            `json:"allowGuestAppend"`
	Rev              int64           `json:"rev"`
	ExpiresAt        time.Time       `json:"expiresAt"`
	CreatedAt        time.Time       `json:"createdAt"`
	UpdatedAt        time.Time       `json:"updatedAt"`
}

type CreateShareInput struct {
	ShortID          string
	OwnerToken       string
	Sheet            model.TearSheet
	AllowGuestAppend bool
	ExpiresAt        time.Time
}

type ApplyOpResult struct {
	Record    ShareRecord
	Duplicate bool
}

type Store interface {
	CreateRelaySession(ctx context.Context, in CreateRelaySessionInput) (RelaySession, error)
	VerifyRelayUpload(ctx context.Context, shortID string, uploadToken string) (RelaySession, error)
	CommitRelaySession(ctx context.Context, shortID string, uploadToken string, sheet model.TearSheet) (ShareRecord, error)
	CreateShare(ctx context.Context, in CreateShareInput) (ShareRecord, error)
	GetShare(ctx context.Context, shortID string) (ShareRecord, error)
	ApplyShareOp(ctx context.Context, shortID string, op model.ShareOp) (ApplyOpResult, error)
	RevokeShare(ctx context.Context, shortID string, ownerToken string) error
	PurgeShare(ctx context.Context, shortID string) (bool, error)
	ReapExpired(ctx context.Context) ([]string, error)
	ListActiveDeadlines(ctx context.Context) (map[string]time.Time, error)
	Close()
}
