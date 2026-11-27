package store

import (
	"context"
	"errors"
	"time"

	"tearsheet/server/internal/model"
)

var (
	ErrShareNotFound  = errors.New("shared sheet not found or expired")
	ErrForbiddenOwner = errors.New("invalid owner token")
)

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
	CreateShare(ctx context.Context, in CreateShareInput) (ShareRecord, error)
	GetShare(ctx context.Context, shortID string) (ShareRecord, error)
	ApplyShareOp(ctx context.Context, shortID string, op model.ShareOp) (ApplyOpResult, error)
	RevokeShare(ctx context.Context, shortID string, ownerToken string) error
	ReapExpired(ctx context.Context) ([]string, error)
	Close()
}
