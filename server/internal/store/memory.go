package store

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"sync"
	"time"

	"tearsheet/server/internal/model"
)

type memRelaySession struct {
	shortID          string
	uploadTokenHash  []byte
	ownerTokenHash   []byte
	passwordHash     []byte
	allowGuestAppend bool
	expiresAt        time.Time
	createdAt        time.Time
}

type memShareEntry struct {
	shortID          string
	ownerTokenHash   []byte
	passwordHash     []byte
	sheetJSON        []byte
	allowGuestAppend bool
	rev              int64
	expiresAt        time.Time
	createdAt        time.Time
	updatedAt        time.Time
	appliedOps       map[string]struct{}
}

// MemoryRelayStore provides the default zero-database ephemeral Relay backend.
// All relayed text payloads are held strictly in memory and zeroed out upon expiration.
type MemoryRelayStore struct {
	mu       sync.RWMutex
	sessions map[string]*memRelaySession
	shares   map[string]*memShareEntry
}

func NewMemoryRelayStore() *MemoryRelayStore {
	return &MemoryRelayStore{
		sessions: make(map[string]*memRelaySession),
		shares:   make(map[string]*memShareEntry),
	}
}

func (m *MemoryRelayStore) Close() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, sh := range m.shares {
		clear(sh.sheetJSON)
		delete(m.shares, id)
	}
	clear(m.sessions)
}

func (m *MemoryRelayStore) CreateRelaySession(_ context.Context, in CreateRelaySessionInput) (RelaySession, error) {
	now := time.Now()
	if !in.ExpiresAt.After(now) {
		return RelaySession{}, ErrSessionNotFound
	}
	pwdHash := hashSharePassword(in.ShortID, in.Password)
	sess := &memRelaySession{
		shortID:          in.ShortID,
		uploadTokenHash:  hashToken(in.UploadToken),
		ownerTokenHash:   hashToken(in.OwnerToken),
		passwordHash:     pwdHash,
		allowGuestAppend: in.AllowGuestAppend,
		expiresAt:        in.ExpiresAt,
		createdAt:        now,
	}
	m.mu.Lock()
	m.sessions[in.ShortID] = sess
	m.mu.Unlock()

	return RelaySession{
		ShortID:          sess.shortID,
		AllowGuestAppend: sess.allowGuestAppend,
		HasPassword:      len(pwdHash) > 0,
		ExpiresAt:        sess.expiresAt,
		CreatedAt:        sess.createdAt,
	}, nil
}

func (m *MemoryRelayStore) VerifyRelayUpload(_ context.Context, shortID string, uploadToken string) (RelaySession, error) {
	if uploadToken == "" {
		return RelaySession{}, ErrForbiddenUpload
	}
	givenHash := hashToken(uploadToken)

	m.mu.RLock()
	sess, ok := m.sessions[shortID]
	m.mu.RUnlock()
	if !ok || !sess.expiresAt.After(time.Now()) {
		return RelaySession{}, ErrSessionNotFound
	}
	if subtle.ConstantTimeCompare(sess.uploadTokenHash, givenHash) != 1 {
		return RelaySession{}, ErrForbiddenUpload
	}
	return RelaySession{
		ShortID:          sess.shortID,
		AllowGuestAppend: sess.allowGuestAppend,
		HasPassword:      len(sess.passwordHash) > 0,
		ExpiresAt:        sess.expiresAt,
		CreatedAt:        sess.createdAt,
	}, nil
}

