package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"tearsheet/server/internal/model"
)

var (
	ErrShareNotFound   = errors.New("relay sheet not found or expired")
	ErrSessionNotFound = errors.New("relay upload session not found or expired")
	ErrForbiddenOwner  = errors.New("invalid owner token")
	ErrForbiddenUpload = errors.New("invalid upload token")
	ErrInvalidPassword = errors.New("invalid share password")
)

type RelaySession struct {
	ShortID          string    `json:"shortId"`
	AllowGuestAppend bool      `json:"allowGuestAppend"`
	HasPassword      bool      `json:"hasPassword"`
	ExpiresAt        time.Time `json:"expiresAt"`
	CreatedAt        time.Time `json:"createdAt"`
}

type CreateRelaySessionInput struct {
	ShortID          string
	UploadToken      string
	OwnerToken       string
	Password         string
	AllowGuestAppend bool
	ExpiresAt        time.Time
}

type ShareRecord struct {
	ShortID          string          `json:"shortId"`
	Sheet            model.TearSheet `json:"sheet"`
	AllowGuestAppend bool            `json:"allowGuestAppend"`
	HasPassword      bool            `json:"hasPassword"`
	Rev              int64           `json:"rev"`
	ExpiresAt        time.Time       `json:"expiresAt"`
	CreatedAt        time.Time       `json:"createdAt"`
	UpdatedAt        time.Time       `json:"updatedAt"`
}

type CreateShareInput struct {
	ShortID          string
	OwnerToken       string
	Password         string
	Sheet            model.TearSheet
	AllowGuestAppend bool
	ExpiresAt        time.Time
}

type ApplyOpResult struct {
	Record    ShareRecord
	Duplicate bool
}

func hashSharePassword(shortID string, password string) []byte {
	trimmed := strings.TrimSpace(password)
	if trimmed == "" {
		return nil
	}
	sum := sha256.Sum256([]byte("pwd:" + shortID + ":" + trimmed))
	return sum[:]
}

func deriveAssetAccessKey(shortID string, passwordHash []byte) string {
	if len(passwordHash) == 0 {
		return ""
	}
	sum := sha256.Sum256([]byte("asset:" + shortID + ":" + hex.EncodeToString(passwordHash)))
	return hex.EncodeToString(sum[:16])
}

func decorateSheetAssetURLs(sheet *model.TearSheet, shortID string, passwordHash []byte) {
	if sheet == nil || len(passwordHash) == 0 {
		return
	}
	key := deriveAssetAccessKey(shortID, passwordHash)
	if strings.HasPrefix(sheet.CustomBgImage, "/uploads/") {
		baseBg := strings.SplitN(sheet.CustomBgImage, "?", 2)[0]
		sheet.CustomBgImage = baseBg + "?k=" + key
	}
	for i := range sheet.Blocks {
		img := sheet.Blocks[i].Image
		if img == nil || img.RemoteUrl == "" {
			continue
		}
		base := strings.SplitN(img.RemoteUrl, "?", 2)[0]
		img.RemoteUrl = base + "?k=" + key
	}
}

type Store interface {
	CreateRelaySession(ctx context.Context, in CreateRelaySessionInput) (RelaySession, error)
	VerifyRelayUpload(ctx context.Context, shortID string, uploadToken string) (RelaySession, error)
	CommitRelaySession(ctx context.Context, shortID string, uploadToken string, sheet model.TearSheet) (ShareRecord, error)
	CreateShare(ctx context.Context, in CreateShareInput) (ShareRecord, error)
	GetShare(ctx context.Context, shortID string) (ShareRecord, error)
	VerifyShareAccess(ctx context.Context, shortID string, password string, ownerToken string) error
	VerifyShareOwner(ctx context.Context, shortID string, ownerToken string) error
	UpdateShareSheet(ctx context.Context, shortID string, ownerToken string, sheet model.TearSheet) (ShareRecord, error)
	ShareAssetAccessKey(ctx context.Context, shortID string) (string, bool, error)
	ApplyShareOp(ctx context.Context, shortID string, op model.ShareOp) (ApplyOpResult, error)
	RevokeShare(ctx context.Context, shortID string, ownerToken string) error
	PurgeShare(ctx context.Context, shortID string) (bool, error)
	ReapExpired(ctx context.Context) ([]string, error)
	ListActiveDeadlines(ctx context.Context) (map[string]time.Time, error)
	Close()
}