func (m *MemoryRelayStore) CommitRelaySession(_ context.Context, shortID string, uploadToken string, sheet model.TearSheet) (ShareRecord, error) {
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
	givenHash := hashToken(uploadToken)
	now := time.Now()

	m.mu.Lock()
	defer m.mu.Unlock()

	sess, ok := m.sessions[shortID]
	if !ok || !sess.expiresAt.After(now) {
		delete(m.sessions, shortID)
		return ShareRecord{}, ErrSessionNotFound
	}
	if subtle.ConstantTimeCompare(sess.uploadTokenHash, givenHash) != 1 {
		return ShareRecord{}, ErrForbiddenUpload
	}

	delete(m.sessions, shortID)
	entry := &memShareEntry{
		shortID:          shortID,
		ownerTokenHash:   sess.ownerTokenHash,
		passwordHash:     sess.passwordHash,
		sheetJSON:        rawJSON,
		allowGuestAppend: sess.allowGuestAppend,
		rev:              1,
		expiresAt:        sess.expiresAt,
		createdAt:        now,
		updatedAt:        now,
		appliedOps:       make(map[string]struct{}),
	}
	m.shares[shortID] = entry

	var outSheet model.TearSheet
	_ = json.Unmarshal(rawJSON, &outSheet)
	decorateSheetAssetURLs(&outSheet, shortID, entry.passwordHash)
	return ShareRecord{
		ShortID:          shortID,
		Sheet:            outSheet,
		AllowGuestAppend: entry.allowGuestAppend,
		HasPassword:      len(entry.passwordHash) > 0,
		Rev:              entry.rev,
		ExpiresAt:        entry.expiresAt,
		CreatedAt:        entry.createdAt,
		UpdatedAt:        entry.updatedAt,
	}, nil
}

func (m *MemoryRelayStore) CreateShare(_ context.Context, in CreateShareInput) (ShareRecord, error) {
	if err := model.ValidateAndSanitizeSharedSheet(&in.Sheet); err != nil {
		return ShareRecord{}, err
	}
	rawJSON, err := json.Marshal(in.Sheet)
	if err != nil {
		return ShareRecord{}, err
	}
	now := time.Now()
	if !in.ExpiresAt.After(now) {
		return ShareRecord{}, ErrShareNotFound
	}
	pwdHash := hashSharePassword(in.ShortID, in.Password)

	entry := &memShareEntry{
		shortID:          in.ShortID,
		ownerTokenHash:   hashToken(in.OwnerToken),
		passwordHash:     pwdHash,
		sheetJSON:        rawJSON,
		allowGuestAppend: in.AllowGuestAppend,
		rev:              1,
		expiresAt:        in.ExpiresAt,
		createdAt:        now,
		updatedAt:        now,
		appliedOps:       make(map[string]struct{}),
	}

	m.mu.Lock()
	m.shares[in.ShortID] = entry
	m.mu.Unlock()

	var outSheet model.TearSheet
	_ = json.Unmarshal(rawJSON, &outSheet)
	decorateSheetAssetURLs(&outSheet, in.ShortID, pwdHash)
	return ShareRecord{
		ShortID:          in.ShortID,
		Sheet:            outSheet,
		AllowGuestAppend: in.AllowGuestAppend,
		HasPassword:      len(pwdHash) > 0,
		Rev:              1,
		ExpiresAt:        in.ExpiresAt,
		CreatedAt:        now,
		UpdatedAt:        now,
	}, nil
}

func (m *MemoryRelayStore) GetShare(_ context.Context, shortID string) (ShareRecord, error) {
	now := time.Now()
	m.mu.RLock()
	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		m.mu.RUnlock()
		return ShareRecord{}, ErrShareNotFound
	}
	rawCopy := append([]byte(nil), entry.sheetJSON...)
	pwdCopy := append([]byte(nil), entry.passwordHash...)
	rec := ShareRecord{
		ShortID:          entry.shortID,
		AllowGuestAppend: entry.allowGuestAppend,
		HasPassword:      len(pwdCopy) > 0,
		Rev:              entry.rev,
		ExpiresAt:        entry.expiresAt,
		CreatedAt:        entry.createdAt,
		UpdatedAt:        entry.updatedAt,
	}
	m.mu.RUnlock()

	if err := json.Unmarshal(rawCopy, &rec.Sheet); err != nil {
		return ShareRecord{}, err
	}
	decorateSheetAssetURLs(&rec.Sheet, shortID, pwdCopy)
	return rec, nil
}

func (m *MemoryRelayStore) VerifyShareAccess(_ context.Context, shortID string, password string, ownerToken string) error {
	now := time.Now()
	m.mu.RLock()
	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		m.mu.RUnlock()
		return ErrShareNotFound
	}
	pwdHash := append([]byte(nil), entry.passwordHash...)
	ownHash := append([]byte(nil), entry.ownerTokenHash...)
	m.mu.RUnlock()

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

func (m *MemoryRelayStore) VerifyShareOwner(_ context.Context, shortID string, ownerToken string) error {
	if ownerToken == "" {
		return ErrForbiddenOwner
	}
	now := time.Now()
	m.mu.RLock()
	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		m.mu.RUnlock()
		return ErrShareNotFound
	}
	ownHash := append([]byte(nil), entry.ownerTokenHash...)
	m.mu.RUnlock()

	if subtle.ConstantTimeCompare(ownHash, hashToken(ownerToken)) != 1 {
		return ErrForbiddenOwner
	}
	return nil
}

func (m *MemoryRelayStore) UpdateShareSheet(_ context.Context, shortID string, ownerToken string, sheet model.TearSheet) (ShareRecord, error) {
	if ownerToken == "" {
		return ShareRecord{}, ErrForbiddenOwner
	}
	if err := model.ValidateAndSanitizeSharedSheet(&sheet); err != nil {
		return ShareRecord{}, err
	}
	rawJSON, err := json.Marshal(sheet)
	if err != nil {
		return ShareRecord{}, err
	}
	givenHash := hashToken(ownerToken)
	now := time.Now()

	m.mu.Lock()
	defer m.mu.Unlock()

	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		if ok {
			clear(entry.sheetJSON)
			delete(m.shares, shortID)
		}
		return ShareRecord{}, ErrShareNotFound
	}
	if subtle.ConstantTimeCompare(entry.ownerTokenHash, givenHash) != 1 {
		return ShareRecord{}, ErrForbiddenOwner
	}

	clear(entry.sheetJSON)
	entry.sheetJSON = rawJSON
	entry.rev++
	entry.updatedAt = now

	var outSheet model.TearSheet
	_ = json.Unmarshal(rawJSON, &outSheet)
	decorateSheetAssetURLs(&outSheet, shortID, entry.passwordHash)
	return ShareRecord{
		ShortID:          entry.shortID,
		Sheet:            outSheet,
		AllowGuestAppend: entry.allowGuestAppend,
		HasPassword:      len(entry.passwordHash) > 0,
		Rev:              entry.rev,
		ExpiresAt:        entry.expiresAt,
		CreatedAt:        entry.createdAt,
		UpdatedAt:        entry.updatedAt,
	}, nil
}

func (m *MemoryRelayStore) ShareAssetAccessKey(_ context.Context, shortID string) (string, bool, error) {
	now := time.Now()
	m.mu.RLock()
	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		m.mu.RUnlock()
		return "", false, ErrShareNotFound
	}
	pwdHash := append([]byte(nil), entry.passwordHash...)
	m.mu.RUnlock()

	if len(pwdHash) == 0 {
		return "", false, nil
	}
	return deriveAssetAccessKey(shortID, pwdHash), true, nil
}

func (m *MemoryRelayStore) ApplyShareOp(_ context.Context, shortID string, op model.ShareOp) (ApplyOpResult, error) {
	now := time.Now()
	m.mu.Lock()
	defer m.mu.Unlock()

	entry, ok := m.shares[shortID]
	if !ok || !entry.expiresAt.After(now) {
		if ok {
			clear(entry.sheetJSON)
			delete(m.shares, shortID)
		}
		return ApplyOpResult{}, ErrShareNotFound
	}

	var currentSheet model.TearSheet
	if err := json.Unmarshal(entry.sheetJSON, &currentSheet); err != nil {
		return ApplyOpResult{}, err
	}

	if _, exists := entry.appliedOps[op.OpID]; exists {
		decorateSheetAssetURLs(&currentSheet, shortID, entry.passwordHash)
		return ApplyOpResult{
			Record: ShareRecord{
				ShortID:          entry.shortID,
				Sheet:            currentSheet,
				AllowGuestAppend: entry.allowGuestAppend,
				HasPassword:      len(entry.passwordHash) > 0,
				Rev:              entry.rev,
				ExpiresAt:        entry.expiresAt,
				CreatedAt:        entry.createdAt,
				UpdatedAt:        entry.updatedAt,
			},
			Duplicate: true,
		}, nil
	}

	if op.OwnerToken != "" && subtle.ConstantTimeCompare(entry.ownerTokenHash, hashToken(op.OwnerToken)) == 1 {
		op.IsOwner = true
	}
	if err := model.ApplyOpToSheet(&currentSheet, op, entry.allowGuestAppend); err != nil {
		return ApplyOpResult{}, err
	}
	if err := model.ValidateAndSanitizeSharedSheet(&currentSheet); err != nil {
		return ApplyOpResult{}, err
	}

	updatedBytes, err := json.Marshal(currentSheet)
	if err != nil {
		return ApplyOpResult{}, err
	}

	clear(entry.sheetJSON)
	entry.sheetJSON = updatedBytes
	entry.rev++
	entry.updatedAt = now
	entry.appliedOps[op.OpID] = struct{}{}

	var outSheet model.TearSheet
	_ = json.Unmarshal(updatedBytes, &outSheet)
	decorateSheetAssetURLs(&outSheet, shortID, entry.passwordHash)
	return ApplyOpResult{
		Record: ShareRecord{
			ShortID:          entry.shortID,
			Sheet:            outSheet,
			AllowGuestAppend: entry.allowGuestAppend,
			HasPassword:      len(entry.passwordHash) > 0,
			Rev:              entry.rev,
			ExpiresAt:        entry.expiresAt,
			CreatedAt:        entry.createdAt,
			UpdatedAt:        entry.updatedAt,
		},
		Duplicate: false,
	}, nil
}

func (m *MemoryRelayStore) RevokeShare(_ context.Context, shortID string, ownerToken string) error {
	if ownerToken == "" {
		return ErrForbiddenOwner
	}
	givenHash := hashToken(ownerToken)

	m.mu.Lock()
	defer m.mu.Unlock()

	if entry, ok := m.shares[shortID]; ok {
		if subtle.ConstantTimeCompare(entry.ownerTokenHash, givenHash) != 1 {
			return ErrForbiddenOwner
		}
		clear(entry.sheetJSON)
		delete(m.shares, shortID)
		delete(m.sessions, shortID)
		return nil
	}
	if sess, ok := m.sessions[shortID]; ok {
		if subtle.ConstantTimeCompare(sess.ownerTokenHash, givenHash) != 1 {
			return ErrForbiddenOwner
		}
		delete(m.sessions, shortID)
		return nil
	}
	return ErrShareNotFound
}

func (m *MemoryRelayStore) PurgeShare(_ context.Context, shortID string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	removed := false
	if entry, ok := m.shares[shortID]; ok {
		clear(entry.sheetJSON)
		delete(m.shares, shortID)
		removed = true
	}
	if _, ok := m.sessions[shortID]; ok {
		delete(m.sessions, shortID)
		removed = true
	}
	return removed, nil
}

func (m *MemoryRelayStore) ReapExpired(_ context.Context) ([]string, error) {
	now := time.Now()
	m.mu.Lock()
	defer m.mu.Unlock()

	seen := make(map[string]struct{})
	for id, sess := range m.sessions {
		if !sess.expiresAt.After(now) {
			delete(m.sessions, id)
			seen[id] = struct{}{}
		}
	}
	for id, entry := range m.shares {
		if !entry.expiresAt.After(now) {
			clear(entry.sheetJSON)
			delete(m.shares, id)
			seen[id] = struct{}{}
		}
	}

	deleted := make([]string, 0, len(seen))
	for id := range seen {
		deleted = append(deleted, id)
	}
	return deleted, nil
}

func (m *MemoryRelayStore) ListActiveDeadlines(_ context.Context) (map[string]time.Time, error) {
	now := time.Now()
	m.mu.RLock()
	defer m.mu.RUnlock()

	out := make(map[string]time.Time, len(m.sessions)+len(m.shares))
	for id, sess := range m.sessions {
		if sess.expiresAt.After(now) {
			out[id] = sess.expiresAt
		}
	}
	for id, entry := range m.shares {
		if entry.expiresAt.After(now) {
			out[id] = entry.expiresAt
		}
	}
	return out, nil
}
